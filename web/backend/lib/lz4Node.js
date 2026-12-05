/**
 * Node-side LZ4 helper for the backend. The Convex WASM module
 * (web/convex/lz4.ts) targets the Convex runtime and can't run here, so we
 * use lz4-wasm-nodejs for the Node process instead. The on-the-wire format
 * is identical (raw LZ4 block), so blobs round-trip between the two ends.
 */
import * as lz4 from 'lz4-wasm-nodejs';

/**
 * @param {unknown[]} messages
 * @returns {Promise<Buffer>}
 */
export async function compressHistoryBlob(messages) {
  const json = JSON.stringify(messages);
  return Buffer.from(lz4.compress(new TextEncoder().encode(json)));
}

/**
 * @param {Buffer | Uint8Array} buffer
 * @returns {Promise<unknown[]>}
 */
export async function decompressHistoryBlob(buffer) {
  const decompressed = lz4.decompress(new Uint8Array(buffer));
  return JSON.parse(new TextDecoder().decode(decompressed));
}
