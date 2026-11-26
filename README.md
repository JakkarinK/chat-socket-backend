# Chat Socket — Backend

Backend ของแอปแชทแบบ realtime: REST API + Socket.io + MongoDB และ sync ห้องแชทกับ Odoo Discuss ได้ (ไม่บังคับ)

Frontend: https://github.com/JakkarinK/chat-socket-frontend

## Tech stack

| ส่วน | Package |
|---|---|
| Runtime | Node.js 26.13.1 |
| ภาษา | TypeScript 7 (build) + tsx (รันตอน dev) |
| HTTP | Express 5 + helmet + cors |
| Realtime | Socket.io 4.8 |
| Database | MongoDB (Mongoose 9) |
| Validation | zod 4 |
| Auth | JWT (jsonwebtoken) + bcryptjs |
| Package manager | Yarn 4.19 (เก็บไว้ใน `.yarn/releases`) |

## ฟีเจอร์

- สมัครสมาชิก / เข้าสู่ระบบด้วย JWT
- สร้างห้องแชทและดูรายการห้อง (ทุกห้องเป็นห้องสาธารณะ)
- ส่งข้อความแบบ realtime พร้อม ack
- โหลดประวัติข้อความแบบแบ่งหน้า (cursor-based)
- สถานะ online/offline และ "กำลังพิมพ์..."
- sync ห้องและข้อความกับ Odoo Discuss ทั้งสองทาง (ไม่บังคับ)

## เริ่มต้นใช้งาน

**สิ่งที่ต้องมี:** Node.js 26.13.1 ขึ้นไป, Yarn (global 1.x ก็ได้ จะเรียก Yarn 4 ในโปรเจกต์ให้เอง) และ MongoDB (เช่น MongoDB Atlas แบบ M0 Free)

```bash
git clone https://github.com/JakkarinK/chat-socket-backend.git
cd chat-socket-backend
yarn install
cp .env.example .env   # แล้วแก้ค่าใน .env
yarn dev               # http://localhost:4000
```

สร้าง `JWT_SECRET` แบบสุ่ม:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### Environment variables

| ตัวแปร | ตัวอย่าง | หมายเหตุ |
|---|---|---|
| `PORT` | `4000` | |
| `MONGODB_URI` | `mongodb+srv://<user>:<password>@<cluster>.mongodb.net/chat_socket` | |
| `JWT_SECRET` | ค่าสุ่มยาวๆ | ใช้เข้ารหัส API key ของ Odoo ด้วย ถ้าเปลี่ยน ผู้ใช้ต้องผูกบัญชี Odoo ใหม่ |
| `JWT_EXPIRES_IN` | `7d` | |
| `CORS_ORIGIN` | `http://localhost:5173,http://localhost:5174` | คั่นหลาย origin ด้วย `,` ใช้ทั้ง Express และ Socket.io |
| `ODOO_URL`, `ODOO_DB`, `ODOO_LOGIN`, `ODOO_API_KEY` | | ไม่บังคับ ถ้าเว้นว่างจะปิด Odoo sync |
| `ODOO_POLL_MS` | `3000` | ความถี่ในการดึงข้อความใหม่จาก Odoo |

ค่าใน env จะถูกตรวจด้วย zod ตอนเริ่มเซิร์ฟเวอร์ ถ้าค่าผิดจะหยุดทำงานทันที

## Scripts

| คำสั่ง | หน้าที่ |
|---|---|
| `yarn dev` | รันแบบ watch (`tsx watch src/index.ts`) |
| `yarn typecheck` | ตรวจ type |
| `yarn build` | compile ไปที่ `dist/` |
| `yarn start` | รันจาก `dist/index.js` |
| `yarn test:smoke` | ทดสอบ REST + Socket.io แบบ 2 client (ต้องเปิด `yarn dev` ไว้ก่อน) แล้วลบข้อมูลทดสอบออกให้ |

## โครงสร้างโฟลเดอร์

```
src/
├─ index.ts              # เชื่อม DB → http server + socket.io → graceful shutdown
├─ app.ts                # express app: helmet, cors, json, routes, error handler
├─ config/env.ts         # โหลดและ validate env
├─ db/mongoose.ts        # เชื่อมต่อ MongoDB
├─ models/               # user, room, message, sync-state
├─ routes/               # auth, room, odoo
├─ controllers/          # auth, room
├─ middlewares/          # auth (JWT), error (404 + error handler)
├─ lib/                  # jwt, http-error, validation (zod schema)
├─ odoo/                 # client (JSON-RPC), sync, crypto (AES-256-GCM)
├─ socket/
│  ├─ index.ts           # ผูก io + ตรวจ token, getIO() ให้ controller ใช้ emit
│  ├─ types.ts
│  └─ handlers/          # room, message, presence
└─ shared/events.ts      # type ของ DTO + socket event (ต้องตรงกับฝั่ง frontend)
scripts/smoke-test.mjs
```

## Data model

