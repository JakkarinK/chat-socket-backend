import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { env } from "../config/env.js";
import { verifyToken } from "../lib/jwt.js";
import { UserModel, toUserDTO } from "../models/user.model.js";
import { registerMessageHandlers } from "./handlers/message.handler.js";
import { registerPresenceHandlers } from "./handlers/presence.handler.js";
import { registerRoomHandlers } from "./handlers/room.handler.js";
import type { AppServer } from "./types.js";

let io: AppServer | undefined;

export function initSocket(httpServer: HttpServer): AppServer {
  io = new Server(httpServer, { cors: { origin: env.CORS_ORIGIN } }) as AppServer;

  // ตรวจ JWT ตอน handshake: client ส่งมาทาง io(url, { auth: { token } })
  io.use(async (socket, next) => {
    const token: unknown = socket.handshake.auth?.token;
    const userId = typeof token === "string" ? verifyToken(token) : null;
    if (!userId) return next(new Error("unauthorized"));

    const user = await UserModel.findById(userId).lean().catch(() => null);
    if (!user) return next(new Error("unauthorized"));

    socket.data.user = toUserDTO(user);
    next();
  });

  io.on("connection", (socket) => {
    console.log(`socket connected: ${socket.data.user.username} (${socket.id})`);
    registerPresenceHandlers(io!, socket);
    registerRoomHandlers(socket);
    registerMessageHandlers(socket);
  });

  return io;
}

export function getIO(): AppServer {
  if (!io) throw new Error("Socket.io ยังไม่ได้ initialize");
  return io;
}
