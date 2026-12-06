import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

describe("App smoke", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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

  it("Ctrl+Z undoes an added node, Ctrl+Y redoes it", () => {
    render(<App />);
    fireEvent.click(screen.getByText("+ ОРГАН"));
    expect(screen.getAllByText("ОРГАН")).toHaveLength(4);

    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
    expect(screen.getAllByText("ОРГАН")).toHaveLength(3);

    fireEvent.keyDown(window, { key: "y", code: "KeyY", ctrlKey: true });
    expect(screen.getAllByText("ОРГАН")).toHaveLength(4);
  });

  it("shows the dirty marker after an edit and clears it on undo", () => {
    render(<App />);
    expect(screen.queryByText("ИЗМЕНЕНО")).toBeNull();
    fireEvent.click(screen.getByText("+ ОРГАН"));
    expect(screen.getByText("ИЗМЕНЕНО")).toBeTruthy();
    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
    expect(screen.queryByText("ИЗМЕНЕНО")).toBeNull();
  });

  it("asks for confirmation before resetting a dirty graph", () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    render(<App />);
    // Untouched factory patch resets without a prompt.
    fireEvent.click(screen.getByText("СБРОС"));
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("+ ОРГАН"));
    fireEvent.click(screen.getByText("СБРОС"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("ОРГАН")).toHaveLength(4); // declined → graph kept

    vi.unstubAllGlobals();
  });
});
