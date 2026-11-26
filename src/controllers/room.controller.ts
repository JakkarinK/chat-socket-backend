import type { RequestHandler } from "express";
import { HttpError } from "../lib/http-error.js";
import { createRoomSchema, messageQuerySchema, objectIdSchema } from "../lib/validation.js";
import { getUserId } from "../middlewares/auth.js";
import { MessageModel, SENDER_FIELDS, toMessageDTO } from "../models/message.model.js";
import { RoomModel, toRoomDTO } from "../models/room.model.js";
import { odooSync } from "../odoo/sync.js";
import type { MessagePage, RoomDTO } from "../shared/events.js";
import { getIO } from "../socket/index.js";

export const listRooms: RequestHandler = async (_req, res) => {
  const rooms = await RoomModel.find().sort({ createdAt: -1 }).lean();
  const body: { rooms: RoomDTO[] } = { rooms: rooms.map(toRoomDTO) };
  res.json(body);
};

export const createRoom: RequestHandler = async (req, res) => {
  const userId = getUserId(req);
  const { name } = createRoomSchema.parse(req.body);

  const room = await RoomModel.create({ name, createdBy: userId, members: [userId] });
  const dto = toRoomDTO(room);

  // แจ้งทุก client ให้ sidebar อัปเดตทันที
  getIO().emit("room:new", dto);
  odooSync.onRoomCreated(); // สร้าง channel คู่กันใน Odoo (ทำเบื้องหลัง)

  const body: { room: RoomDTO } = { room: dto };
  res.status(201).json(body);
};

export const listMessages: RequestHandler = async (req, res) => {
  const roomId = objectIdSchema.parse(req.params.id);
  const { before, limit } = messageQuerySchema.parse(req.query);

  if (!(await RoomModel.exists({ _id: roomId }))) {
    throw new HttpError(404, "ไม่พบห้องนี้");
  }

  // ดึงเกินมา 1 รายการเพื่อดูว่ายังมีหน้าที่เก่ากว่าหรือไม่
  const docs = await MessageModel.find({
    roomId,
    ...(before ? { _id: { $lt: before } } : {}),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .populate("senderId", SENDER_FIELDS)
    .lean();

  const hasMore = docs.length > limit;
  const page = docs.slice(0, limit);

  const body: MessagePage = {
    messages: page.reverse().map(toMessageDTO),
    nextCursor: hasMore ? String(page[0]!._id) : null,
  };
  res.json(body);
};
