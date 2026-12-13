// The map canvas: an SVG of one map view's grid, its zones, spawns, exits, explicit edges and the
// scenario's placements. A click on a cell tells the window which cell; the window decides what the
// current tool does with it. Positions are SVG attributes, never inline styles, which the page's CSP refuses.
import type { Cell, MapProjection } from "../shared/contract.js";
import { sameCell } from "./map-view.js";

const SVG = "http://www.w3.org/2000/svg";
const CELL = 40;
const MARGIN = 8;

export interface MapCanvasEvents {
  cell(cell: Cell): void;
}

export interface MapCanvas {
  /** Draws `view`, with `selected` and `from` (the first cell of an edge being drawn) marked. Null clears it. */
  render(view: MapProjection | null, selected: Cell | null, from: Cell | null): void;
}

export function createMapCanvas(svg: SVGSVGElement, events: MapCanvasEvents): MapCanvas {
  return {
    render(view, selected, from) {
      svg.replaceChildren();
      // A scenario whose map is missing is listed with no grid.
      if (view === null || view.width === 0 || view.height === 0) {
        svg.setAttribute("width", "0");
        svg.setAttribute("height", "0");
        return;
      }
      const width = view.width * CELL + 2 * MARGIN;
      const height = view.height * CELL + 2 * MARGIN;
      svg.setAttribute("viewBox", `${-MARGIN} ${-MARGIN} ${width} ${height}`);
      svg.setAttribute("width", String(width));
      svg.setAttribute("height", String(height));

      const cells = group("cells");
      view.terrain.forEach((row, y) =>
        row.forEach((terrainId, x) => {
          const rect = box(x, y, 1, 1);
          rect.dataset.x = String(x);
          rect.dataset.y = String(y);
          rect.dataset.terrain = terrainId;
          if (terrainId !== view.defaultTerrainId) rect.dataset.override = "true";
          if (selected !== null && sameCell(selected, { x, y })) rect.dataset.selected = "true";
          if (from !== null && sameCell(from, { x, y })) rect.dataset.from = "true";
          rect.append(title(`(${x}, ${y}) ${terrainId}`));
          rect.addEventListener("click", () => events.cell({ x, y }));
          cells.append(rect);
        }),
      );

      const zones = group("zones");
      for (const zone of view.zones) {
        for (const cell of zone.cells) {
          const rect = box(cell.x, cell.y, 1, 1, 3);
          rect.dataset.zoneId = zone.id;
          rect.dataset.at = zone.at;
          rect.append(title(`Zone ${zone.id}${zone.name === "" ? "" : `: ${zone.name}`}`));
          zones.append(rect);
        }
      }

      const markers = group("markers");
      for (const [list, mark] of [["spawnPoints", "S"], ["exits", "E"]] as const) {
        view[list].forEach((cell, index) => {
          const text = label(cell.x * CELL + 4, cell.y * CELL + 14, mark);
          text.dataset.marker = list === "spawnPoints" ? "spawn" : "exit";
          text.dataset.x = String(cell.x);
          text.dataset.y = String(cell.y);
          text.dataset.at = `${view.at}/${list}/${index}`;
          markers.append(text);
        });
      }

      const placements = group("placements");
      for (const placement of view.placements) {
        // A placement whose definition is missing is drawn one cell wide and marked unknown.
        const { width: w, height: h } = placement.footprint ?? { width: 1, height: 1 };
        const item = document.createElementNS(SVG, "g");
        item.dataset.layer = placement.layer;
        item.dataset.definitionId = placement.definitionId;
        item.dataset.at = placement.at;
        item.dataset.x = String(placement.cell.x);
        item.dataset.y = String(placement.cell.y);
        item.dataset.rotation = String(placement.rotation);
        if (placement.open !== null) item.dataset.open = String(placement.open);
        if (placement.footprint === null) item.dataset.unknown = "true";
        const rect = box(placement.cell.x, placement.cell.y, w, h, 8);
        const name = label(placement.cell.x * CELL + 10, placement.cell.y * CELL + CELL - 10, placement.footprint === null ? "?" : placement.definitionId.slice(0, 4));
        item.append(rect, name, title(`${placement.layer} ${placement.definitionId}${placement.footprint === null ? " (unknown definition)" : ""}, rotation ${placement.rotation}${placement.open === null ? "" : placement.open ? ", open" : ", closed"}`));
        placements.append(item);
      }

      const edges = group("edges");
      for (const edge of view.edges) {
        const line = document.createElementNS(SVG, "line");
        line.setAttribute("x1", String(edge.from.x * CELL + CELL / 2));
        line.setAttribute("y1", String(edge.from.y * CELL + CELL / 2));
        // Directed: the line stops short of the target's centre, where a dot marks the end it points to.
        line.setAttribute("x2", String(edge.to.x * CELL + CELL / 2 + (edge.from.x - edge.to.x) * 6));
        line.setAttribute("y2", String(edge.to.y * CELL + CELL / 2 + (edge.from.y - edge.to.y) * 6));
        line.dataset.at = edge.at;
        line.dataset.allowed = String(edge.allowed);
        line.append(title(`(${edge.from.x}, ${edge.from.y}) → (${edge.to.x}, ${edge.to.y}), cost ${edge.edgeCost}${edge.allowed ? "" : ", not allowed"}`));
        const head = document.createElementNS(SVG, "circle");
        head.setAttribute("cx", line.getAttribute("x2") ?? "0");
        head.setAttribute("cy", line.getAttribute("y2") ?? "0");
        head.setAttribute("r", "3");
        head.dataset.allowed = String(edge.allowed);
        edges.append(line, head);
      }
      svg.append(cells, zones, markers, placements, edges);
    },
  };

  function group(name: string): SVGGElement {
    const g = document.createElementNS(SVG, "g");
    g.setAttribute("class", name);
    return g;
  }
}

function box(x: number, y: number, width: number, height: number, inset = 0): SVGRectElement {
  const rect = document.createElementNS(SVG, "rect");
  rect.setAttribute("x", String(x * CELL + inset));
  rect.setAttribute("y", String(y * CELL + inset));
  rect.setAttribute("width", String(width * CELL - 2 * inset));
  rect.setAttribute("height", String(height * CELL - 2 * inset));
  return rect;
}

function label(x: number, y: number, text: string): SVGTextElement {
  const element = document.createElementNS(SVG, "text");
  element.setAttribute("x", String(x));
  element.setAttribute("y", String(y));
  element.textContent = text;
  return element;
}

function title(text: string): SVGTitleElement {
  const element = document.createElementNS(SVG, "title");
  element.textContent = text;
  return element;
}
