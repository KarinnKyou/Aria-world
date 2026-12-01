
import type { WorldData } from "./types";

export const COLS_PER_UNIT = 1;
export const UNITS_PER_ROW = 2;

export interface Vec {
  readonly x: number;
  readonly y: number;
}

export interface PlaceRect {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const GLYPH: Record<number, string> = {
  0: " ",
  1: "─",
  2: "─",
  3: "─",
  4: "│",
  8: "│",
  12: "│",
  5: "┘",
  6: "└",
  9: "┐",
  10: "┌",
  7: "┴",
  11: "┬",
  13: "┤",
  14: "├",
  15: "┼",
};

export function planDims(world: WorldData): { cols: number; rows: number } {
  return {
    cols: Math.round(world.meta.grid.cols * COLS_PER_UNIT),
    rows: Math.round(world.meta.grid.rows / UNITS_PER_ROW),
  };
}

export function toCells(rect: PlaceRect, _cols: number, _rows: number): { c0: number; c1: number; r0: number; r1: number } {
  const round = (value: number): number => Math.round(value);
  const minWidth = Math.max(2, rect.label.length + 3);
  const c0 = Math.max(0, round(rect.x * COLS_PER_UNIT));
  const c1 = Math.max(c0 + minWidth, round((rect.x + rect.w) * COLS_PER_UNIT));
  const r0 = Math.max(0, round(rect.y / UNITS_PER_ROW));
  const r1 = Math.max(r0 + 2, round((rect.y + rect.h) / UNITS_PER_ROW));
  return { c0, c1, r0, r1 };
}

export interface LabelPlacement {
  readonly row: number;
  readonly col: number;
  readonly label: string;
}

export function labelPlacement(place: PlaceRect, dims: { cols: number; rows: number }): LabelPlacement | null {
  const cells = toCells(place, dims.cols, dims.rows);
  const r0 = cells.r0 + 1;
  const r1 = cells.r1 + 1;
  if (r1 - r0 < 2) return null;
  const row = Math.min(r1 - 1, r0 + 1);
  const room = cells.c1 - cells.c0 - 1 - 2;
  const label = place.label.slice(0, Math.max(0, room));
  return { row, col: cells.c0 + 2, label };
}

export function placeOf(her: Vec, places: readonly PlaceRect[]): PlaceRect | null {
  return (
    places.find(
      (place) => her.x >= place.x && her.x <= place.x + place.w && her.y >= place.y && her.y <= place.y + place.h,
    ) ?? null
  );
}

export function nearestPlace(her: Vec, places: readonly PlaceRect[]): PlaceRect {
  if (places.length === 0) throw new Error("no places to draw");
  const distance = (place: PlaceRect): number => {
    const dx = Math.max(place.x - her.x, 0, her.x - (place.x + place.w));
    const dy = Math.max(place.y - her.y, 0, her.y - (place.y + place.h));
    return Math.hypot(dx, dy);
  };
  return [...places].sort(
    (left, right) =>
      distance(left) - distance(right) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
  )[0]!;
}

export function hostPlaceOf(her: Vec, places: readonly PlaceRect[]): PlaceRect {
  return placeOf(her, places) ?? nearestPlace(her, places);
}

export interface PlaceAnchor {
  readonly col: number;
  readonly row: number;
  readonly bottomRow: number;
}

export function placeAnchor(world: WorldData, placeId: string): PlaceAnchor | null {
  const places = planPlaces(world);
  const place = places.find((entry) => entry.id === placeId);
  if (!place) return null;
  const dims = planDims(world);
  const cells = toCells(place, dims.cols, dims.rows);
  const placement = labelPlacement(place, dims);
  const rendered = renderPlanMapped(world, places, { x: 0, y: 0 });
  return {
    col: cells.c1 + 1 - rendered.trimLeft,
    row: (placement?.row ?? cells.r0 + 1) - rendered.trimTop,
    bottomRow: cells.r1 + 1 - rendered.trimTop,
  };
}

export interface PlanRender {
  readonly text: string;
  readonly trimTop: number;
  readonly trimLeft: number;
  readonly rows: number;
  readonly cols: number;
}

export function buildingOf(id: string, world: WorldData): string {
  return world.rooms.some((room) => room.id === id) ? "hut" : id;
}

export function sharesBoundary(
  a: { c0: number; c1: number; r0: number; r1: number },
  b: { c0: number; c1: number; r0: number; r1: number },
): boolean {
  const columnsOverlap = Math.min(a.c1, b.c1) > Math.max(a.c0, b.c0);
  const rowsOverlap = Math.min(a.r1, b.r1) > Math.max(a.r0, b.r0);
  const rowsTouch = a.r1 === b.r0 || b.r1 === a.r0;
  const colsTouch = a.c1 === b.c0 || b.c1 === a.c0;
  return (columnsOverlap && rowsTouch) || (rowsOverlap && colsTouch);
}

export function assertPlacesSeparated(world: WorldData, places: readonly PlaceRect[]): string[] {
  const dims = planDims(world);
  const problems: string[] = [];
  for (let i = 0; i < places.length; i += 1) {
    for (let j = i + 1; j < places.length; j += 1) {
      const left = places[i]!;
      const right = places[j]!;
      if (buildingOf(left.id, world) === buildingOf(right.id, world)) continue;
      const a = toCells(left, dims.cols, dims.rows);
      const b = toCells(right, dims.cols, dims.rows);
      if (sharesBoundary(a, b)) problems.push(`${left.id} and ${right.id} share a boundary`);
    }
  }
  return problems;
}

export function renderPlan(world: WorldData, places: readonly PlaceRect[], her: Vec): string {
  return renderPlanMapped(world, places, her).text;
}

export function renderPlanMapped(world: WorldData, places: readonly PlaceRect[], her: Vec | null): PlanRender {
  const separation = assertPlacesSeparated(world, places);
  if (separation.length > 0) {
    throw new Error(`places share a boundary: ${separation.join("; ")}`);
  }
  const dims = planDims(world);
  let maxRow = 0;
  let maxCol = 0;
  for (const place of places) {
    const cells = toCells(place, dims.cols, dims.rows);
    maxRow = Math.max(maxRow, cells.r1);
    maxCol = Math.max(maxCol, cells.c1);
  }
  const width = maxCol + 1 + 2;
  const height = maxRow + 1 + 2;
  if (height > 21 || width > 81) {
    // 20x80 is a real budget: the map must fit one screen; ascii.test.ts asserts the caps.
    throw new Error(`plan would be ${height} rows x ${width} cols, over the 20x80 budget`);
  }
  const masks: number[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => 0));

