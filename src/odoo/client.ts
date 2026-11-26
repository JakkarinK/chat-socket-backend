/**
 * Client สำหรับ External API ของ Odoo ผ่าน JSON-RPC (/jsonrpc)
 * ใช้ได้กับ Odoo 17/18/19 ทั้ง Odoo Online และ self-hosted โดยใช้ API key แทนรหัสผ่าน
 */

export class OdooError extends Error {
  readonly remote: boolean;

  /** remote = Odoo ตอบ error กลับมา (เช่นไม่มีสิทธิ์), false = เชื่อมต่อไม่ได้/timeout */
  constructor(message: string, remote: boolean) {
    super(message);
    this.name = "OdooError";
    this.remote = remote;
  }
}

export interface OdooCredentials {
  uid: number;
  apiKey: string;
}

type Domain = unknown[];

const TIMEOUT_MS = 15_000;

export class OdooClient {
  private seq = 0;
  private readonly url: string;
  private readonly db: string;

  constructor(url: string, db: string) {
    this.url = url.replace(/\/+$/, "");
    this.db = db;
  }

  private async rpc<T>(service: "common" | "object", method: string, args: unknown[]): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.url}/jsonrpc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: { service, method, args }, id: ++this.seq }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new OdooError(`เชื่อมต่อ Odoo ไม่ได้: ${(err as Error).message}`, false);
    }
    if (!res.ok) throw new OdooError(`Odoo ตอบ HTTP ${res.status}`, false);

    const data = (await res.json()) as {
      result?: T;
      error?: { message?: string; data?: { message?: string; name?: string } };
    };
    if (data.error) {
      throw new OdooError(data.error.data?.message || data.error.message || "Odoo error", true);
    }
    return data.result as T;
  }

  /** คืน uid ถ้า login + API key ถูกต้อง ไม่เช่นนั้นคืน null */
  async authenticate(login: string, apiKey: string): Promise<number | null> {
    const uid = await this.rpc<number | false>("common", "authenticate", [this.db, login, apiKey, {}]);
    return typeof uid === "number" && uid > 0 ? uid : null;
  }

  executeKw<T>(
    creds: OdooCredentials,
    model: string,
    method: string,
    args: unknown[],
    kwargs: Record<string, unknown> = {},
  ): Promise<T> {
    return this.rpc<T>("object", "execute_kw", [this.db, creds.uid, creds.apiKey, model, method, args, kwargs]);
  }

  searchRead<T>(
    creds: OdooCredentials,
    model: string,
    domain: Domain,
    options: { fields: string[]; order?: string; limit?: number },
  ): Promise<T[]> {
    return this.executeKw<T[]>(creds, model, "search_read", [domain], options);
  }
}

/** แปลง body (HTML) ของ mail.message ให้เป็นข้อความธรรมดา */
export function htmlToText(html: string | false | null): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** วันที่จาก Odoo เป็น UTC รูปแบบ "YYYY-MM-DD HH:mm:ss" */
export function parseOdooDate(value: string): Date {
  const d = new Date(`${value.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}
