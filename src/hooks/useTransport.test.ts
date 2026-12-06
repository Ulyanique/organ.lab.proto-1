import { act, fireEvent, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useTransport } from "./useTransport";

describe("useTransport", () => {
  it("starts stopped with zero elapsed", () => {
    const { result } = renderHook(() => useTransport());
    expect(result.current.running).toBe(false);
    expect(result.current.elapsedSeconds).toBe(0);
  });

  it("toggle() handles a missing AudioContext gracefully (jsdom)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { result } = renderHook(() => useTransport());
    act(() => {
      result.current.toggle();
    });
    // Flush the rejected start() promise handled inside the hook.
    await Promise.resolve();
    await Promise.resolve();
    // AudioContext is unavailable in jsdom → start() rejects → caught.
    expect(result.current.running).toBe(false);
    errorSpy.mockRestore();
  });

  it("ignores Space when the event target is a form control", () => {
    const { result } = renderHook(() => useTransport());
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { code: "Space" });
    expect(result.current.running).toBe(false);
    input.remove();
  });
});
