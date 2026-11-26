// Smoke test ของ REST API + Socket.io โดยจำลอง client 2 คน
// วิธีใช้: เปิด `yarn dev` ไว้ก่อน แล้วรัน `yarn test:smoke` อีก terminal
// ข้อมูลทดสอบ (user/room/message) จะถูกลบออกจาก DB เมื่อจบ
import "dotenv/config";
import mongoose from "mongoose";
import { io } from "socket.io-client";

const API = process.env.SMOKE_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`;
const suffix = Date.now().toString(36);
const created = { users: [], rooms: [] };
let failed = 0;

const check = (cond, label) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failed++;
};

async function req(method, path, body, token) {
  const res = await fetch(API + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

const connect = (token) =>
  new Promise((resolve, reject) => {
    const s = io(API, { auth: { token }, transports: ["websocket"], reconnection: false });
    s.once("connect", () => resolve(s));
    s.once("connect_error", reject);
  });

const emit = (s, ev, payload) => new Promise((r) => s.timeout(5000).emit(ev, payload, (err, res) => r(err ? { ok: false, error: "timeout" } : res)));

async function run() {
  // ---------- REST: auth ----------
  const health = await req("GET", "/health");
  check(health.body.db === "up", "GET /health → db up");

  const a = await req("POST", "/api/auth/register", { username: `alice_${suffix}`, password: "secret123", displayName: "Alice" });
  check(a.status === 201 && a.body.token, "register alice");
  if (a.body.user) created.users.push(a.body.user.id);

  const dup = await req("POST", "/api/auth/register", { username: `alice_${suffix}`, password: "secret123" });
  check(dup.status === 409, "username ซ้ำ → 409");

  const bad = await req("POST", "/api/auth/register", { username: "A!", password: "1" });
  check(bad.status === 400, `ข้อมูลไม่ถูกต้อง → 400 (${bad.body.error})`);

  const bReg = await req("POST", "/api/auth/register", { username: `bob_${suffix}`, password: "secret123" });
  if (bReg.body.user) created.users.push(bReg.body.user.id);
  const b = await req("POST", "/api/auth/login", { username: `BOB_${suffix}`, password: "secret123" });
  check(b.status === 200 && b.body.user.displayName === `bob_${suffix}`, "login bob (ไม่สนตัวพิมพ์เล็ก/ใหญ่, displayName = username)");

  const wrong = await req("POST", "/api/auth/login", { username: `bob_${suffix}`, password: "nope" });
  check(wrong.status === 401, "รหัสผ่านผิด → 401");

  const me = await req("GET", "/api/auth/me", null, a.body.token);
  check(me.body.user?.username === `alice_${suffix}`, "GET /api/auth/me");

  const noAuth = await req("GET", "/api/rooms");
  check(noAuth.status === 401, "ไม่มี token → 401");

  const ta = a.body.token;
  const tb = b.body.token;

  // ---------- Socket: auth + presence ----------
  const badSocket = await connect("garbage").then((s) => (s.disconnect(), "connected"), (e) => e.message);
  check(badSocket === "unauthorized", "socket token ผิด → unauthorized");

  const sa = await connect(ta);
  const bobOnline = new Promise((r) => sa.on("presence", (p) => p.online && r(p)));
  const roomNew = new Promise((r) => sa.once("room:new", r));
  const sb = await connect(tb);
  check((await bobOnline).user.id === b.body.user.id, "alice เห็น bob online");

  // ---------- REST: rooms ----------
  const room = await req("POST", "/api/rooms", { name: `smoke ${suffix}` }, ta);
  check(room.status === 201, "POST /api/rooms");
  const roomId = room.body.room.id;
  created.rooms.push(roomId);
  check((await roomNew).id === roomId, "broadcast room:new");

  const rooms = await req("GET", "/api/rooms", null, tb);
  check(rooms.body.rooms.some((r) => r.id === roomId), "GET /api/rooms");

  // ---------- Socket: join / typing / message ----------
  const notJoined = await emit(sa, "message:send", { roomId, text: "hi" });
  check(!notJoined.ok, `ส่งก่อน join → ถูกปฏิเสธ (${notJoined.error})`);
  check((await emit(sa, "room:join", { roomId })).ok, "alice join");
  check((await emit(sb, "room:join", { roomId })).ok, "bob join");
  const badRoom = await emit(sa, "room:join", { roomId: "000000000000000000000000" });
  check(!badRoom.ok, `join ห้องที่ไม่มี → ถูกปฏิเสธ (${badRoom.error})`);

  const typing = new Promise((r) => sb.once("typing", r));
  sa.emit("typing:start", { roomId });
  const t = await typing;
  check(t.isTyping && t.user.displayName === "Alice", "bob เห็น alice กำลังพิมพ์");

  const incoming = new Promise((r) => sb.once("message:new", r));
  const sent = await emit(sa, "message:send", { roomId, text: "  hello bob  " });
  check(sent.ok && sent.message.text === "hello bob", "alice ส่งข้อความ (ได้ ack + trim)");
  const got = await incoming;
  check(got.id === sent.message.id && got.sender.displayName === "Alice", "bob ได้ message:new");

  const empty = await emit(sa, "message:send", { roomId, text: "   " });
  check(!empty.ok, `ข้อความว่าง → ถูกปฏิเสธ (${empty.error})`);

  // ---------- REST: history pagination ----------
  for (let i = 0; i < 5; i++) await emit(sb, "message:send", { roomId, text: `msg ${i}` });
  const p1 = await req("GET", `/api/rooms/${roomId}/messages?limit=4`, null, ta);
  check(
    p1.body.messages.length === 4 && p1.body.messages.at(-1).text === "msg 4" && p1.body.nextCursor,
    "ประวัติหน้า 1 (ล่าสุด, เรียงเก่า→ใหม่, มี cursor)",
  );
  const p2 = await req("GET", `/api/rooms/${roomId}/messages?limit=4&before=${p1.body.nextCursor}`, null, ta);
  check(
    p2.body.messages.length === 2 && p2.body.messages[0].text === "hello bob" && p2.body.nextCursor === null,
    "ประวัติหน้า 2 (หน้าสุดท้าย, cursor = null)",
  );
  const r404 = await req("GET", "/api/rooms/000000000000000000000000/messages", null, ta);
  check(r404.status === 404, "ประวัติห้องที่ไม่มี → 404");
  const r400 = await req("GET", "/api/rooms/xyz/messages", null, ta);
  check(r400.status === 400, "room id ไม่ถูกต้อง → 400");

  // ---------- Socket: offline ----------
  const bobOffline = new Promise((r) => sa.on("presence", (p) => !p.online && r(p)));
  sb.disconnect();
  check((await bobOffline).user.id === b.body.user.id, "alice เห็น bob offline");
  sa.disconnect();
}

async function cleanup() {
  if (!process.env.MONGODB_URI) return;
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const toId = (id) => new mongoose.Types.ObjectId(id);
  await db.collection("messages").deleteMany({ roomId: { $in: created.rooms.map(toId) } });
  await db.collection("rooms").deleteMany({ _id: { $in: created.rooms.map(toId) } });
  await db.collection("users").deleteMany({ _id: { $in: created.users.map(toId) } });
  await mongoose.disconnect();
  console.log("(ลบข้อมูลทดสอบออกจาก DB แล้ว)");
}

try {
  await run();
} catch (err) {
  failed++;
  console.error("FAIL  เกิด error:", err.message ?? err);
} finally {
  await cleanup().catch((err) => console.error("ลบข้อมูลทดสอบไม่สำเร็จ:", err.message));
}

console.log(failed ? `\n❌ ${failed} FAILED` : "\n✅ ALL PASSED");
process.exit(failed ? 1 : 0);
