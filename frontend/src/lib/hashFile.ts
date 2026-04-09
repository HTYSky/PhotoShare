import { sha256 } from "@noble/hashes/sha2.js";

const CHUNK = 4 * 1024 * 1024;

function toHex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i]!.toString(16).padStart(2, "0");
  }
  return s;
}

/** 流式计算 SHA-256，避免整文件进内存；onProgress 参数为 (已读字节, 总字节)。 */
export async function hashFileSha256(
  file: File,
  onProgress?: (loaded: number, total: number) => void,
): Promise<string> {
  const h = sha256.create();
  let offset = 0;
  const total = file.size;
  while (offset < total) {
    const end = Math.min(offset + CHUNK, total);
    const buf = await file.slice(offset, end).arrayBuffer();
    h.update(new Uint8Array(buf));
    offset = end;
    onProgress?.(offset, total);
  }
  return toHex(h.digest());
}
