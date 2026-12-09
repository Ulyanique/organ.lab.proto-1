import { useCallback, useEffect, useMemo, useState } from "react";
import { NODE_DEFS } from "../core/graph/node-defs";
import type { Graph, ParamValue } from "../core/graph/types";
import type { MidiCc } from "../lib/midi";
import {
  ccToParamValue,
  loadMidiMap,
  midiMapKey,
  parseMidiMapKey,
  pruneMidiMap,
  saveMidiMap,
  targetsForCc,
  type MidiLearnTarget,
  type MidiMap,
} from "../lib/midi-learn";

/** MIDI-learn state and graph parameter routing, independent of the view. */
export function useMidiLearn(
  graph: Graph,
  setParam: (id: string, key: string, value: ParamValue) => void,
) {
  // MIDI-learn (release 23): controller mappings belong to the player,
  // not the patch, so they persist under their own key and are pruned
  // when their node or parameter disappears from the graph.
  const [midiMap, setMidiMap] = useState<MidiMap>(() => loadMidiMap());
  const [learnTarget, setLearnTarget] = useState<MidiLearnTarget | null>(null);

  const updateMidiMap = useCallback((next: MidiMap) => {
    setMidiMap(next);
    saveMidiMap(next);
  }, []);

  // The live map is the stored map pruned to the current graph; the
  // pruned form is written back the next time a mapping changes.
  const liveMidiMap = useMemo(() => {
    const valid = new Set<string>();
    for (const node of graph.nodes) {
      for (const spec of NODE_DEFS[node.type].params) {
        valid.add(midiMapKey({ nodeId: node.id, param: spec.key }));
      }
    }
    return pruneMidiMap(midiMap, valid);
  }, [midiMap, graph.nodes]);

  const handleCc = useCallback(
    (cc: MidiCc) => {
      if (learnTarget) {
        updateMidiMap({ ...liveMidiMap, [midiMapKey(learnTarget)]: cc.cc });
        setLearnTarget(null);
        return;
      }
      for (const target of targetsForCc(liveMidiMap, cc.cc)) {
        const node = graph.nodes.find((n) => n.id === target.nodeId);
        if (!node) continue;
        const spec = NODE_DEFS[node.type].params.find((s) => s.key === target.param);
        if (!spec) continue;
        const value = ccToParamValue(spec, cc.value);
        if (node.params[target.param] !== value) {
          setParam(node.id, target.param, value);
        }
      }
    },
    [learnTarget, liveMidiMap, graph.nodes, setParam, updateMidiMap],
  );

  const onMidiToggle = useCallback((nodeId: string, param: string) => {
    setLearnTarget((prev) =>
      prev?.nodeId === nodeId && prev.param === param ? null : { nodeId, param },
    );
  }, []);

  const onMidiClear = useCallback(
    (nodeId: string, param: string) => {
      const key = midiMapKey({ nodeId, param });
      if (!(key in liveMidiMap)) return;
      const next = { ...liveMidiMap };
      delete next[key];
      updateMidiMap(next);
    },
    [liveMidiMap, updateMidiMap],
  );

  // Escape cancels an armed learn (the help overlay has its own Esc too).
  useEffect(() => {
    if (!learnTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLearnTarget(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [learnTarget]);

  const midiCcsByNode = useMemo(() => {
    const byNode = new Map<string, Record<string, number>>();
    for (const [key, cc] of Object.entries(liveMidiMap)) {
      const target = parseMidiMapKey(key);
      if (!target) continue;
      const rec = byNode.get(target.nodeId) ?? {};
      rec[target.param] = cc;
      byNode.set(target.nodeId, rec);
    }
    return byNode;
  }, [liveMidiMap]);

  return {
    learnTarget,
    setLearnTarget,
    handleCc,
    onMidiToggle,
    onMidiClear,
    midiCcsByNode,
  };
}
