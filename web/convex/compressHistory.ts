/**
 * Compress / decompress message history blobs using LZ4.
 *
 * Ported from chef/convex/compressMessages.ts. The only adaptation is the
 * SerializedMessage type — we derive it from the Convex schema's Doc helper
 * so it stays in sync with the `messages` table.
 */
import { Lz4 } from "./lz4";
import type { Doc } from "./_generated/dataModel";

export type SerializedMessage = Omit<Doc<"messages">, "_id" | "_creationTime">;

export async function compressMessages(
  messages: SerializedMessage[],
): Promise<Uint8Array> {
  const lz4 = await Lz4.initialize();
  return lz4.compress(new TextEncoder().encode(JSON.stringify(messages)));
}

export async function decompressMessages(
  response: Response,
): Promise<SerializedMessage[]> {
  const lz4 = await Lz4.initialize();
  const compressed = await response.arrayBuffer();
  const decompressed = lz4.decompress(new Uint8Array(compressed));
  return JSON.parse(new TextDecoder().decode(decompressed));
}
