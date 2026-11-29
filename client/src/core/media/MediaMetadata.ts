const IMAGE_EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

const VIDEO_EXT_MIME: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
};

export const SUPPORTED_IMAGE_MIMES = new Set(Object.values(IMAGE_EXT_MIME));
export const SUPPORTED_VIDEO_MIMES = new Set(Object.values(VIDEO_EXT_MIME));

export function resolveMediaMimeType(file: Pick<File, "name" | "type">): string | null {
  const declared = file.type.toLowerCase().trim();
  if (SUPPORTED_IMAGE_MIMES.has(declared) || SUPPORTED_VIDEO_MIMES.has(declared)) {
    return declared;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext in IMAGE_EXT_MIME) return IMAGE_EXT_MIME[ext]!;
  if (ext in VIDEO_EXT_MIME) return VIDEO_EXT_MIME[ext]!;
  return null;
}

export function isImageMime(mimeType: string): boolean {
  return SUPPORTED_IMAGE_MIMES.has(mimeType.toLowerCase());
}

export function isVideoMime(mimeType: string): boolean {
  return SUPPORTED_VIDEO_MIMES.has(mimeType.toLowerCase());
}
