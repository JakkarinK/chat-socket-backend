import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "../config/env.js";

// เข้ารหัส API key ของ Odoo ก่อนเก็บลง DB (AES-256-GCM)
// key สร้างจาก JWT_SECRET ถ้าเปลี่ยน JWT_SECRET ผู้ใช้ต้องผูกบัญชี Odoo ใหม่

const key = createHash("sha256").update(`odoo-api-key:${env.JWT_SECRET}`).digest();

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

export function decryptSecret(payload: string): string {
  const [iv, tag, data] = payload.split(".").map((p) => Buffer.from(p, "base64"));
  if (!iv || !tag || !data) throw new Error("รูปแบบข้อมูลที่เข้ารหัสไม่ถูกต้อง");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
