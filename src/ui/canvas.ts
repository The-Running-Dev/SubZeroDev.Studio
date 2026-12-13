// The graph canvas: an SVG of the projection's nodes and edges at the positions `graph-layout` gives.
// Dragging a node moves it and tells the window where it ended; a click without a drag selects it.
// Positions are SVG attributes, never inline styles, which the page's CSP refuses.
import type { GraphProjection } from "../shared/contract.js";
import { NODE_HEIGHT, NODE_WIDTH, type Point } from "./graph-layout.js";

const SVG = "http://www.w3.org/2000/svg";
const MARGIN = 24;
/** Movement under this many pixels is a click, not a drag. */
const DRAG_THRESHOLD = 3;

export interface CanvasEvents {
  select(nodeId: string): void;
  moved(nodeId: string, at: Point): void;
}

export interface Canvas {
  render(projection: GraphProjection | null, positions: ReadonlyMap<string, Point>, selected: string | null): void;
}

export function createCanvas(svg: SVGSVGElement, events: CanvasEvents): Canvas {
  return {
    render(projection, positions, selected) {
      if (projection === null) {
        svg.replaceChildren();
        svg.setAttribute("width", "0");
        svg.setAttribute("height", "0");
        return;
      }
      const points = [...positions.values()];
      const minX = Math.min(0, ...points.map((point) => point.x)) - MARGIN;
      const minY = Math.min(0, ...points.map((point) => point.y)) - MARGIN;
      const maxX = Math.max(0, ...points.map((point) => point.x)) + NODE_WIDTH + MARGIN;
      const maxY = Math.max(0, ...points.map((point) => point.y)) + NODE_HEIGHT + MARGIN;
      // One user unit is one pixel, so pointer movement maps straight onto positions.
      svg.setAttribute("viewBox", `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
      svg.setAttribute("width", String(maxX - minX));
      svg.setAttribute("height", String(maxY - minY));

      const lines = new Map<string, { line: SVGLineElement; end: "from" | "to" }[]>();
      const edgeLayer = document.createElementNS(SVG, "g");
      edgeLayer.setAttribute("class", "edges");
      for (const edge of projection.edges) {
        const from = positions.get(edge.from);
        const to = positions.get(edge.to);
        // An edge to a node that no longer exists is a finding, not a line to nowhere.
        if (from === undefined || to === undefined) continue;
        const line = document.createElementNS(SVG, "line");
        line.dataset.from = edge.from;
        line.dataset.to = edge.to;
        line.dataset.at = edge.at;
        place(line, "from", from);
        place(line, "to", to);
        const title = document.createElementNS(SVG, "title");
        title.textContent = edge.label === "" ? `${edge.from} → ${edge.to}` : `${edge.from} → ${edge.to}: ${edge.label}`;
        line.append(title);
        edgeLayer.append(line);
        for (const [id, end] of [[edge.from, "from"], [edge.to, "to"]] as const) {
          const attached = lines.get(id) ?? [];
          attached.push({ line, end });
          lines.set(id, attached);
        }
      }

      const nodeLayer = document.createElementNS(SVG, "g");
      nodeLayer.setAttribute("class", "nodes");
      for (const node of projection.nodes) {
        const at = positions.get(node.id);
        if (at === undefined) continue;
        const group = document.createElementNS(SVG, "g");
        group.dataset.nodeId = node.id;
        group.dataset.x = String(at.x);
        group.dataset.y = String(at.y);
        if (node.id === selected) group.dataset.selected = "true";
        group.setAttribute("transform", `translate(${at.x} ${at.y})`);
        const box = document.createElementNS(SVG, "rect");
        box.setAttribute("width", String(NODE_WIDTH));
        box.setAttribute("height", String(NODE_HEIGHT));
        box.setAttribute("rx", "4");
        const label = document.createElementNS(SVG, "text");
        label.setAttribute("x", "8");
        label.setAttribute("y", String(NODE_HEIGHT / 2));
        label.setAttribute("dominant-baseline", "middle");
        label.textContent = node.label;
        group.append(box, label);
        drag(group, node.id, at, lines.get(node.id) ?? []);
        nodeLayer.append(group);
      }
      svg.replaceChildren(edgeLayer, nodeLayer);
    },
  };

  function drag(group: SVGGElement, nodeId: string, start: Point, attached: readonly { line: SVGLineElement; end: "from" | "to" }[]): void {
    group.addEventListener("pointerdown", (down) => {
      if (down.button !== 0) return;
      down.preventDefault();
      group.setPointerCapture(down.pointerId);
      let at = start;
      let dragged = false;
      const move = (event: PointerEvent) => {
        const dx = event.clientX - down.clientX;
        const dy = event.clientY - down.clientY;
        if (!dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        dragged = true;
        at = { x: Math.round(start.x + dx), y: Math.round(start.y + dy) };
        group.setAttribute("transform", `translate(${at.x} ${at.y})`);
        for (const { line, end } of attached) place(line, end, at);
      };
      const up = () => {
        group.removeEventListener("pointermove", move);
        group.removeEventListener("pointerup", up);
        group.removeEventListener("pointercancel", up);
        if (dragged) events.moved(nodeId, at);
        else events.select(nodeId);
      };
      group.addEventListener("pointermove", move);
      group.addEventListener("pointerup", up);
      group.addEventListener("pointercancel", up);
    });
  }

  function place(line: SVGLineElement, end: "from" | "to", at: Point): void {
    const x = String(at.x + NODE_WIDTH / 2);
    const y = String(at.y + NODE_HEIGHT / 2);
    line.setAttribute(end === "from" ? "x1" : "x2", x);
    line.setAttribute(end === "from" ? "y1" : "y2", y);
  }
}
