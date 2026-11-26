import { Schema, model } from "mongoose";

/** เก็บสถานะการ sync ที่ต้องอยู่รอดหลัง restart เช่น id ของ mail.message ล่าสุดที่ดึงมาแล้ว */
const syncStateSchema = new Schema({
  _id: { type: String, required: true },
  lastMessageId: { type: Number, required: true },
  /** Odoo URL + DB ที่ใช้ตอนบันทึก ถ้าเปลี่ยนไปเชื่อม Odoo ตัวอื่นจะเริ่มนับใหม่ */
  target: { type: String, required: true },
});

export const SyncStateModel = model("SyncState", syncStateSchema);
