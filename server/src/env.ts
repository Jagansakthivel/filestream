export interface Env {
  ENVIRONMENT: string;
  ALLOWED_ORIGINS: string;
  ROOM_REGISTRY: DurableObjectNamespace;
  ROOM: DurableObjectNamespace;
}
