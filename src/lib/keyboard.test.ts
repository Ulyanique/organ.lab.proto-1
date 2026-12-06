import { describe, expect, it } from "vitest";
import { isEditableTarget, matchShortcut, type ShortcutEventLike } from "./keyboard";

function ev(over: Partial<ShortcutEventLike> = {}): ShortcutEventLike {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target: null,
    ...over,
  };
}

/** Minimal EventTarget stand-in for matcher tests (duck-typed in lib). */
function tgt(nodeName: string, extra: Record<string, unknown> = {}): EventTarget {
  return { nodeName, ...extra } as unknown as EventTarget;
}

describe("matchShortcut — shared LABS keymap", () => {
  it("? opens help, Escape closes it (key matches, before code)", () => {
    expect(matchShortcut(ev({ key: "?", code: "Slash", shiftKey: true }))).toEqual({
      id: "app.help",
    });
    expect(matchShortcut(ev({ key: "Escape", code: "Escape" }))).toEqual({
      id: "app.close",
    });
  });

  it("F and Home fit the view (physical code, layout-independent)", () => {
    expect(matchShortcut(ev({ key: "а", code: "KeyF" }))).toEqual({ id: "view.fit" }); // RU layout
    expect(matchShortcut(ev({ key: "Home", code: "Home" }))).toEqual({ id: "view.fit" });
  });

  it("code matches require no Shift and no mod", () => {
    expect(matchShortcut(ev({ key: "F", code: "KeyF", shiftKey: true }))).toBeNull();
    expect(matchShortcut(ev({ key: "f", code: "KeyF", ctrlKey: true }))).toBeNull();
    expect(matchShortcut(ev({ key: "f", code: "KeyF", metaKey: true }))).toBeNull();
  });

  it("Alt is never a shortcut", () => {
    expect(matchShortcut(ev({ key: "?", altKey: true }))).toBeNull();
    expect(matchShortcut(ev({ code: "KeyF", altKey: true }))).toBeNull();
  });

  it("Ctrl/⌘+Z undoes, Ctrl+Y and Ctrl+Shift+Z redo", () => {
    expect(matchShortcut(ev({ key: "z", code: "KeyZ", ctrlKey: true }))).toEqual({
      id: "edit.undo",
    });
    expect(matchShortcut(ev({ key: "z", code: "KeyZ", metaKey: true }))).toEqual({
      id: "edit.undo",
    });
    expect(
      matchShortcut(ev({ key: "z", code: "KeyZ", ctrlKey: true, shiftKey: true })),
    ).toEqual({ id: "edit.redo" });
    expect(matchShortcut(ev({ key: "y", code: "KeyY", ctrlKey: true }))).toEqual({
      id: "edit.redo",
    });
    expect(
      matchShortcut(ev({ key: "y", code: "KeyY", ctrlKey: true, shiftKey: true })),
    ).toBeNull();
    expect(matchShortcut(ev({ key: "z", code: "KeyZ" }))).toBeNull();
  });

  it("ignores auto-repeat except for arrows", () => {
    expect(matchShortcut(ev({ key: "?", repeat: true }))).toBeNull();
    expect(matchShortcut(ev({ code: "KeyF", repeat: true }))).toBeNull();
    expect(matchShortcut(ev({ key: "ArrowLeft", repeat: true }))).toEqual({
      id: "node.move",
      dx: -1,
      dy: 0,
    });
  });
});

describe("matchShortcut — local organ.lab domain", () => {
  it("Space toggles transport, but not when a button has focus", () => {
    expect(matchShortcut(ev({ key: " ", code: "Space" }))).toEqual({
      id: "transport.toggle",
    });
    expect(
      matchShortcut(ev({ key: " ", code: "Space", target: tgt("BUTTON") })),
    ).toBeNull();
  });

  it("Delete and Backspace delete the focused node", () => {
    expect(matchShortcut(ev({ key: "Delete", code: "Delete" }))).toEqual({
      id: "node.delete",
    });
    expect(matchShortcut(ev({ key: "Backspace", code: "Backspace" }))).toEqual({
      id: "node.delete",
    });
  });

  it("arrows move the focused node (Shift allowed for fine steps)", () => {
    expect(matchShortcut(ev({ key: "ArrowUp" }))).toEqual({
      id: "node.move",
      dx: 0,
      dy: -1,
    });
    expect(matchShortcut(ev({ key: "ArrowDown", shiftKey: true }))).toEqual({
      id: "node.move",
      dx: 0,
      dy: 1,
    });
    expect(matchShortcut(ev({ key: "ArrowRight", ctrlKey: true }))).toBeNull();
  });

  it("returns null for ordinary keys", () => {
    expect(matchShortcut(ev({ key: "a", code: "KeyA" }))).toBeNull();
    expect(matchShortcut(ev({ key: "1", code: "Digit1" }))).toBeNull();
  });
});

describe("isEditableTarget", () => {
  it("detects form fields and contentEditable, duck-typed", () => {
    expect(isEditableTarget(tgt("INPUT"))).toBe(true);
    expect(isEditableTarget(tgt("SELECT"))).toBe(true);
    expect(isEditableTarget(tgt("TEXTAREA"))).toBe(true);
    expect(isEditableTarget(tgt("DIV", { isContentEditable: true }))).toBe(true);
    expect(isEditableTarget(tgt("DIV", { isContentEditable: false }))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(undefined)).toBe(false);
  });

  it("shortcuts are fully disabled while typing in a field", () => {
    const field = tgt("INPUT");
    expect(matchShortcut(ev({ key: "?", target: field }))).toBeNull();
    expect(matchShortcut(ev({ key: "Delete", target: field }))).toBeNull();
    expect(matchShortcut(ev({ key: "ArrowLeft", target: field }))).toBeNull();
    expect(matchShortcut(ev({ code: "Space", target: field }))).toBeNull();
  });
});
