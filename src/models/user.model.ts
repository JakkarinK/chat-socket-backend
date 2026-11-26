import { Schema, model, type InferSchemaType } from "mongoose";
import type { UserDTO } from "../shared/events.js";

const odooLinkSchema = new Schema(
  {
    /** res.partner id ของผู้ใช้ใน Odoo — ใช้จับคู่ผู้ส่งข้อความจาก Odoo */
    partnerId: { type: Number, required: true },
    /** ข้อมูลด้านล่างมีเฉพาะผู้ใช้จริงที่ผูกบัญชีเอง (ผู้ใช้เงาไม่มี) */
    uid: Number,
    login: String,
    name: String,
    apiKeyEnc: { type: String, select: false },
  },
  { _id: false },
);

const userSchema = new Schema(
  {
    username: { type: String, required: true, unique: true, trim: true, lowercase: true },
    passwordHash: { type: String, required: true, select: false },
    displayName: { type: String, required: true, trim: true },
    /** local = สมัครในแอป, odoo = ผู้ใช้เงาที่สร้างแทนคนใน Odoo (login ไม่ได้) */
    source: { type: String, enum: ["local", "odoo"], default: "local" },
    odoo: { type: odooLinkSchema, required: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

userSchema.index({ "odoo.partnerId": 1 }, { unique: true, sparse: true });

export type User = InferSchemaType<typeof userSchema>;
export const UserModel = model("User", userSchema);

export function toUserDTO(user: { _id: unknown; username: string; displayName: string }): UserDTO {
  return { id: String(user._id), username: user.username, displayName: user.displayName };
}
