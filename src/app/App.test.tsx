import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { defaultGraph } from "../core/graph/default-graph";
import * as download from "../lib/download";
import { GRAPH_STORAGE_KEY, serializeGraph } from "../core/graph/persistence";

// jsdom does not implement the native dialog API.
Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  },
});
Object.defineProperty(HTMLDialogElement.prototype, "close", {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.removeAttribute("open");
  },
});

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

  it("keeps saved coordinates until reset and restores them on undo", () => {
    const saved = defaultGraph();
    saved.nodes.find((node) => node.id === "orgB")!.y = 230;
    localStorage.setItem(GRAPH_STORAGE_KEY, serializeGraph(saved));
    render(<App />);
    const organ = () => document.querySelector<HTMLElement>('[data-node-id="orgB"]')!;
    expect(organ().style.top).toBe("230px");
    expect(screen.queryByText("ИЗМЕНЕНО")).toBeNull();
    fireEvent.click(screen.getByText("СБРОС"));
    expect(organ().style.top).toBe("520px");
    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
    expect(organ().style.top).toBe("230px");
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
  it("protects an unsupported saved patch and requires explicit confirmation to replace it", async () => {
    const original = JSON.stringify({ version: 4, graph: { nodes: [], edges: [] } });
    localStorage.setItem(GRAPH_STORAGE_KEY, original);
    const backup = vi
      .spyOn(download, "downloadTextFile")
      .mockImplementation(() => undefined);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("confirm", confirm);
    const { unmount } = render(<App />);
    expect(screen.getByRole("alert").textContent).toContain("Автосохранение отключено");
    fireEvent.click(screen.getByText("+ ОРГАН"));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).toBe(original);
    fireEvent.click(screen.getByText("Скачать исходник"));
    expect(backup).toHaveBeenCalledWith(
      "organum-recovery.txt",
      original,
      "text/plain;charset=utf-8",
    );
    fireEvent.click(screen.getByText("Заменить сохранение"));
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).toBe(original);
    fireEvent.click(screen.getByText("Заменить сохранение"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    const saved = JSON.parse(localStorage.getItem(GRAPH_STORAGE_KEY) ?? "null") as {
      version: number;
      graph: { nodes: unknown[] };
    };
    expect(saved.version).toBe(3);
    expect(saved.graph.nodes).toHaveLength(13);
    unmount();
    backup.mockRestore();
  });

  it("does not overwrite a protected value changed while confirmation is open", () => {
    localStorage.setItem(GRAPH_STORAGE_KEY, "old invalid data");
    const alert = vi.fn();
    vi.stubGlobal("alert", alert);
    vi.stubGlobal("confirm", () => {
      localStorage.setItem(GRAPH_STORAGE_KEY, "new invalid data");
      return true;
    });
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByText("Заменить сохранение"));
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).toBe("new invalid data");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(alert).toHaveBeenCalled();
    unmount();
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).toBe("new invalid data");
  });
  it("warns when writing fails and allows retry without losing the graph", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const { unmount } = render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Автосохранение недоступно",
      ),
    );
    set.mockRestore();
    fireEvent.click(screen.getByText("Повторить"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).not.toBeNull();
    unmount();
  });
  it("warns when another tab introduces unreadable autosave data", () => {
    const { unmount } = render(<App />);
    const raw = "newer tab data";
    localStorage.setItem(GRAPH_STORAGE_KEY, raw);
    fireEvent(
      window,
      new StorageEvent("storage", { key: GRAPH_STORAGE_KEY, newValue: raw }),
    );
    expect(screen.getByRole("alert").textContent).toContain("Автосохранение отключено");
    unmount();
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).toBe(raw);
  });
  it("keeps both the current graph and a newer saved graph until the user confirms replacement", async () => {
    const initial = defaultGraph();
    localStorage.setItem(GRAPH_STORAGE_KEY, serializeGraph(initial));
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByText("+ ОРГАН"));
    const other = serializeGraph({
      ...initial,
      nodes: initial.nodes.map((node, i) =>
        i === 0 ? { ...node, x: node.x + 10 } : node,
      ),
    });
    localStorage.setItem(GRAPH_STORAGE_KEY, other);
    fireEvent(
      window,
      new StorageEvent("storage", { key: GRAPH_STORAGE_KEY, newValue: other }),
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Автосохранение приостановлено",
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).toBe(other);
    expect(screen.getAllByText("ОРГАН")).toHaveLength(4);
    vi.stubGlobal("confirm", () => true);
    fireEvent.click(screen.getByText("Заменить сохранение"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      JSON.parse(localStorage.getItem(GRAPH_STORAGE_KEY) ?? "null").graph.nodes,
    ).toHaveLength(13);
    unmount();
  });

  it("does not overwrite an externally changed compatible graph on unmount without an event", () => {
    const initial = defaultGraph();
    localStorage.setItem(GRAPH_STORAGE_KEY, serializeGraph(initial));
    const { unmount } = render(<App />);
    const other = serializeGraph({
      ...initial,
      nodes: initial.nodes.map((node, i) =>
        i === 0 ? { ...node, x: node.x + 10 } : node,
      ),
    });
    localStorage.setItem(GRAPH_STORAGE_KEY, other);
    unmount();
    expect(localStorage.getItem(GRAPH_STORAGE_KEY)).toBe(other);
  });
  it("edits the real graph through the inspector with undo and autosave", async () => {
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Параметры нод" }));
    const dialog = screen.getByRole("dialog", { name: "Параметры нод" });
    fireEvent.change(within(dialog).getByLabelText("ТОНИКА"), { target: { value: "3" } });
    expect(
      screen.getByLabelText<HTMLSelectElement>("ТОНИКА", {
        selector: '[data-node-id="scale"] select',
      }).value,
    ).toBe("3");
    fireEvent.click(within(dialog).getByRole("button", { name: "Закрыть параметры" }));
    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
    expect(
      screen.getByLabelText<HTMLSelectElement>("ТОНИКА", {
        selector: '[data-node-id="scale"] select',
      }).value,
    ).toBe("2");
    fireEvent.keyDown(window, { key: "y", code: "KeyY", ctrlKey: true });
    await waitFor(() =>
      expect(
        JSON.parse(localStorage.getItem(GRAPH_STORAGE_KEY) ?? "null")?.graph.nodes.find(
          (n: { id: string }) => n.id === "scale",
        ).params.root,
      ).toBe("3"),
    );
    unmount();
  });
  it("cancels pending MIDI learn when the inspector closes", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Параметры нод" }));
    const dialog = screen.getByRole("dialog", { name: "Параметры нод" });
    const button = within(dialog).getByRole("button", { name: "MIDI-привязка: ТОНИКА" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Закрыть параметры" }));
    fireEvent.click(screen.getByRole("button", { name: "Параметры нод" }));
    expect(
      within(screen.getByRole("dialog", { name: "Параметры нод" }))
        .getByRole("button", { name: "MIDI-привязка: ТОНИКА" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });
});
