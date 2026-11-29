import { PROTOCOL_VERSION } from "@filestream/protocol/constants";
import { jsonResponse } from "../utils/response.js";

export function handleHealth(): Response {
  return jsonResponse({
    ok: true,
    status: "healthy",
    timestamp: new Date().toISOString(),
  });
}

export function handleVersion(): Response {
  return jsonResponse({
    ok: true,
    name: "filestream-signaling",
    version: "0.1.0",
    protocolVersion: PROTOCOL_VERSION,
  });
}
