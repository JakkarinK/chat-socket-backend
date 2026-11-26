import { Router } from "express";
import { z } from "zod";
import { getUserId, requireAuth } from "../middlewares/auth.js";
import { odooSync } from "../odoo/sync.js";

const linkSchema = z.object({
  login: z.string().trim().min(1, "กรุณากรอก login ของ Odoo"),
  apiKey: z.string().trim().min(1, "กรุณากรอก API key"),
});

export const odooRouter = Router();

odooRouter.use(requireAuth);

/** สถานะการเชื่อมต่อ Odoo ของเซิร์ฟเวอร์ + บัญชีที่ผู้ใช้ผูกไว้ */
odooRouter.get("/link", async (req, res) => {
  res.json(await odooSync.status(getUserId(req)));
});

/** ผูกบัญชี Odoo: ข้อความที่ส่งจากแอปจะขึ้นใน Odoo ในชื่อของผู้ใช้เอง */
odooRouter.post("/link", async (req, res) => {
  const { login, apiKey } = linkSchema.parse(req.body);
  res.json(await odooSync.link(getUserId(req), login, apiKey));
});

odooRouter.delete("/link", async (req, res) => {
  res.json(await odooSync.unlink(getUserId(req)));
});
