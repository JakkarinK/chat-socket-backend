import { Schema, model, type InferSchemaType } from "mongoose";
import type { MessageDTO } from "../shared/events.js";
import { toUserDTO } from "./user.model.js";

const messageSchema = new Schema(
  {
    roomId: { type: Schema.Types.ObjectId, ref: "Room", required: true },
    senderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true },
    /** id ของ mail.message ใน Odoo (ไม่มี = ยังไม่ได้ sync) */
    odooMessageId: { type: Number },
    /** สถานะการส่งไป Odoo ของข้อความที่สร้างในแอป (ไม่มี = ไม่ต้อง sync) */
    odooSync: { type: String, enum: ["pending", "done", "failed"] },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// ดึงประวัติตามห้อง เรียงใหม่ → เก่า
// ใช้ _id เป็น cursor แทน createdAt เพราะ ObjectId เรียงตามเวลาสร้างและไม่ซ้ำกัน
messageSchema.index({ roomId: 1, _id: -1 });
messageSchema.index({ odooMessageId: 1 }, { unique: true, sparse: true });
messageSchema.index({ odooSync: 1 }, { sparse: true });

export type Message = InferSchemaType<typeof messageSchema>;
export const MessageModel = model("Message", messageSchema);

/** field ของผู้ส่งที่ populate มาแสดง */
export const SENDER_FIELDS = "username displayName";

type PopulatedSender = { _id: unknown; username: string; displayName: string };

export function toMessageDTO(msg: {
  _id: unknown;
  roomId: unknown;
  senderId: unknown;
  text: string;
  createdAt: Date;
}): MessageDTO {
  return {
    id: String(msg._id),
    roomId: String(msg.roomId),
    sender: toUserDTO(msg.senderId as PopulatedSender),
    text: msg.text,
    createdAt: msg.createdAt.toISOString(),
  };
}
