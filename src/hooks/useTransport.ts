import { useCallback, useEffect, useState } from "react";
import { engine } from "../audio/engine";

export interface Transport {
  running: boolean;
  elapsedSeconds: number;
  toggle: () => void;
}

/**
 * Play/stop transport: drives the audio engine, tracks elapsed time while
 * running, and binds the Space key (outside form controls) to toggle.
 */
export function useTransport(): Transport {
  const [running, setRunning] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const toggle = useCallback(() => {
    if (engine.running) {
      engine.stop();
      setRunning(false);
    } else {
      engine
        .start()
        .then(() => {
          setRunning(true);
          setElapsedSeconds(0);
        })
        .catch((err: unknown) => {
          console.error(err);
        });
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (
        e.code === "Space" &&
        !["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(tag)
      ) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle]);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  return { running, elapsedSeconds, toggle };
}
