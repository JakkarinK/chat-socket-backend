import type { Request, RequestHandler } from "express";
import { HttpError } from "../lib/http-error.js";
import { verifyToken } from "../lib/jwt.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");
  const userId = scheme === "Bearer" && token ? verifyToken(token) : null;
  if (!userId) throw new HttpError(401, "กรุณาเข้าสู่ระบบ");
  req.userId = userId;
  next();
};

/** ใช้ใน route ที่ผ่าน requireAuth แล้วเท่านั้น */
export function getUserId(req: Request): string {
  if (!req.userId) throw new HttpError(401, "กรุณาเข้าสู่ระบบ");
  return req.userId;
}
