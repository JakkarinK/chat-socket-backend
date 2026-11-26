import { env } from "../config/env.js";
import { HttpError } from "../lib/http-error.js";
import { MessageModel, toMessageDTO, SENDER_FIELDS } from "../models/message.model.js";
import { RoomModel, toRoomDTO } from "../models/room.model.js";
import { SyncStateModel } from "../models/sync-state.model.js";
import { UserModel } from "../models/user.model.js";
import type { OdooStatus } from "../shared/events.js";
import type { AppServer } from "../socket/types.js";
import { OdooClient, OdooError, htmlToText, parseOdooDate, type OdooCredentials } from "./client.js";
import { decryptSecret, encryptSecret } from "./crypto.js";

/**
 * Sync แชทกับ Odoo Discuss (discuss.channel ของ Odoo 17+)
 *
 * - ห้องในแอป ⇄ channel ประเภท "channel" ใน Odoo จับคู่กันแบบ 1:1 อัตโนมัติ
 * - แอป → Odoo: ส่งทันทีหลังบันทึกข้อความ (ผ่านคิวเพื่อรักษาลำดับ) ถ้าล้มเหลวจะลองใหม่ทุก 30 วินาที
 * - Odoo → แอป: poll mail.message ใหม่ทุก ODOO_POLL_MS
 * - กันข้อความวนกลับ (echo) ด้วย odooMessageId: poll จะรอคิวขาออกให้เสร็จก่อนตรวจซ้ำ
 */

type Many2one = [number, string] | false;

interface OdooMessage {
  id: number;
  res_id: number;
  body: string | false;
  author_id: Many2one;
  email_from: string | false;
  date: string;
}

const STATE_ID = "odoo";
const CHANNEL_SYNC_MS = 30_000;
const RETRY_MS = 30_000;
const START_RETRY_MS = 30_000;
const POLL_BATCH = 100;
/** ไม่ลองส่งข้อความที่เก่ากว่านี้ซ้ำ (กันส่งของเก่าทะลักเข้า Odoo) */
const RETRY_MAX_AGE_MS = 60 * 60_000;

class OdooSyncService {
  private client: OdooClient | null = null;
  private system: (OdooCredentials & { partnerId: number }) | null = null;
  private io: AppServer | null = null;
  private target = "";
  private lastMessageId = 0;
  private stopped = false;
  private timers = new Set<NodeJS.Timeout>();
  private lastErrors = new Map<string, string>();

  /** คิวขาออก: ส่งทีละข้อความตามลำดับ */
  private outbound: Promise<void> = Promise.resolve();
  private queued = new Set<string>();
  /** `${channelId}:${partnerId}` ที่ตรวจแล้วว่าเป็นสมาชิก channel */
  private members = new Set<string>();

  private channelSyncRun: Promise<void> | null = null;
  private channelSyncAgain = false;

  get enabled(): boolean {
    return this.system !== null;
  }

  // ---------------------------------------------------------------- lifecycle

