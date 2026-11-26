import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import { env } from "./config/env.js";
import { errorHandler, notFound } from "./middlewares/error.js";
import { authRouter } from "./routes/auth.routes.js";
import { odooRouter } from "./routes/odoo.routes.js";
import { roomRouter } from "./routes/room.routes.js";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", db: mongoose.connection.readyState === 1 ? "up" : "down" });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/rooms", roomRouter);
  app.use("/api/odoo", odooRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
