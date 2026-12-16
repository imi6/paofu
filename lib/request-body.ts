import "server-only";
import { isIP } from "node:net";

/** Trust only an explicitly configured reverse proxy which overwrites this header. */
export function clientAddress(headers: Pick<Headers, "get">): string {
  if (process.env.TRUST_PROXY !== "true") return "unknown";
  const value = headers.get("x-real-ip")?.trim();
  return value && isIP(value) ? value.toLowerCase() : "unknown";
}

/** Content-Length is only a hint. Bound the actual bytes read, including chunked requests. */
export async function readLimitedText(request: Request, maxBytes: number): Promise<string> {
  const length = request.headers.get("content-length");
  if (length !== null && !/^\d+$/.test(length)) throw new TypeError("Invalid length");
  if (Number(length) > maxBytes) throw new RangeError("Body too large");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0;
  const chunks: string[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new RangeError("Body too large");
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
