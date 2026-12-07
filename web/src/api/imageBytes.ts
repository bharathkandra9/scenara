// Checks shared by everything that stores images: the formats the API
// accepts, and how an image is named (the SHA-256 of its bytes).

export type ImageType = "image/png" | "image/jpeg";

/** The most bytes one image may take: the hosted service's default limit. */
export const maxImageBytes = 5 * 1024 * 1024;

/** The type of an image from its first bytes, or undefined if it is neither PNG nor JPEG. */
export function sniffImage(bytes: Uint8Array): ImageType | undefined {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => bytes[i] === b)) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return undefined;
}

/** The lowercase hex SHA-256 of bytes: an image's name. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const validHash = (hash: string) => /^[0-9a-f]{64}$/.test(hash);
