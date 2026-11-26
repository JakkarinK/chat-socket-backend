import type { UserDTO } from "../../shared/events.js";
import type { AppServer, AppSocket } from "../types.js";

/** userId → ข้อมูลผู้ใช้ + จำนวน socket ที่เชื่อมต่ออยู่ (1 คนเปิดได้หลายแท็บ) */
const online = new Map<string, { user: UserDTO; sockets: number }>();

export function registerPresenceHandlers(io: AppServer, socket: AppSocket): void {
  const { user } = socket.data;

  const entry = online.get(user.id);
  if (entry) {
    entry.sockets++;
  } else {
    online.set(user.id, { user, sockets: 1 });
    socket.broadcast.emit("presence", { user, online: true });
  }

  socket.emit("presence:init", { users: [...online.values()].map((e) => e.user) });

  socket.on("disconnecting", () => {
    // ล้างสถานะ "กำลังพิมพ์" ในทุกห้องที่อยู่
    for (const roomId of socket.rooms) {
      if (roomId !== socket.id) {
        socket.to(roomId).emit("typing", { roomId, user, isTyping: false });
      }
    }
  });

  socket.on("disconnect", () => {
    const current = online.get(user.id);
    if (!current) return;
    if (--current.sockets > 0) return;
    online.delete(user.id);
    io.emit("presence", { user, online: false });
  });
}
