import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultGraph } from "@/core/graph/default-graph";
import { TOOL_ACTION_EVENT } from "@/lib/context-menu";
import { Toolbar } from "./Toolbar";

function setup() {
  const onReplace = vi.fn();
  const onHelp = vi.fn();
  const onResetView = vi.fn();
  render(
    <Toolbar
      graph={defaultGraph()}
      onReplace={onReplace}
      onHelp={onHelp}
      onResetView={onResetView}
    />,
  );
  return { onReplace, onHelp, onResetView };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Toolbar", () => {
  it("loads a factory preset through onReplace", () => {
    const { onReplace } = setup();
    fireEvent.change(screen.getByLabelText("Фабричный пресет"), {
      target: { value: "timbre" },
    });
    expect(onReplace).toHaveBeenCalledTimes(1);
    const graph = onReplace.mock.calls[0]?.[0] as { nodes: { type: string }[] };
    expect(graph.nodes.some((n) => n.type === "filter")).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Тембровый этюд");
  });

  it("exports the current graph as a JSON download", () => {
    setup();
    const createObjectURL = vi.fn(() => "blob:x");
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectURL,
      configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Экспорт файла" }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("сохранён");
  });

  it("imports a patch file and reports invalid files", async () => {
    const { onReplace } = setup();
    const valid = new File(
      ['{"version":3,"savedAt":0,"graph":{"nodes":[],"edges":[]}}'],
      "p.json",
      {
        type: "application/json",
      },
    );
    const input = screen.getByLabelText("Файл патча для импорта");
    fireEvent.change(input, { target: { files: [valid] } });
    await waitFor(() => expect(onReplace).toHaveBeenCalledTimes(1));

    const invalid = new File(["not json"], "bad.json", { type: "application/json" });
    fireEvent.change(input, { target: { files: [invalid] } });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "версия не поддерживается",
      ),
    );
    expect(onReplace).toHaveBeenCalledTimes(1);
  });

  it("copies a share link to the clipboard", async () => {
    setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.click(screen.getByRole("button", { name: "Поделиться ссылкой" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain("#patch=");
  });

  it("wires help and view callbacks", () => {
    const { onHelp, onResetView } = setup();
    fireEvent.click(screen.getByRole("button", { name: "?" }));
    fireEvent.click(screen.getByRole("button", { name: "Вид" }));
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(onResetView).toHaveBeenCalledTimes(1);
  });
});

describe("Toolbar context menus", () => {
  function mount(onMenu = vi.fn()) {
    const onHelp = vi.fn();
    render(
      <Toolbar
        graph={defaultGraph()}
        onReplace={vi.fn()}
        onHelp={onHelp}
        onResetView={vi.fn()}
        onMenu={onMenu}
      />,
    );
    return { onMenu, onHelp };
  }

  it("asks the canvas for the menu on right click, with that tool", () => {
    const { onMenu } = mount();
    const view = screen.getByRole("button", { name: "Вид" });
    expect(fireEvent.contextMenu(view)).toBe(false); // browser menu suppressed
    expect(onMenu).toHaveBeenCalledWith("view", view);
  });

  it("opens a menu on a touch long press but not on a mouse press", () => {
    vi.useFakeTimers();
    try {
      const { onMenu } = mount();
      const help = screen.getByRole("button", { name: "?" });
      fireEvent.pointerDown(help, { pointerType: "mouse", button: 0 });
      vi.advanceTimersByTime(700);
      expect(onMenu).not.toHaveBeenCalled();
      fireEvent.pointerDown(help, { pointerType: "touch", isPrimary: true, button: 0 });
      vi.advanceTimersByTime(700);
      expect(onMenu).toHaveBeenCalledWith("help", help);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not fire the primary toolbar action when a long press opens its menu", () => {
    vi.useFakeTimers();
    try {
      const { onHelp, onMenu } = mount();
      const help = screen.getByRole("button", { name: "?" });
      fireEvent.pointerDown(help, {
        pointerType: "touch",
        isPrimary: true,
        pointerId: 1,
        button: 0,
      });
      vi.advanceTimersByTime(600);
      fireEvent.pointerUp(window, { pointerId: 1 });
      fireEvent.click(help);
      expect(onMenu).toHaveBeenCalledTimes(1);
      expect(onHelp).not.toHaveBeenCalled();
      vi.runAllTimers();
      fireEvent.click(help);
      expect(onHelp).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels toolbar holds after dragging", () => {
    vi.useFakeTimers();
    try {
      const { onMenu } = mount();
      const help = screen.getByRole("button", { name: "?" });
      fireEvent.pointerDown(help, {
        pointerType: "touch",
        isPrimary: true,
        pointerId: 1,
        button: 0,
        clientX: 20,
        clientY: 20,
      });
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 40, clientY: 20 });
      vi.advanceTimersByTime(600);
      expect(onMenu).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("loads a preset chosen in the compact menu", () => {
    const onReplace = vi.fn();
    render(
      <Toolbar
        graph={defaultGraph()}
        onReplace={onReplace}
        onHelp={vi.fn()}
        onResetView={vi.fn()}
      />,
    );
    fireEvent(window, new CustomEvent(TOOL_ACTION_EVENT, { detail: "preset.timbre" }));
    expect(onReplace).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("Тембровый этюд");
  });

  it("runs the action of a menu entry it owns", () => {
    const { onHelp } = mount();
    fireEvent(window, new CustomEvent(TOOL_ACTION_EVENT, { detail: "tool.help" }));
    expect(onHelp).toHaveBeenCalledTimes(1);
    // Unknown actions are ignored instead of throwing.
    fireEvent(window, new CustomEvent(TOOL_ACTION_EVENT, { detail: "view.fit" }));
    expect(onHelp).toHaveBeenCalledTimes(1);
  });
});
