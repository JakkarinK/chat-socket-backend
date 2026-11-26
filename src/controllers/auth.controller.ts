import type { RequestHandler } from "express";
import bcrypt from "bcryptjs";
import { HttpError } from "../lib/http-error.js";
import { signToken } from "../lib/jwt.js";
import { loginSchema, registerSchema } from "../lib/validation.js";
import { getUserId } from "../middlewares/auth.js";
import { UserModel, toUserDTO } from "../models/user.model.js";
import type { AuthResponse, UserDTO } from "../shared/events.js";

const SALT_ROUNDS = 10;

export const register: RequestHandler = async (req, res) => {
  const { username, password, displayName } = registerSchema.parse(req.body);

  if (await UserModel.exists({ username })) {
    throw new HttpError(409, "username นี้ถูกใช้แล้ว");
  }

  const user = await UserModel.create({
    username,
    passwordHash: await bcrypt.hash(password, SALT_ROUNDS),
    displayName: displayName || username,
  });

  const body: AuthResponse = { token: signToken(user.id), user: toUserDTO(user) };
  res.status(201).json(body);
};

export const login: RequestHandler = async (req, res) => {
  const { username, password } = loginSchema.parse(req.body);

  const user = await UserModel.findOne({ username }).select("+passwordHash");
  // ผู้ใช้เงาที่สร้างแทนคนใน Odoo login ไม่ได้
  const valid = user && user.source !== "odoo" ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!user || !valid) throw new HttpError(401, "username หรือรหัสผ่านไม่ถูกต้อง");

  const body: AuthResponse = { token: signToken(user.id), user: toUserDTO(user) };
  res.json(body);
};

export const me: RequestHandler = async (req, res) => {
  const user = await UserModel.findById(getUserId(req));
  if (!user) throw new HttpError(401, "ไม่พบผู้ใช้ กรุณาเข้าสู่ระบบใหม่");

  const body: { user: UserDTO } = { user: toUserDTO(user) };
  res.json(body);
};
