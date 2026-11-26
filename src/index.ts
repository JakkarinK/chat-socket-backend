import { createServer } from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { connectDB, disconnectDB } from "./db/mongoose.js";
import { odooSync } from "./odoo/sync.js";
import { initSocket } from "./socket/index.js";

async function main() {
  await connectDB();

  const httpServer = createServer(createApp());
  const io = initSocket(httpServer);

  httpServer.listen(env.PORT, () => {
    console.log(`Backend listening on http://localhost:${env.PORT}`);
  });

  void odooSync.start(io);

  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received, shutting down...`);
    odooSync.stop();
    await io.close(); // ปิด http server ไปด้วย
    await disconnectDB();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("❌ เริ่มเซิร์ฟเวอร์ไม่สำเร็จ:", err);
  process.exit(1);
});
