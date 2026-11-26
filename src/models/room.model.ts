import { Schema, model, type InferSchemaType } from "mongoose";
import type { RoomDTO } from "../shared/events.js";

const roomSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    /** null = ห้องที่ดึงมาจาก Odoo */
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    members: { type: [{ type: Schema.Types.ObjectId, ref: "User" }], default: [] },
    /** id ของ discuss.channel ที่จับคู่กัน (ไม่มี = ยังไม่ได้ sync) — ห้ามตั้ง default เป็น null เพราะ index เป็น sparse */
    odooChannelId: { type: Number },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

roomSchema.index({ odooChannelId: 1 }, { unique: true, sparse: true });

export type Room = InferSchemaType<typeof roomSchema>;
export const RoomModel = model("Room", roomSchema);

export function toRoomDTO(room: {
  _id: unknown;
  name: string;
  createdBy?: unknown;
  members: unknown[];
  createdAt: Date;
}): RoomDTO {
  return {
    id: String(room._id),
    name: room.name,
    createdBy: room.createdBy ? String(room.createdBy) : null,
    memberCount: room.members.length,
    createdAt: room.createdAt.toISOString(),
  };
}
