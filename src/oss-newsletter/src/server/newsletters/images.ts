/** Image uploads: JPEG, PNG and GIF, identified by their bytes, with their size read from the header. */
import type { ImageUpload } from "../../shared/api";
import { IMAGE_BASE_URL } from "../../shared/constants";

export class InvalidImageError extends Error {}

type ImageType = { contentType: "image/jpeg" | "image/png" | "image/gif"; extension: string };

export interface ImageInfo extends ImageType {
  width: number;
  height: number;
}

const startsWith = (bytes: Uint8Array, signature: number[]) => signature.every((b, i) => bytes[i] === b);

function pngSize(view: DataView): { width: number; height: number } {
  // The IHDR chunk follows the 8-byte signature and its 8-byte length and type.
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function gifSize(view: DataView): { width: number; height: number } {
  return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
}

/** Walks the JPEG segments to the first start-of-frame marker. */
function jpegSize(bytes: Uint8Array, view: DataView): { width: number; height: number } {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) throw new InvalidImageError("The JPEG is damaged");
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  throw new InvalidImageError("The JPEG has no size");
}

export function readImage(data: ArrayBuffer): ImageInfo {
  const bytes = new Uint8Array(data);
  const view = new DataView(data);
  let info: ImageInfo;
  if (bytes.length >= 24 && startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    info = { contentType: "image/png", extension: "png", ...pngSize(view) };
  } else if (bytes.length >= 10 && startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) {
    info = { contentType: "image/gif", extension: "gif", ...gifSize(view) };
  } else if (bytes.length >= 4 && startsWith(bytes, [0xff, 0xd8, 0xff])) {
    info = { contentType: "image/jpeg", extension: "jpg", ...jpegSize(bytes, view) };
  } else {
    throw new InvalidImageError("Images must be JPEG, PNG or GIF");
  }
  if (info.width === 0 || info.height === 0) throw new InvalidImageError("The image has no size");
  return info;
}

/** Stores the image in R2, records it, and returns its public URL. */
export async function storeImage(db: D1Database, bucket: R2Bucket, data: ArrayBuffer, now: Date): Promise<ImageUpload> {
  const info = readImage(data);
  const key = `${crypto.randomUUID()}.${info.extension}`;
  await bucket.put(key, data, { httpMetadata: { contentType: info.contentType } });
  await db
    .prepare("INSERT INTO images (object_key, content_type, width, height, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(key, info.contentType, info.width, info.height, now.toISOString())
    .run();
  return { url: `${IMAGE_BASE_URL}/${key}`, width: info.width, height: info.height };
}
