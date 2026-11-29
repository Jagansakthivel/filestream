import type { Env } from "./env.js";
import { handleHealth, handleVersion } from "./routes/health.js";
import {
  handleApprovePeer,
  handleCreateRoom,
  handleDeclinePeer,
  handleDeleteRoom,
  handleIssueWsTicket,
  handleJoinRoom,
  handleRegeneratePin,
  handleWebSocketUpgrade,
} from "./routes/rooms.js";
import {
  assertValidOrigin,
  assertWebSocketOrigin,
  buildCorsHeaders,
} from "./security/origin.js";
import { isAppError } from "./utils/errors.js";
import { logEvent } from "./utils/logger.js";
import { errorResponse, withCorsHeaders } from "./utils/response.js";

export { Room } from "./durable-objects/Room.js";
export { RoomRegistry } from "./durable-objects/RoomRegistry.js";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const corsHeaders = buildCorsHeaders(origin, env);

    try {
      // Handle CORS preflight inside the error boundary.
      if (request.method === "OPTIONS") {
        assertValidOrigin(request, env);
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      // WebSocket signaling endpoint
      if (request.method === "GET" && url.pathname === "/ws") {
        assertWebSocketOrigin(request, env);
        return await handleWebSocketUpgrade(request, env);
      }

      // Health & version endpoints (allow GET without strict origin failure if needed, or validate)
      if (request.method === "GET" && url.pathname === "/health") {
        return withCorsHeaders(handleHealth(), corsHeaders);
      }
      if (request.method === "GET" && url.pathname === "/api/version") {
        return withCorsHeaders(handleVersion(), corsHeaders);
      }

      // Enforce strict origin validation on API routes
      assertValidOrigin(request, env);

      if (request.method === "POST" && url.pathname === "/api/rooms") {
        return withCorsHeaders(await handleCreateRoom(request, env), corsHeaders);
      }

      if (request.method === "POST" && url.pathname === "/api/rooms/join") {
        return withCorsHeaders(await handleJoinRoom(request, env), corsHeaders);
      }

      // Room-scoped routes: /api/rooms/:id/...
      const roomMatch = /^\/api\/rooms\/([A-Za-z0-9_-]+)(?:\/([a-z-]+))?$/.exec(
        url.pathname
      );
      if (roomMatch) {
        const roomId = roomMatch[1]!;
        const action = roomMatch[2];

        if (request.method === "POST" && action === "approve") {
          return withCorsHeaders(
            await handleApprovePeer(request, env, roomId),
            corsHeaders
          );
        }
        if (request.method === "POST" && action === "decline") {
          return withCorsHeaders(
            await handleDeclinePeer(request, env, roomId),
            corsHeaders
          );
        }
        if (request.method === "POST" && action === "regenerate-pin") {
          return withCorsHeaders(
            await handleRegeneratePin(request, env, roomId),
            corsHeaders
          );
        }
        if (request.method === "POST" && action === "ws-ticket") {
          return withCorsHeaders(
            await handleIssueWsTicket(request, env, roomId),
            corsHeaders
          );
        }
        if (request.method === "DELETE" && !action) {
          return withCorsHeaders(
            await handleDeleteRoom(request, env, roomId),
            corsHeaders
          );
        }
      }

      return withCorsHeaders(
        errorResponse(404, "NOT_FOUND", "Endpoint not found"),
        corsHeaders
      );
    } catch (err) {
      if (isAppError(err)) {
        return withCorsHeaders(
          errorResponse(err.status, err.code, err.message, err.headers),
          corsHeaders
        );
      }
      logEvent("error", "worker.unhandled_error", {
        path: url.pathname,
        method: request.method,
      });
      return withCorsHeaders(
        errorResponse(500, "INTERNAL_ERROR", "Internal server error"),
        corsHeaders
      );
    }
  },
};