```ts
User    { _id, username (unique, ตัวพิมพ์เล็ก), passwordHash, displayName, createdAt }
Room    { _id, name, createdBy: ObjectId<User>, members: ObjectId<User>[], createdAt }
Message { _id, roomId: ObjectId<Room>, senderId: ObjectId<User>, text, createdAt }
// index: Message { roomId: 1, _id: -1 } — ใช้ _id เป็น cursor ของประวัติข้อความ
```

## REST API

route ใต้ `/api/rooms`, `/api/odoo` และ `/api/auth/me` ต้องส่ง header `Authorization: Bearer <token>`
error ทุกตัวตอบเป็น `{ error: string }` (validation error มี `issues` เพิ่ม)

| Method | Path | Body / Query | Response |
|---|---|---|---|
| GET | `/health` | | `{ status, db: "up" \| "down" }` |
| POST | `/api/auth/register` | `{ username, password, displayName? }` | 201 `{ token, user }` · 409 ถ้า username ซ้ำ |
| POST | `/api/auth/login` | `{ username, password }` | `{ token, user }` · 401 ถ้าผิด |
| GET | `/api/auth/me` | | `{ user }` |
| GET | `/api/rooms` | | `{ rooms }` (ใหม่ → เก่า) |
| POST | `/api/rooms` | `{ name }` | 201 `{ room }` + broadcast `room:new` |
| GET | `/api/rooms/:id/messages` | `?before=<messageId>&limit=30` (สูงสุด 100) | `{ messages, nextCursor }` |
| GET | `/api/odoo/link` | | สถานะ Odoo sync + บัญชีที่ผูกไว้ |
| POST | `/api/odoo/link` | `{ login, apiKey }` | ผูกบัญชี Odoo ของผู้ใช้ |
| DELETE | `/api/odoo/link` | | ยกเลิกการผูกบัญชี |

`messages` เรียงเก่า → ใหม่ ถ้าจะโหลดหน้าที่เก่ากว่าให้ส่ง `nextCursor` เป็น `before` ถ้าได้ `null` แปลว่าไม่มีข้อความเก่ากว่าแล้ว

## Socket.io events

เชื่อมต่อโดยส่ง token ใน `auth: { token }` ถ้า token ไม่ถูกต้องจะได้ `connect_error` ข้อความ `unauthorized`

| ทิศทาง | Event | Payload |
|---|---|---|
| client → server | `room:join` | `{ roomId }` + ack `{ ok }` |
| client → server | `room:leave` | `{ roomId }` + ack (ไม่บังคับ) |
| client → server | `message:send` | `{ roomId, text }` + ack `{ ok, message }` หรือ `{ ok: false, error }` |
| client → server | `typing:start` / `typing:stop` | `{ roomId }` |
| server → client | `message:new` | `Message` (ส่งให้คนอื่นในห้อง ผู้ส่งได้ทาง ack) |
| server → client | `room:new` | `Room` |
| server → client | `typing` | `{ roomId, user, isTyping }` |
| server → client | `presence` | `{ user, online }` |
| server → client | `presence:init` | `{ users }` ผู้ใช้ที่ online ตอนนี้ |

- ต้อง `room:join` ก่อนจึงจะส่งข้อความในห้องนั้นได้ ข้อความจะถูกบันทึกลง MongoDB ก่อนแล้วค่อย emit
- presence นับจำนวน socket ต่อ user จึงเปิดหลายแท็บได้

## Odoo Discuss sync (ไม่บังคับ)

sync ห้องและข้อความกับ `discuss.channel` ของ Odoo ทั้งสองทางผ่าน External API (`/jsonrpc` + API key)

- ห้องในแอปจับคู่กับ channel แบบ 1:1 อัตโนมัติ (สร้างให้ทั้งสองทิศทาง)
- แอป → Odoo: ส่งทันทีหลังบันทึกข้อความ ถ้าล้มเหลวจะลองใหม่ทุก 30 วินาที (สำหรับข้อความไม่เกิน 1 ชั่วโมง)
- Odoo → แอป: poll ข้อความใหม่ทุก `ODOO_POLL_MS`
- ผู้ใช้ผูกบัญชี Odoo ของตัวเองได้ ข้อความจะขึ้นใน Odoo ในชื่อของเขา ถ้ายังไม่ผูก จะส่งผ่าน system account ในรูป `[ชื่อที่แสดง] ข้อความ`
- คนใน Odoo ที่ไม่มีบัญชีในแอปจะถูกสร้างเป็นผู้ใช้เงา (`odoo-<partnerId>`) ซึ่ง login ไม่ได้

**ตั้งค่า:** สร้าง API key ใน Odoo (My Profile → Account Security → New API Key) ด้วยบัญชีผู้ดูแลระบบ แล้วใส่ `ODOO_URL`, `ODOO_DB`, `ODOO_LOGIN`, `ODOO_API_KEY` ใน `.env` และ restart

**ข้อจำกัด:** ยังไม่ดึงข้อความเก่าใน Odoo ตอน sync ครั้งแรก, ยังไม่ sync การแก้ไข/ลบข้อความ ไฟล์แนบ การเปลี่ยนชื่อ channel และแชทส่วนตัว ถ้า Odoo เลิกรองรับ `/jsonrpc` ให้แก้ที่ `src/odoo/client.ts` ไฟล์เดียว
