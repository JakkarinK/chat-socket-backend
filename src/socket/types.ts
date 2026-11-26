import type { Server, Socket } from "socket.io";
import { ZodError } from "zod";
import type {
  Ack,
  AckResponse,
  ClientToServerEvents,
  ServerToClientEvents,
  UserDTO,
} from "../shared/events.js";

export interface SocketData {
  user: UserDTO;
}

type InterServerEvents = Record<string, never>;

export type AppServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
export type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

/** client อาจไม่ส่ง ack มา (เช่นทดสอบจาก Postman) จึงต้องเช็คก่อนเรียก */
export function reply<T>(ack: Ack<T> | undefined, res: AckResponse<T>): void {
  if (typeof ack === "function") ack(res);
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง";
  if (err instanceof SocketError) return err.message;
  console.error(err);
  return "เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์";
}

/** error ที่ตั้งใจส่งข้อความกลับให้ client ได้ */
export class SocketError extends Error {}
