import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";

describe("App smoke", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the brand, transport and factory patch nodes", () => {
    render(<App />);
    expect(screen.getByText("ORGANUM")).toBeTruthy();
    expect(screen.getByText("ПУСК")).toBeTruthy();
    // Factory patch node titles.
    expect(screen.getAllByText("ГАММА").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ОРГАН")).toHaveLength(3);
    expect(screen.getByText("ВЫХОД")).toBeTruthy();
    // Footer legend.
    expect(screen.getByText("ЗВУК")).toBeTruthy();
  });

  it("adds a new node from the palette", () => {
    render(<App />);
    const organsBefore = screen.getAllByText("ОРГАН").length;
    fireEvent.click(screen.getByText("+ ОРГАН"));
    expect(screen.getAllByText("ОРГАН")).toHaveLength(organsBefore + 1);
  });

  it("? toggles help, Escape closes it (LABS keymap)", () => {
    render(<App />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "?", code: "Slash", shiftKey: true });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Клавиатура")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not crash on fit/reset", () => {
    render(<App />);
    fireEvent.click(screen.getByText("ВПИСАТЬ"));
    fireEvent.click(screen.getByText("СБРОС"));
    expect(screen.getAllByText("ГАММА").length).toBeGreaterThan(0);
  });
});