  async start(io: AppServer): Promise<void> {
    const { ODOO_URL, ODOO_DB, ODOO_LOGIN, ODOO_API_KEY } = env;
    if (!ODOO_URL || !ODOO_DB || !ODOO_LOGIN || !ODOO_API_KEY) {
      console.log("Odoo sync: ปิดอยู่ (ยังไม่ได้ใส่ ODOO_LOGIN / ODOO_API_KEY)");
      return;
    }
    this.io = io;
    this.client = new OdooClient(ODOO_URL, ODOO_DB);
    this.target = `${ODOO_URL}|${ODOO_DB}`;

    try {
      const uid = await this.client.authenticate(ODOO_LOGIN, ODOO_API_KEY);
      if (!uid) throw new Error("ODOO_LOGIN หรือ ODOO_API_KEY ไม่ถูกต้อง (หรือ ODOO_DB ผิด)");
      const creds = { uid, apiKey: ODOO_API_KEY };
      const [me] = await this.client.executeKw<{ partner_id: Many2one }[]>(creds, "res.users", "read", [[uid]], {
        fields: ["partner_id"],
      });
      if (!me?.partner_id) throw new Error("อ่านข้อมูล system user ใน Odoo ไม่ได้");
      await this.initCursor(creds);
      this.system = { ...creds, partnerId: me.partner_id[0] };
    } catch (err) {
      console.error(`❌ Odoo sync: เริ่มไม่สำเร็จ — ${(err as Error).message} (จะลองใหม่ใน ${START_RETRY_MS / 1000} วินาที)`);
      this.schedule(() => void this.start(io), START_RETRY_MS);
      return;
    }

    console.log(`Odoo sync: เชื่อมต่อ ${ODOO_URL} (db: ${ODOO_DB}) แล้ว เริ่มจาก mail.message id > ${this.lastMessageId}`);
    this.loop("channels", () => this.syncChannels(), CHANNEL_SYNC_MS);
    this.loop("poll", () => this.pollMessages(), env.ODOO_POLL_MS);
    this.loop("retry", () => this.retryPending(), RETRY_MS);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private schedule(fn: () => void, ms: number): void {
    if (this.stopped) return;
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  /** รัน fn ซ้ำทุก ms (รอรอบก่อนเสร็จก่อนเสมอ) และ log error ซ้ำเฉพาะตอนข้อความเปลี่ยน */
  private loop(name: string, fn: () => Promise<void>, ms: number): void {
    const run = async () => {
      try {
        await fn();
        if (this.lastErrors.delete(name)) console.log(`Odoo sync [${name}]: กลับมาทำงานปกติ`);
      } catch (err) {
        const msg = (err as Error).message;
        if (this.lastErrors.get(name) !== msg) console.error(`❌ Odoo sync [${name}]: ${msg}`);
        this.lastErrors.set(name, msg);
      }
      this.schedule(() => void run(), ms);
    };
    void run();
  }

  private api(): { client: OdooClient; system: OdooCredentials & { partnerId: number } } {
    if (!this.client || !this.system) throw new Error("Odoo sync ยังไม่พร้อม");
    return { client: this.client, system: this.system };
  }

  /** ครั้งแรก (หรือเปลี่ยน Odoo) เริ่มจากข้อความล่าสุด ไม่ดึงประวัติเก่าทั้งหมดเข้ามา */
  private async initCursor(creds: OdooCredentials): Promise<void> {
    const state = await SyncStateModel.findById(STATE_ID).lean();
    if (state && state.target === this.target) {
      this.lastMessageId = state.lastMessageId;
      return;
    }
    const [latest] = await this.client!.searchRead<{ id: number }>(
      creds,
      "mail.message",
      [["model", "=", "discuss.channel"]],
      { fields: ["id"], order: "id desc", limit: 1 },
    );
    this.lastMessageId = latest?.id ?? 0;
    await this.saveCursor();
  }

  private saveCursor() {
    return SyncStateModel.updateOne(
      { _id: STATE_ID },
      { lastMessageId: this.lastMessageId, target: this.target },
      { upsert: true },
    );
  }

  // ---------------------------------------------------------------- channels

  /** เรียกหลังสร้างห้องในแอป */
  onRoomCreated(): void {
    if (this.enabled) void this.syncChannels().catch((err) => console.error(`❌ Odoo sync [channels]: ${(err as Error).message}`));
  }

  /** single-flight: ถ้ากำลังรันอยู่จะรันซ้ำอีกรอบหลังจบ แทนการรันซ้อนกัน (กันสร้าง channel ซ้ำ) */
  private syncChannels(): Promise<void> {
    if (this.channelSyncRun) {
      this.channelSyncAgain = true;
      return this.channelSyncRun;
    }
    this.channelSyncRun = (async () => {
      do {
        this.channelSyncAgain = false;
        await this.runChannelSync();
      } while (this.channelSyncAgain);
    })().finally(() => {
      this.channelSyncRun = null;
    });
    return this.channelSyncRun;
  }

  private async runChannelSync(): Promise<void> {
    const { client, system } = this.api();

    // 1) ห้องในแอปที่ยังไม่มี channel → สร้างใน Odoo
    const unmapped = await RoomModel.find({ odooChannelId: { $exists: false } }).sort({ _id: 1 });
    for (const room of unmapped) {
      const created = await client.executeKw<number | number[]>(system, "discuss.channel", "create", [
        { name: room.name, channel_type: "channel" },
      ]);
      const channelId = Array.isArray(created) ? created[0] : created;
      if (typeof channelId !== "number") throw new Error(`สร้าง channel "${room.name}" ใน Odoo ไม่สำเร็จ`);
      await RoomModel.updateOne({ _id: room._id, odooChannelId: { $exists: false } }, { odooChannelId: channelId });
      console.log(`Odoo sync: สร้าง channel #${channelId} "${room.name}" ใน Odoo`);
    }

    // 2) channel ใน Odoo ที่ยังไม่มีห้อง → สร้างห้องในแอป
    const channels = await client.searchRead<{ id: number; name: string }>(
      system,
      "discuss.channel",
      [["channel_type", "=", "channel"]],
      { fields: ["id", "name"], order: "id asc" },
    );
    const mapped = new Set(
      (await RoomModel.find({ odooChannelId: { $in: channels.map((c) => c.id) } }, { odooChannelId: 1 }).lean()).map(
        (r) => r.odooChannelId,
      ),
    );
    for (const ch of channels) {
      if (mapped.has(ch.id)) continue;
      try {
        const room = await RoomModel.create({ name: ch.name || `Odoo #${ch.id}`, odooChannelId: ch.id });
        this.io?.emit("room:new", toRoomDTO(room));
        console.log(`Odoo sync: เพิ่มห้อง "${room.name}" จาก Odoo channel #${ch.id}`);
      } catch (err) {
        if ((err as { code?: number }).code !== 11000) throw err; // 11000 = มีคนสร้างไปแล้ว
      }
    }
  }

  // ---------------------------------------------------------------- Odoo → app

  private async pollMessages(): Promise<void> {
    const { client, system } = this.api();

    const rooms = await RoomModel.find({ odooChannelId: { $exists: true } }, { odooChannelId: 1 }).lean();
    if (rooms.length === 0) return;
    const roomByChannel = new Map(rooms.map((r) => [r.odooChannelId!, r._id]));

    const messages = await client.searchRead<OdooMessage>(
      system,
      "mail.message",
      [
        ["model", "=", "discuss.channel"],
        ["res_id", "in", [...roomByChannel.keys()]],
        ["message_type", "=", "comment"],
        ["id", ">", this.lastMessageId],
      ],
      { fields: ["id", "res_id", "body", "author_id", "email_from", "date"], order: "id asc", limit: POLL_BATCH },
    );
    if (messages.length === 0) return;

    // ข้อความที่แอปเพิ่งโพสต์ไป Odoo อาจอยู่ในผลลัพธ์นี้ → รอคิวขาออกบันทึก odooMessageId ให้เสร็จก่อน
    await this.outbound;

    for (const m of messages) {
      const roomId = roomByChannel.get(m.res_id);
      const text = htmlToText(m.body);
      if (roomId && text && !(await MessageModel.exists({ odooMessageId: m.id }))) {
        const sender = await this.resolveSender(m.author_id, m.email_from);
        try {
          const doc = await MessageModel.create({
            roomId,
            senderId: sender._id,
            text,
            createdAt: parseOdooDate(m.date),
            odooMessageId: m.id,
          });
          const populated = await doc.populate("senderId", SENDER_FIELDS);
          this.io?.to(String(roomId)).emit("message:new", toMessageDTO(populated));
        } catch (err) {
          if ((err as { code?: number }).code !== 11000) throw err;
        }
      }
      this.lastMessageId = m.id;
    }
    await this.saveCursor();
  }

  /** หา user ในแอปของผู้ส่งจาก Odoo: ผู้ใช้ที่ผูกบัญชีไว้ หรือผู้ใช้เงา (สร้างให้ถ้ายังไม่มี) */
  private async resolveSender(author: Many2one, emailFrom: string | false) {
    if (!author) {
      const name = (emailFrom || "").replace(/<.*>/, "").replace(/"/g, "").trim() || "Odoo";
      return UserModel.findOneAndUpdate(
        { username: "odoo-guest" },
        { $setOnInsert: { passwordHash: "!", source: "odoo", displayName: name } },
        { upsert: true, returnDocument: "after" },
      ).orFail();
    }

    const [partnerId, name] = author;
    const linked = await UserModel.findOne({ "odoo.partnerId": partnerId });
    if (linked) {
      if (linked.source === "odoo" && linked.displayName !== name) {
        linked.displayName = name;
        await linked.save();
      }
      return linked;
    }
    // username มี "-" ซึ่งการสมัครปกติใช้ไม่ได้ จึงไม่ชนกับผู้ใช้จริง
    return UserModel.findOneAndUpdate(
      { username: `odoo-${partnerId}` },
      {
        $setOnInsert: { passwordHash: "!", source: "odoo" },
        $set: { displayName: name, "odoo.partnerId": partnerId },
      },
      { upsert: true, returnDocument: "after" },
    ).orFail();
  }

  // ---------------------------------------------------------------- app → Odoo

  /** เรียกหลังบันทึกข้อความที่สร้างในแอป (ข้อความต้องมี odooSync: "pending") */
  onMessageCreated(messageId: string): void {
    if (!this.enabled || this.queued.has(messageId)) return;
    this.queued.add(messageId);
    this.outbound = this.outbound
      .then(() => this.pushMessage(messageId))
      .catch((err) => console.error(`❌ Odoo sync [push]: ${(err as Error).message}`))
      .finally(() => this.queued.delete(messageId));
  }

  private async retryPending(): Promise<void> {
    const pending = await MessageModel.find(
      { odooSync: { $in: ["pending", "failed"] }, createdAt: { $gt: new Date(Date.now() - RETRY_MAX_AGE_MS) } },
      { _id: 1 },
    )
      .sort({ _id: 1 })
      .limit(50)
      .lean();
    for (const m of pending) this.onMessageCreated(String(m._id));
    await this.outbound;
  }

  private async pushMessage(messageId: string): Promise<void> {
    const { system } = this.api();
    const msg = await MessageModel.findById(messageId).lean();
    if (!msg || msg.odooSync === "done" || msg.odooMessageId) return;

    const room = await RoomModel.findById(msg.roomId).lean();
    if (!room?.odooChannelId) return; // ยังไม่มี channel → คงสถานะ pending ไว้ รอบ retry จะส่งให้
    const channelId = room.odooChannelId;

    const sender = await UserModel.findById(msg.senderId).select("+odoo.apiKeyEnc").lean();
    const asSystem = { creds: system as OdooCredentials, partnerId: system.partnerId, body: `[${sender?.displayName ?? "?"}] ${msg.text}` };
    let post = asSystem;

    if (sender?.odoo?.uid && sender.odoo.apiKeyEnc) {
      try {
        post = {
          creds: { uid: sender.odoo.uid, apiKey: decryptSecret(sender.odoo.apiKeyEnc) },
          partnerId: sender.odoo.partnerId,
          body: msg.text,
        };
        await this.ensureMember(channelId, sender.odoo.partnerId);
      } catch (err) {
        console.warn(`Odoo sync: ใช้บัญชี Odoo ของ ${sender.username} ไม่ได้ (${(err as Error).message}) → ส่งผ่าน system user แทน`);
        post = asSystem;
      }
    }

    try {
      let odooId: number;
      try {
        odooId = await this.postToChannel(post.creds, post.partnerId, channelId, post.body);
      } catch (err) {
        // API key ของผู้ใช้ถูกยกเลิก/ไม่มีสิทธิ์ → ส่งผ่าน system user แทน
        if (post === asSystem || !(err instanceof OdooError) || !err.remote) throw err;
        console.warn(`Odoo sync: โพสต์ในชื่อ ${sender?.username} ไม่ได้ (${err.message}) → ส่งผ่าน system user แทน`);
        odooId = await this.postToChannel(asSystem.creds, asSystem.partnerId, channelId, asSystem.body);
      }
      await MessageModel.updateOne({ _id: msg._id }, { odooMessageId: odooId, odooSync: "done" });
    } catch (err) {
      await MessageModel.updateOne({ _id: msg._id }, { odooSync: "failed" });
      throw err;
    }
  }

  private async postToChannel(creds: OdooCredentials, authorPartnerId: number, channelId: number, body: string) {
    const { client } = this.api();
    const result = await client.executeKw<unknown>(creds, "discuss.channel", "message_post", [[channelId]], {
      body,
      message_type: "comment",
      subtype_xmlid: "mail.mt_comment",
    });

    // แต่ละเวอร์ชันคืนค่าต่างกัน: id, [id] หรือ { id }
    if (typeof result === "number") return result;
    if (Array.isArray(result) && typeof result[0] === "number") return result[0];
    if (result && typeof result === "object" && typeof (result as { id?: unknown }).id === "number") {
      return (result as { id: number }).id;
    }
    // ไม่รู้ id → หาข้อความล่าสุดของผู้ส่งใน channel นี้
    const [latest] = await client.searchRead<{ id: number }>(
      creds,
      "mail.message",
      [
        ["model", "=", "discuss.channel"],
        ["res_id", "=", channelId],
        ["author_id", "=", authorPartnerId],
      ],
      { fields: ["id"], order: "id desc", limit: 1 },
    );
    if (!latest) throw new Error("โพสต์ไป Odoo แล้วแต่หา id ของข้อความไม่เจอ");
    return latest.id;
  }

  /** ผู้ใช้ต้องเป็นสมาชิก channel ก่อนจึงจะโพสต์ในชื่อตัวเองได้ */
  private async ensureMember(channelId: number, partnerId: number): Promise<void> {
    const key = `${channelId}:${partnerId}`;
    if (this.members.has(key)) return;
    const { client, system } = this.api();
    const count = await client.executeKw<number>(system, "discuss.channel.member", "search_count", [
      [
        ["channel_id", "=", channelId],
        ["partner_id", "=", partnerId],
      ],
    ]);
    if (count === 0) {
      await client.executeKw(system, "discuss.channel", "add_members", [[channelId]], {
        partner_ids: [partnerId],
        post_joined_message: false,
      });
    }
    this.members.add(key);
  }

  // ---------------------------------------------------------------- account linking

  async status(userId: string): Promise<OdooStatus> {
    const user = await UserModel.findById(userId).lean();
    const odoo = user?.odoo;
    return {
      enabled: this.enabled,
      linked: odoo?.uid && odoo.login ? { login: odoo.login, name: odoo.name ?? odoo.login } : null,
    };
  }

  async link(userId: string, login: string, apiKey: string): Promise<OdooStatus> {
    if (!this.client || !this.enabled) throw new HttpError(400, "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าการเชื่อมต่อ Odoo");

    let uid: number | null;
    let info: { partner_id: Many2one; name: string; login: string } | undefined;
    try {
      uid = await this.client.authenticate(login, apiKey);
      if (!uid) throw new HttpError(400, "login หรือ API key ของ Odoo ไม่ถูกต้อง");
      [info] = await this.client.executeKw<(typeof info & object)[]>({ uid, apiKey }, "res.users", "read", [[uid]], {
        fields: ["partner_id", "name", "login"],
      });
    } catch (err) {
      if (err instanceof OdooError) throw new HttpError(502, err.message);
      throw err;
    }
    if (!info?.partner_id) throw new HttpError(502, "อ่านข้อมูลผู้ใช้จาก Odoo ไม่ได้");
    const partnerId = info.partner_id[0];

    const owner = await UserModel.findOne({ "odoo.partnerId": partnerId, _id: { $ne: userId } }).lean();
    if (owner?.source === "local") throw new HttpError(409, "บัญชี Odoo นี้ถูกผูกกับผู้ใช้อื่นแล้ว");
    if (owner) await UserModel.updateOne({ _id: owner._id }, { $unset: { odoo: 1 } }); // ผู้ใช้เงาเดิม

    await UserModel.updateOne(
      { _id: userId },
      { odoo: { partnerId, uid, login: info.login, name: info.name, apiKeyEnc: encryptSecret(apiKey) } },
    );
    return this.status(userId);
  }

  async unlink(userId: string): Promise<OdooStatus> {
    await UserModel.updateOne({ _id: userId }, { $unset: { odoo: 1 } });
    return this.status(userId);
  }
}

export const odooSync = new OdooSyncService();
