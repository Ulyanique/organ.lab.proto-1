import { memo } from "react";
import { cablePath } from "../core/graph/geometry";
import type { PortType } from "../core/graph/types";

export interface Cable {
  id: string;
  d: string;
  type: PortType;
}

export interface PendingWire {
  type: PortType;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export const CABLE_STYLES: Record<
  PortType,
  { stroke: string; w: number; dash?: string }
> = {
  audio: { stroke: "#f2f2f2", w: 1.4 },
  note: { stroke: "#9c9c9c", w: 1 },
  scale: { stroke: "#6a6a6a", w: 1, dash: "2 4" },
};

interface Props {
  cables: Cable[];
  wire: PendingWire | null;
  onRemoveEdge: (id: string) => void;
}

/**
 * SVG layer with established cables (clickable to delete) and the pending
 * wire being dragged. Memoised: panning/zooming never re-creates paths.
 */
export const CableLayer = memo(function CableLayer({
  cables,
  wire,
  onRemoveEdge,
}: Props) {
  return (
    <svg
      className="pointer-events-none absolute left-0 top-0 overflow-visible"
      width={1}
      height={1}
    >
      {cables.map((cable) => {
        const style = CABLE_STYLES[cable.type];
        return (
          <g key={cable.id}>
            <path
              className="cable-hit"
              data-edge-id={cable.id}
              d={cable.d}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onRemoveEdge(cable.id)}
            />
            <path
              className="cable-vis"
              d={cable.d}
              fill="none"
              stroke={style.stroke}
              strokeWidth={style.w}
              strokeDasharray={style.dash}
              style={{ pointerEvents: "none" }}
            />
          </g>
        );
      })}
      {wire && (
        <path
          d={cablePath(wire.x1, wire.y1, wire.x2, wire.y2)}
          fill="none"
          stroke="#fff"
          strokeWidth={1}
          strokeDasharray="4 3"
        />
      )}
    </svg>
  );
});
