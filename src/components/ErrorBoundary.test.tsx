import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

function Bomb(): never {
  throw new Error("boom");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ErrorBoundary", () => {
  it("renders children when nothing throws", () => {
    render(
      <ErrorBoundary>
        <div>все хорошо</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText("все хорошо")).toBeTruthy();
  });

  it("shows the fallback UI with the error message on crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByText("ЧТО-ТО ПОШЛО НЕ ТАК")).toBeTruthy();
    expect(screen.getByText("boom")).toBeTruthy();
  });

  it("reload button reloads the page", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      value: { ...original, reload },
      configurable: true,
    });
    try {
      render(
        <ErrorBoundary>
          <Bomb />
        </ErrorBoundary>,
      );
      fireEvent.click(screen.getByText("ПЕРЕЗАГРУЗИТЬ"));
      expect(reload).toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "location", { value: original, configurable: true });
    }
  });
});
