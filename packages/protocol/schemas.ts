import { z } from "zod";

export const RoomIdSchema = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid room ID format");

export const PinSchema = z
  .string()
  .regex(/^\d{4}$/, "PIN must be exactly 4 digits");

export const HighEntropyTokenSchema = z
  .string()
  .min(32)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid token format");

export const PeerIdSchema = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid peer ID format");

export const PeerRoleSchema = z.enum(["host", "guest"]);
export type PeerRole = z.infer<typeof PeerRoleSchema>;

export const JoinMethodSchema = z.enum(["pin", "qr"]);
export type JoinMethod = z.infer<typeof JoinMethodSchema>;

export const CreateRoomResponseSchema = z.object({
  ok: z.literal(true),
  roomId: RoomIdSchema,
  pin: PinSchema,
  pinExpiresAt: z.number().int().positive(),
  qrToken: HighEntropyTokenSchema,
  roomExpiresAt: z.number().int().positive(),
  hostPeerId: PeerIdSchema,
  hostSessionToken: HighEntropyTokenSchema,
  wsTicket: HighEntropyTokenSchema,
});

export const JoinRoomRequestSchema = z
  .object({
    pin: PinSchema.optional(),
    qrToken: HighEntropyTokenSchema.optional(),
    roomId: RoomIdSchema.optional(),
  })
  .refine((data) => Boolean(data.pin) !== Boolean(data.qrToken), {
    message: "Provide either pin or qrToken, not both",
  });

export const PeerActionRequestSchema = z.object({
  peerId: PeerIdSchema,
});

export const ErrorResponseSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
