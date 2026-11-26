import "dotenv/config";
import { z } from "zod";

/** ค่าว่าง (เช่น `ODOO_LOGIN=`) ถือว่าไม่ได้ตั้ง */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z
    .string()
    .startsWith("mongodb", "MONGODB_URI ต้องขึ้นต้นด้วย mongodb:// หรือ mongodb+srv://"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET ควรยาวอย่างน้อย 16 ตัวอักษร"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  /** คั่นหลาย origin ด้วย , เช่น http://localhost:5173,http://localhost:5174 */
  CORS_ORIGIN: z
    .string()
    .default("http://localhost:5173")
    .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean)),

  // ---- Odoo Discuss sync (ไม่บังคับ: ไม่ใส่ = ปิด sync) ----
  ODOO_URL: optional(z.url("ODOO_URL ต้องเป็น URL เช่น https://mycompany.odoo.com")),
  ODOO_DB: optional(z.string()),
  ODOO_LOGIN: optional(z.string()),
  ODOO_API_KEY: optional(z.string()),
  ODOO_POLL_MS: z.coerce.number().int().min(1000).default(3000),
});

const parsed = envSchema
  .superRefine((v, ctx) => {
    // sync เปิดเมื่อใส่ ODOO_LOGIN หรือ ODOO_API_KEY — ตอนนั้นต้องมีครบทั้ง 4 ตัว
    if (!v.ODOO_LOGIN && !v.ODOO_API_KEY) return;
    const keys = ["ODOO_URL", "ODOO_DB", "ODOO_LOGIN", "ODOO_API_KEY"] as const;
    for (const k of keys.filter((k) => !v[k])) {
      ctx.addIssue({ code: "custom", path: [k], message: "เปิด Odoo sync ต้องใส่ ODOO_URL, ODOO_DB, ODOO_LOGIN, ODOO_API_KEY ให้ครบ" });
    }
  })
  .safeParse(process.env);

if (!parsed.success) {
  console.error("❌ ค่า environment variable ไม่ถูกต้อง:");
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
