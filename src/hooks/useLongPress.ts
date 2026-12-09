import { useEffect, useRef } from "react";

/** One active touch/pen hold per owner; all global listeners are removed on every exit. */
export function useLongPress() {
  const cancelRef = useRef<(() => void) | null>(null);
  const suppress = useRef(false);
  const resetRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      cancelRef.current?.();
      window.clearTimeout(resetRef.current);
    },
    [],
  );

  function start(e: React.PointerEvent, action: () => void) {
    if (e.pointerType === "mouse" || e.button !== 0 || !e.isPrimary) return;
    cancelRef.current?.();
    window.clearTimeout(resetRef.current);
    suppress.current = false;
    const { pointerId, clientX: x, clientY: y } = e;
    let fired = false;
    const cancel = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", aborted);
      window.removeEventListener("pointerdown", another, true);
      cancelRef.current = null;
    };
    const move = (event: PointerEvent) => {
      if (
        event.pointerId === pointerId &&
        (Math.abs(event.clientX - x) > 6 || Math.abs(event.clientY - y) > 6)
      ) {
        cancel();
        suppress.current = false;
      }
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      cancel();
      if (fired)
        resetRef.current = window.setTimeout(() => {
          suppress.current = false;
        }, 0);
    };
    const aborted = (event: PointerEvent) => {
      if (event.pointerId === pointerId) {
        cancel();
        suppress.current = false;
      }
    };
    const another = () => {
      cancel();
      suppress.current = false;
    };
    const timer = window.setTimeout(() => {
      fired = true;
      suppress.current = true;
      action();
    }, 550);
    cancelRef.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", aborted);
    window.addEventListener("pointerdown", another, true);
  }

  function onClickCapture(e: React.MouseEvent) {
    if (!suppress.current) return;
    suppress.current = false;
    e.preventDefault();
    e.stopPropagation();
  }
  return { start, onClickCapture };
}
