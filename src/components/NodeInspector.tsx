import { useLayoutEffect, useRef, useState } from "react";
import { NODE_DEFS } from "../core/graph/node-defs";
import type { Graph, ParamValue } from "../core/graph/types";
import type { MidiLearnTarget } from "../lib/midi-learn";
import { ParamRow } from "./node/ParamRow";

interface Props {
  graph: Graph;
  initialId?: string;
  returnFocus?: HTMLElement | null;
  midiCcsByNode: ReadonlyMap<string, Readonly<Record<string, number>>>;
  learnTarget: MidiLearnTarget | null;
  onParam: (id: string, key: string, value: ParamValue) => void;
  onMidiToggle: (id: string, key: string) => void;
  onMidiClear: (id: string, key: string) => void;
  onClose: () => void;
}

/** Unscaled editor: the same graph, parameter mapping and MIDI learn as the canvas. */
export function NodeInspector({
  graph,
  initialId,
  returnFocus,
  midiCcsByNode,
  learnTarget,
  onParam,
  onMidiToggle,
  onMidiClear,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(initialId ?? graph.nodes[0]?.id ?? "");
  const node = graph.nodes.find((n) => n.id === id) ?? graph.nodes[0];

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const previous =
      returnFocus ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    el.showModal();
    (
      el.querySelector<HTMLElement>(".inspector-node") ??
      el.querySelector<HTMLElement>("button")
    )?.focus();
    return () => {
      el.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [returnFocus]);

  return (
    <dialog
      ref={dialog}
      className="node-inspector"
      aria-label="Параметры нод"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="inspector-header">
        <h2>ПАРАМЕТРЫ НОД</h2>
        <button
          type="button"
          className="inspector-close"
          aria-label="Закрыть параметры"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <div className="inspector-body">
        {node ? (
          <>
            <label className="inspector-node-label" htmlFor="inspector-node">
              НОДА
            </label>
            <select
              id="inspector-node"
              className="inspector-node"
              value={node.id}
              onChange={(e) => setId(e.target.value)}
            >
              {graph.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {NODE_DEFS[n.type].title} · {n.id}
                </option>
              ))}
            </select>
            <p className="inspector-hint">M — привязать MIDI; × — снять привязку.</p>
            {NODE_DEFS[node.type].params.length ? (
              NODE_DEFS[node.type].params.map((spec) => (
                <ParamRow
                  key={spec.key}
                  large
                  spec={spec}
                  value={node.params[spec.key] ?? spec.def}
                  onChange={(value) => onParam(node.id, spec.key, value)}
                  midiCc={midiCcsByNode.get(node.id)?.[spec.key] ?? null}
                  learning={
                    learnTarget?.nodeId === node.id && learnTarget.param === spec.key
                  }
                  onMidiToggle={() => onMidiToggle(node.id, spec.key)}
                  onMidiClear={() => onMidiClear(node.id, spec.key)}
                />
              ))
            ) : (
              <p>У этой ноды нет параметров.</p>
            )}
          </>
        ) : (
          <p>В патче пока нет нод.</p>
        )}
      </div>
    </dialog>
  );
}
