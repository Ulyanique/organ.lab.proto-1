import { parsePersistedGraph, serializeGraph } from "./persistence";
import type { Graph } from "./types";

/**
 * Patch interchange codec: file payloads and share links.
 *
 * A patch travels as the same versioned envelope used for storage
 * (`serializeGraph`, schema v3), so files, URLs and `localStorage`
 * share one format — and proto-2 can adopt the same envelope
 * (see docs/labs.md, INTEROPERABILITY candidates).
 *
 * Link form: `#patch=<base64url(utf8(json))>`. Decoding always runs
 * through the sanitising parser: a link can never inject invalid nodes.
 */
export const PATCH_HASH_PREFIX = "#patch=";

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(text: string): Uint8Array {
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Encode a graph as a compact, URL-safe code (for `#patch=` links). */
export function encodePatchCode(graph: Graph): string {
  const json = serializeGraph(graph);
  return bytesToBase64Url(new TextEncoder().encode(json));
}

/** Decode a patch code produced by {@link encodePatchCode}. Never throws. */
export function decodePatchCode(code: string): Graph | null {
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(code.trim()));
    return parsePersistedGraph(json);
  } catch {
    return null;
  }
}

/** Full share URL (path + `#patch=`) for a graph, based on a base URL. */
export function patchShareUrl(graph: Graph, baseUrl: string): string {
  const url = new URL(baseUrl);
  url.hash = "";
  return `${url.toString()}${PATCH_HASH_PREFIX}${encodePatchCode(graph)}`;
}

/** Extract a graph from a location hash like `#patch=…`. Never throws. */
export function graphFromHash(hash: string): Graph | null {
  if (!hash.startsWith(PATCH_HASH_PREFIX)) return null;
  return decodePatchCode(hash.slice(PATCH_HASH_PREFIX.length));
}

/**
 * Parse patch file contents: accepts the v3 envelope or a legacy bare
 * graph JSON. Returns `null` for anything invalid (caller shows an error).
 */
export function parsePatchText(text: string): Graph | null {
  return parsePersistedGraph(text);
}

/** File name for an exported patch, e.g. `organum-patch-2026-12-05-1430.json`. */
export function patchFileName(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `organum-patch-${day}-${time}.json`;
}