  const OR = (row: number, col: number, bits: number): void => {
    if (row < 0 || row >= height || col < 0 || col >= width) {
      throw new Error(`plan write out of bounds at row ${row} col ${col} (canvas ${height}x${width})`);
    }
    masks[row]![col] = masks[row]![col]! | bits;
  };

  for (const place of places) {
    const cells = toCells(place, dims.cols, dims.rows);
    const c0 = cells.c0 + 1;
    const c1 = cells.c1 + 1;
    const r0 = cells.r0 + 1;
    const r1 = cells.r1 + 1;
    for (let c = c0; c <= c1; c += 1) {
      if (c < c1) {
        OR(r0, c, 2);
        OR(r1, c, 2);
      }
      if (c > c0) {
        OR(r0, c, 1);
        OR(r1, c, 1);
      }
    }
    for (let r = r0; r <= r1; r += 1) {
      if (r < r1) {
        OR(r, c0, 8);
        OR(r, c1, 8);
      }
      if (r > r0) {
        OR(r, c0, 4);
        OR(r, c1, 4);
      }
    }
  }

  const grid = masks.map((row) => row.map((mask) => GLYPH[mask] ?? " "));

  for (const place of places) {
    const placement = labelPlacement(place, dims);
    if (!placement) continue;
    for (let i = 0; i < placement.label.length; i += 1) {
      const col = placement.col + i;
      if (grid[placement.row]?.[col] === " ") grid[placement.row]![col] = placement.label[i]!;
    }
  }

  const host = her ? hostPlaceOf(her, places) : null;
  const hostPlacement = host ? labelPlacement(host, dims) : null;
  if (hostPlacement) {
    const atCol = hostPlacement.col + hostPlacement.label.length + 1;
    if (atCol >= 0 && atCol < width && hostPlacement.row < height) {
      grid[hostPlacement.row]![atCol] = "@";
    }
  }

  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;
  const rowBlank = (r: number): boolean => (grid[r] ?? []).every((char) => char === " ");
  const colBlank = (c: number): boolean => grid.every((row) => (row[c] ?? " ") === " ");
  while (top < bottom && rowBlank(top)) top += 1;
  while (bottom > top && rowBlank(bottom)) bottom -= 1;
  while (left < right && colBlank(left)) left += 1;
  while (right > left && colBlank(right)) right -= 1;

  const lines: string[] = [];
  for (let r = top; r <= bottom; r += 1) {
    const row = grid[r]!.slice(left, right + 1).join("");
    lines.push(row.replace(/\s+$/, ""));
  }
  return { text: lines.join("\n"), trimTop: top, trimLeft: left, rows: height, cols: width };
}

export function planPlaces(world: WorldData): PlaceRect[] {
  const places: PlaceRect[] = world.rooms.map((room) => ({
    id: room.id,
    label: room.label,
    x: room.rect.x,
    y: room.rect.y,
    w: room.rect.w,
    h: room.rect.h,
  }));
  for (const id of ["pond", "garden", "mailbox"]) {
    const object = world.objects.find((entry) => entry.id === id);
    if (!object) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const prim of object.prims) {
      if (prim.t === "rect") {
        minX = Math.min(minX, prim.x);
        minY = Math.min(minY, prim.y);
        maxX = Math.max(maxX, prim.x + prim.w);
        maxY = Math.max(maxY, prim.y + prim.h);
      } else if (prim.t === "poly") {
        for (const [x, y] of prim.pts) {
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      } else if (prim.t === "line") {
        minX = Math.min(minX, prim.a[0], prim.b[0]);
        minY = Math.min(minY, prim.a[1], prim.b[1]);
        maxX = Math.max(maxX, prim.a[0], prim.b[0]);
        maxY = Math.max(maxY, prim.a[1], prim.b[1]);
      }
    }
    if (!Number.isFinite(minX)) continue;
    places.push({ id, label: object.label, x: minX, y: minY, w: maxX - minX, h: maxY - minY });
  }
  return places;
}

export function planSize(plan: string): { cols: number; rows: number } {
  const lines = plan.split("\n");
  let cols = 0;
  for (const line of lines) cols = Math.max(cols, line.length);
  return { cols, rows: lines.length };
}
