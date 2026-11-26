import { roomPayloadSchema } from "../../lib/validation.js";
import { RoomModel } from "../../models/room.model.js";
import { SocketError, reply, toErrorMessage, type AppSocket } from "../types.js";

export function registerRoomHandlers(socket: AppSocket): void {
  const { user } = socket.data;

  socket.on("room:join", async (payload, ack) => {
    try {
      const { roomId } = roomPayloadSchema.parse(payload);
      const room = await RoomModel.findByIdAndUpdate(roomId, { $addToSet: { members: user.id } });
      if (!room) throw new SocketError("ไม่พบห้องนี้");

      await socket.join(roomId);
      reply(ack, { ok: true });
    } catch (err) {
      reply(ack, { ok: false, error: toErrorMessage(err) });
    }
  });

  socket.on("room:leave", async (payload, ack) => {
    try {
      const { roomId } = roomPayloadSchema.parse(payload);
      if (socket.rooms.has(roomId)) {
        socket.to(roomId).emit("typing", { roomId, user, isTyping: false });
        await socket.leave(roomId);
      }
      reply(ack, { ok: true });
    } catch (err) {
      reply(ack, { ok: false, error: toErrorMessage(err) });
    }
  });
}
