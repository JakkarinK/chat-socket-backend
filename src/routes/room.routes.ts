import { Router } from "express";
import { createRoom, listMessages, listRooms } from "../controllers/room.controller.js";
import { requireAuth } from "../middlewares/auth.js";

export const roomRouter = Router();

roomRouter.use(requireAuth);
roomRouter.get("/", listRooms);
roomRouter.post("/", createRoom);
roomRouter.get("/:id/messages", listMessages);
