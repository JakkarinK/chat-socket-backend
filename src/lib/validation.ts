import { isValidObjectId } from "mongoose";
import { z } from "zod";
import { LIMITS } from "../shared/events.js";

export const objectIdSchema = z.string().refine((v) => isValidObjectId(v), "id ไม่ถูกต้อง");

export const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(LIMITS.usernameMin, `username ต้องยาวอย่างน้อย ${LIMITS.usernameMin} ตัวอักษร`)
    .max(LIMITS.usernameMax, `username ยาวได้ไม่เกิน ${LIMITS.usernameMax} ตัวอักษร`)
    .regex(/^[a-z0-9_]+$/, "username ใช้ได้เฉพาะ a-z, 0-9 และ _"),
  password: z
    .string()
    .min(LIMITS.passwordMin, `รหัสผ่านต้องยาวอย่างน้อย ${LIMITS.passwordMin} ตัวอักษร`)
    .max(72, "รหัสผ่านยาวได้ไม่เกิน 72 ตัวอักษร"), // ข้อจำกัดของ bcrypt
  displayName: z.string().trim().max(LIMITS.displayNameMax).optional(),
});

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, "กรุณากรอก username"),
  password: z.string().min(1, "กรุณากรอกรหัสผ่าน"),
});

export const createRoomSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "กรุณากรอกชื่อห้อง")
    .max(LIMITS.roomNameMax, `ชื่อห้องยาวได้ไม่เกิน ${LIMITS.roomNameMax} ตัวอักษร`),
});

export const messageQuerySchema = z.object({
  before: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});

export const roomPayloadSchema = z.object({ roomId: objectIdSchema });

export const sendMessageSchema = z.object({
  roomId: objectIdSchema,
  text: z
    .string()
    .trim()
    .min(1, "ข้อความว่างไม่ได้")
    .max(LIMITS.messageMax, `ข้อความยาวได้ไม่เกิน ${LIMITS.messageMax} ตัวอักษร`),
});
