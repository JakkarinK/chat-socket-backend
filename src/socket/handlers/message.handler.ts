import { roomPayloadSchema, sendMessageSchema } from "../../lib/validation.js";
import { MessageModel } from "../../models/message.model.js";
import { odooSync } from "../../odoo/sync.js";
import type { ClientToServerEvents, MessageDTO } from "../../shared/events.js";
import { SocketError, reply, toErrorMessage, type AppSocket } from "../types.js";

export function registerMessageHandlers(socket: AppSocket): void {
  const { user } = socket.data;
  // ประมวลผลข้อความจาก socket เดียวกันทีละข้อความ เพื่อให้ลำดับใน DB / ห้อง / Odoo ตรงกับลำดับที่ส่ง
  let queue: Promise<void> = Promise.resolve();

  socket.on("message:send", (payload, ack) => {
    queue = queue.then(() => handleSend(payload, ack));
  });

  async function handleSend(payload: unknown, ack: Parameters<ClientToServerEvents["message:send"]>[1]) {
    try {
      const { roomId, text } = sendMessageSchema.parse(payload);
      if (!socket.rooms.has(roomId)) throw new SocketError("ยังไม่ได้เข้าห้องนี้");

      // บันทึกลง DB ก่อน แล้วค่อยกระจายข้อความ
      const doc = await MessageModel.create({
        roomId,
        senderId: user.id,
        text,
        ...(odooSync.enabled ? { odooSync: "pending" } : {}),
      });
      odooSync.onMessageCreated(doc.id);
      const message: MessageDTO = {
        id: doc.id,
        roomId,
        sender: user,
        text: doc.text,
        createdAt: doc.createdAt.toISOString(),
      };

      // ส่งให้คนอื่นในห้อง (รวมแท็บอื่นของผู้ส่ง) ส่วนผู้ส่งได้ข้อความผ่าน ack
      socket.to(roomId).emit("message:new", message);
      reply(ack, { ok: true, message });
    } catch (err) {
      reply(ack, { ok: false, error: toErrorMessage(err) });
    }
  }

  const typing = (isTyping: boolean) => (payload: unknown) => {
    const parsed = roomPayloadSchema.safeParse(payload);
    if (!parsed.success || !socket.rooms.has(parsed.data.roomId)) return;
    const { roomId } = parsed.data;
    socket.to(roomId).emit("typing", { roomId, user, isTyping });
  };

  socket.on("typing:start", typing(true));
  socket.on("typing:stop", typing(false));
}
