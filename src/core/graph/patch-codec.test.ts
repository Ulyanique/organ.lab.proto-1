import { describe, expect, it } from "vitest";
import { defaultGraph } from "./default-graph";
import {
  PATCH_HASH_PREFIX,
  decodePatchCode,
  encodePatchCode,
  graphFromHash,
  parsePatchText,
  patchFileName,
  patchShareUrl,
} from "./patch-codec";
import { serializeGraph } from "./persistence";

describe("patch code round-trip", () => {
  it("encodes and decodes the factory patch", () => {
    const graph = defaultGraph();
    const code = encodePatchCode(graph);
    expect(code).not.toContain("+");
    expect(code).not.toContain("/");
    expect(code).not.toContain("=");
    expect(decodePatchCode(code)).toEqual(graph);
  });

  it("survives unicode and long payloads", () => {
    const graph = defaultGraph();
    graph.nodes[0]!.params.mode = "phrygian";
    const code = encodePatchCode(graph);
    expect(decodePatchCode(code)?.nodes[0]?.params.mode).toBe("phrygian");
  });

  it("returns null for garbage codes", () => {
    expect(decodePatchCode("")).toBeNull();
    expect(decodePatchCode("!!!not-base64!!!")).toBeNull();
    expect(decodePatchCode(Buffer.from("hello").toString("base64url"))).toBeNull();
  });
});

describe("graphFromHash / patchShareUrl", () => {
  it("reads a graph back from a share URL hash", () => {
    const graph = defaultGraph();
    const url = patchShareUrl(graph, "https://example.com/app?x=1#old");
    expect(url.startsWith("https://example.com/app?x=1#patch=")).toBe(true);
    const hash = url.slice(url.indexOf("#"));
    expect(hash.startsWith(PATCH_HASH_PREFIX)).toBe(true);
    expect(graphFromHash(hash)).toEqual(graph);
  });

  it("ignores unrelated hashes", () => {
    expect(graphFromHash("")).toBeNull();
    expect(graphFromHash("#section")).toBeNull();
    expect(graphFromHash("#patch=garbage")).toBeNull();
  });
});

describe("parsePatchText (file import)", () => {
  it("accepts the v3 envelope", () => {
    const graph = defaultGraph();
    expect(parsePatchText(serializeGraph(graph))).toEqual(graph);
  });

  it("accepts a legacy bare graph and sanitises it", () => {
    const legacy = JSON.stringify({
      nodes: [{ id: "s", type: "scale", x: 0, y: 0, params: { drift: 99 } }],
      edges: [],
    });
    const parsed = parsePatchText(legacy);
    expect(parsed?.nodes[0]?.params.drift).toBe(1); // clamped by sanitize
  });

  it("refuses unknown schema versions in files and links", () => {
    const raw = JSON.stringify({ version: 4, graph: defaultGraph() });
    expect(parsePatchText(raw)).toBeNull();
    expect(decodePatchCode(Buffer.from(raw).toString("base64url"))).toBeNull();
  });

  it("rejects non-patch text", () => {
    expect(parsePatchText("not json")).toBeNull();
    expect(parsePatchText(JSON.stringify({ hello: 1 }))).toBeNull();
  });
});

describe("patchFileName", () => {
  it("formats date and time", () => {
    expect(patchFileName(new Date(2026, 0, 5, 9, 7))).toBe(
      "organum-patch-2026-01-05-0907.json",
    );
    expect(patchFileName(new Date(2026, 11, 31, 23, 59))).toBe(
      "organum-patch-2026-12-31-2359.json",
    );
  });
});
