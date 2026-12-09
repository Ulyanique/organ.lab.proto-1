import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLongPress } from "./useLongPress";

function setup() {
  const onHold = vi.fn();
  const onClick = vi.fn();
  function Target() {
    const hold = useLongPress();
    return (
      <button
        onPointerDown={(event) => hold.start(event, onHold)}
        onClickCapture={hold.onClickCapture}
        onClick={onClick}
      >
        target
      </button>
    );
  }
  const utils = render(<Target />);
  const target = screen.getByRole("button");
  const down = (id = 1, pointerType = "touch") =>
    fireEvent.pointerDown(target, {
      pointerType,
      isPrimary: true,
      pointerId: id,
      button: 0,
      clientX: 20,
      clientY: 30,
    });
  return { ...utils, target, down, onHold, onClick };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useLongPress", () => {
  it("runs once after a stationary hold and suppresses its trailing click, not later clicks", () => {
    vi.useFakeTimers();
    const { target, down, onHold, onClick } = setup();
    down();
    act(() => {
      vi.advanceTimersByTime(549);
    });
    expect(onHold).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onHold).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.click(target);
    expect(onClick).not.toHaveBeenCalled();
    act(() => {
      vi.runAllTimers();
    });
    fireEvent.click(target);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps ordinary taps and ignores mouse holds", () => {
    vi.useFakeTimers();
    const { target, down, onHold, onClick } = setup();
    down();
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.click(target);
    down(1, "mouse");
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(onHold).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("cancels on movement, pointercancel and a second finger", () => {
    vi.useFakeTimers();
    const { target, down, onHold } = setup();
    down();
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 27, clientY: 30 });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    down();
    fireEvent.pointerCancel(window, { pointerId: 1 });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    down();
    fireEvent.pointerDown(target, {
      pointerType: "touch",
      pointerId: 2,
      button: 0,
      clientX: 30,
      clientY: 30,
    });
    // The second finger starts no new hold when it is not primary.
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(onHold).not.toHaveBeenCalled();
  });

  it("removes the exact window listeners after release and on unmount", () => {
    vi.useFakeTimers();
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const { down, unmount, onHold } = setup();
    for (let i = 0; i < 4; i++) {
      down();
      fireEvent.pointerUp(window, { pointerId: 1 });
    }
    down();
    unmount();
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(onHold).not.toHaveBeenCalled();
    for (const type of ["pointermove", "pointerup", "pointercancel", "pointerdown"]) {
      const registered = add.mock.calls.filter(([event]) => event === type);
      expect(registered).toHaveLength(5);
      for (const [, listener, options] of registered)
        expect(remove).toHaveBeenCalledWith(
          type,
          listener,
          ...(options === undefined ? [] : [options]),
        );
    }
  });
});
