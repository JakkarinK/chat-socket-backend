// ⚠️ ไฟล์นี้ต้องตรงกับ frontend/src/shared/events.ts เสมอ — แก้ที่นี่แล้วคัดลอกไปอีกฝั่ง

export interface UserDTO {
  id: string;
  username: string;
  displayName: string;
}

export interface RoomDTO {
  id: string;
  name: string;
  /** null = ห้องที่ดึงมาจาก Odoo */
  createdBy: string | null;
  memberCount: number;
  createdAt: string;
}

export interface MessageDTO {
  id: string;
  roomId: string;
  sender: UserDTO;
  text: string;
  createdAt: string;
}

export interface MessagePage {
  /** เรียงจากเก่า → ใหม่ */
  messages: MessageDTO[];
  /** ส่งเป็น ?before= เพื่อโหลดหน้าที่เก่ากว่า, null = ไม่มีแล้ว */
  nextCursor: string | null;
}

export interface OdooStatus {
  /** backend ตั้งค่า Odoo ไว้หรือไม่ */
  enabled: boolean;
  /** บัญชี Odoo ที่ผู้ใช้คนนี้ผูกไว้ */
  linked: { login: string; name: string } | null;
}

export interface AuthResponse {
  token: string;
  user: UserDTO;
}

export type AckResponse<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export type Ack<T = object> = (res: AckResponse<T>) => void;

export interface RoomPayload {
  roomId: string;
}

export interface SendMessagePayload {
  roomId: string;
  text: string;
}

export interface TypingEvent {
  roomId: string;
  user: UserDTO;
  isTyping: boolean;
}

export interface PresenceEvent {
  user: UserDTO;
  online: boolean;
}

// หมายเหตุ: server ตรวจว่ามี ack จริงก่อนเรียกเสมอ (client อย่าง Postman อาจไม่ส่ง ack มา)
export interface ClientToServerEvents {
  "room:join": (payload: RoomPayload, ack: Ack) => void;
  "room:leave": (payload: RoomPayload, ack?: Ack) => void;
  "message:send": (payload: SendMessagePayload, ack: Ack<{ message: MessageDTO }>) => void;
  "typing:start": (payload: RoomPayload) => void;
  "typing:stop": (payload: RoomPayload) => void;
}

export interface ServerToClientEvents {
  "message:new": (message: MessageDTO) => void;
  "room:new": (room: RoomDTO) => void;
  typing: (event: TypingEvent) => void;
  presence: (event: PresenceEvent) => void;
  /** ส่งให้ client ที่เพิ่งเชื่อมต่อ: รายชื่อผู้ใช้ที่ online อยู่ตอนนี้ (รวมตัวเอง) */
  "presence:init": (payload: { users: UserDTO[] }) => void;
}

export const LIMITS = {
  usernameMin: 3,
  usernameMax: 30,
  passwordMin: 6,
  displayNameMax: 50,
  roomNameMax: 50,
  messageMax: 2000,
  pageSizeDefault: 30,
  pageSizeMax: 100,
} as const;
