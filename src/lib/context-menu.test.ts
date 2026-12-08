import { describe, expect, it } from "vitest";
import { buildMenu, menuPosition, stepIndex } from "./context-menu";

const ctx = { canUndo: true, canRedo: true };

describe("buildMenu", () => {
  it("offers node actions plus history", () => {
    const ids = buildMenu({ kind: "node", nodeId: "n1", title: "ОРГАН" }, ctx).map(
      (i) => i.id,
    );
    expect(ids).toEqual([
      "node.inspect",
      "node.front",
      "node.fit",
      "node.duplicate",
      "node.delete",
      "undo",
      "redo",
    ]);
  });

  it("marks delete as destructive and undo/redo as unavailable without history", () => {
    const items = buildMenu(
      { kind: "node", nodeId: "n1", title: "" },
      {
        canUndo: false,
        canRedo: false,
      },
    );
    expect(items.find((i) => i.id === "node.delete")?.danger).toBe(true);
    expect(items.find((i) => i.id === "undo")?.disabled).toBe(true);
    expect(items.find((i) => i.id === "redo")?.disabled).toBe(true);
  });

  it("offers only deletion for a cable", () => {
    const ids = buildMenu({ kind: "edge", edgeId: "e1" }, ctx).map((i) => i.id);
    expect(ids).toEqual(["edge.delete", "undo", "redo"]);
  });

  it("offers canvas actions on empty space", () => {
    const ids = buildMenu({ kind: "canvas" }, ctx).map((i) => i.id);
    expect(ids).toEqual(["canvas.fit", "undo", "redo"]);
  });

  it("offers every addable node type on empty space when provided", () => {
    const items = buildMenu(
      { kind: "canvas" },
      {
        ...ctx,
        addable: [
          { type: "organ", title: "ОРГАН" },
          { type: "spectrogram", title: "СПЕКТРОГРАММА" },
        ],
      },
    );
    expect(items.map((i) => i.id)).toEqual([
      "canvas.fit",
      "add.organ",
      "add.spectrogram",
      "undo",
      "redo",
    ]);
    expect(items.find((i) => i.id === "add.organ")?.label).toBe("+ ОРГАН");
    expect(items.find((i) => i.id === "add.organ")?.separatorBefore).toBe(true);
  });

  it("offers only view and history for the compact header menu", () => {
    const ids = buildMenu(
      { kind: "canvas" },
      { ...ctx, viewOnly: true, presets: [{ id: "timbre", title: "Тембровый этюд" }] },
    ).map((i) => i.id);
    expect(ids).toEqual([
      "tool.inspect",
      "view.fit",
      "view.reset",
      "view.zoom-in",
      "view.zoom-out",
      "preset.timbre",
      "tool.export",
      "tool.import",
      "tool.share",
      "tool.help",
      "undo",
      "redo",
    ]);
  });

  it("scopes a tool menu to that tool", () => {
    expect(buildMenu({ kind: "tool", tool: "view" }, ctx).map((i) => i.id)).toEqual([
      "view.fit",
      "view.reset",
      "view.zoom-in",
      "view.zoom-out",
    ]);
    expect(buildMenu({ kind: "tool", tool: "help" }, ctx).map((i) => i.id)).toEqual([
      "tool.help",
    ]);
    expect(
      buildMenu(
        { kind: "tool", tool: "patch" },
        { ...ctx, presets: [{ id: "timbre", title: "Тембровый этюд" }] },
      ).map((i) => i.id),
    ).toEqual(["preset.timbre", "tool.export", "tool.import", "tool.share"]);
    // Without presets the menu still works (the bar may not pass them).
    expect(buildMenu({ kind: "tool", tool: "patch" }, ctx).map((i) => i.id)).toEqual([
      "tool.export",
      "tool.import",
      "tool.share",
    ]);
  });

  it("keeps hints on the shortcuts it advertises", () => {
    const items = buildMenu({ kind: "canvas" }, ctx);
    expect(items.find((i) => i.id === "canvas.fit")?.hint).toBe("F");
    expect(
      buildMenu({ kind: "node", nodeId: "n", title: "" }, ctx).find(
        (i) => i.id === "node.delete",
      )?.hint,
    ).toBe("Del");
  });
});

describe("menuPosition", () => {
  const viewport = { width: 360, height: 780 };
  const size = { width: 196, height: 200 };

  it("opens at the anchor when there is room", () => {
    expect(menuPosition({ x: 40, y: 60 }, size, viewport)).toEqual({ x: 40, y: 60 });
  });

  it("flips inside the viewport near the right and bottom edges", () => {
    expect(menuPosition({ x: 340, y: 770 }, size, viewport)).toEqual({
      x: 360 - 196 - 8,
      y: 780 - 200 - 8,
    });
  });

  it("never returns a negative position on a tiny viewport", () => {
    const tiny = { width: 120, height: 100 };
    expect(menuPosition({ x: 0, y: 0 }, size, tiny)).toEqual({ x: 8, y: 8 });
  });
});

describe("stepIndex", () => {
  it("starts at the first item going down and the last going up", () => {
    expect(stepIndex(-1, 1, 3)).toBe(0);
    expect(stepIndex(-1, -1, 3)).toBe(2);
  });

  it("wraps around both ways", () => {
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
  });

  it("has no cursor for an empty menu", () => {
    expect(stepIndex(-1, 1, 0)).toBe(-1);
  });
});
