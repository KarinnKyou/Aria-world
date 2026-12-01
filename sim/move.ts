
import type { Prim, WorldData, WorldObject } from "../src/world/types";
import type { Vec } from "./state";


export const CELL_U = 0.25;
export const WALK_SPEED_U_PER_S = 2.4;
const WALL_CLEAR = 0.14;

export interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export function bboxOfPrims(prims: readonly Prim[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const p of prims) {
    if (p.t === "rect") {
      add(p.x, p.y);
      add(p.x + p.w, p.y + p.h);
    } else if (p.t === "line") {
      add(p.a[0], p.a[1]);
      add(p.b[0], p.b[1]);
    } else if (p.t === "poly") {
      for (const [x, y] of p.pts) add(x, y);
    } else if (p.t === "circ") {
      add(p.cx - p.r, p.cy - p.r);
      add(p.cx + p.r, p.cy + p.r);
    } else {
      for (let i = 0; i <= 16; i += 1) {
        const a = ((p.a0 + ((p.a1 - p.a0) * i) / 16) * Math.PI) / 180;
        add(p.cx + Math.cos(a) * p.r, p.cy + Math.sin(a) * p.r);
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

export function inOpening(world: WorldData, x: number, y: number, margin = 0.05): boolean {
  for (const opening of world.openings) {
    const along = opening.axis === "x" ? y : x;
    const across = opening.axis === "x" ? x : y;
    if (Math.abs(across - opening.at) > 0.2 + margin) continue;
    if (along >= opening.from - margin && along <= opening.to + margin) return true;
  }
  return false;
}

export function pointInPolygon(x: number, y: number, pts: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i]!;
    const [xj, yj] = pts[j]!;
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distanceToBox(x: number, y: number, box: Box): number {
  const dx = Math.max(box.minX - x, 0, x - box.maxX);
  const dy = Math.max(box.minY - y, 0, y - box.maxY);
  return Math.hypot(dx, dy);
}

export function pathLength(path: readonly Vec[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
  }
  return total;
}

export function travelSeconds(lengthU: number): number {
  return lengthU / WALK_SPEED_U_PER_S;
}

interface WallSegment {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

export class NavGrid {
  readonly cols: number;
  readonly rows: number;
  private readonly blocked: Uint8Array;
  private readonly boxes = new Map<string, Box>();
  private readonly approach = new Map<string, Vec>();

  constructor(private readonly world: WorldData) {
    this.cols = Math.round(world.meta.grid.cols / CELL_U);
    this.rows = Math.round(world.meta.grid.rows / CELL_U);
    this.blocked = new Uint8Array(this.cols * this.rows);

    const walls: WallSegment[] = [];
    for (const prim of world.hut.walls) {
      if (prim.t === "line") {
        walls.push({ ax: prim.a[0], ay: prim.a[1], bx: prim.b[0], by: prim.b[1] });
      }
    }

    const parcel = this.parcelPolygon();
    const pond = this.objectPolygon("pond");
    const garden = this.objectById("garden");

    for (let cy = 0; cy < this.rows; cy += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        const x = (cx + 0.5) * CELL_U;
        const y = (cy + 0.5) * CELL_U;
        let blocked = false;
        if (parcel && !pointInPolygon(x, y, parcel)) blocked = true;
        if (!blocked && pond && pointInPolygon(x, y, pond)) blocked = true;
        if (!blocked && garden) {
          const box = this.boxOf("garden");
          if (box && x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY) blocked = true;
        }
        if (!blocked) {
          for (const wall of walls) {
            if (distanceToSegment(x, y, wall.ax, wall.ay, wall.bx, wall.by) <= WALL_CLEAR) {
              if (inOpening(this.world, x, y)) continue;
              blocked = true;
              break;
            }
          }
        }
        if (!blocked) {
          for (const object of world.objects) {
            if (object.role !== "fixture" && object.role !== "interface") continue;
            const box = this.boxOf(object.id);
            if (box && x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY) {
              blocked = true;
              break;
            }
          }
        }
        if (blocked) this.blocked[cy * this.cols + cx] = 1;
      }
    }

    for (const object of world.objects) {
      this.approach.set(object.id, this.computeApproach(object.id));
    }
  }

  private objectById(id: string): WorldObject | null {
    return this.world.objects.find((o) => o.id === id) ?? null;
  }

  private boxOf(id: string): Box | null {
    if (this.boxes.has(id)) return this.boxes.get(id)!;
    const object = this.objectById(id);
    if (!object) return null;
    const box = bboxOfPrims(object.prims);
    this.boxes.set(id, box);
    return box;
  }

  private objectPolygon(id: string): ReadonlyArray<readonly [number, number]> | null {
    const object = this.objectById(id);
    const poly = object?.prims.find((p) => p.t === "poly" && p.close);
    return poly && poly.t === "poly" ? poly.pts : null;
  }

  private parcelPolygon(): ReadonlyArray<readonly [number, number]> | null {
    const prim = this.world.terrain.boundary[0];
    return prim && prim.t === "poly" ? prim.pts : null;
  }

  private computeApproach(id: string): Vec {
    const box = this.boxOf(id);
    if (!box) return this.snap({ x: 1, y: 1 });
    let best: Vec | null = null;
    let bestDistance = Infinity;
    for (let cy = 0; cy < this.rows; cy += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        if (this.blocked[cy * this.cols + cx]) continue;
        const x = (cx + 0.5) * CELL_U;
        const y = (cy + 0.5) * CELL_U;
        const d = distanceToBox(x, y, box);
        if (d < bestDistance - 1e-9) {
          bestDistance = d;
          best = { x, y };
        }
      }
    }
    return best ?? this.snap({ x: box.minX, y: box.minY });
  }

  isWalkable(p: Vec): boolean {
    const cx = Math.floor(p.x / CELL_U);
    const cy = Math.floor(p.y / CELL_U);
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return false;
    return this.blocked[cy * this.cols + cx] === 0;
  }

  snap(p: Vec): Vec {
    if (this.isWalkable(p)) return this.cellCenter(p);
    let best: Vec | null = null;
    let bestDistance = Infinity;
    for (let cy = 0; cy < this.rows; cy += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        if (this.blocked[cy * this.cols + cx]) continue;
        const x = (cx + 0.5) * CELL_U;
        const y = (cy + 0.5) * CELL_U;
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < bestDistance) {
          bestDistance = d;
          best = { x, y };
        }
      }
    }
    if (!best) throw new Error("no walkable cell in the world");
    return best;
  }

  private cellCenter(p: Vec): Vec {
    return {
      x: (Math.floor(p.x / CELL_U) + 0.5) * CELL_U,
      y: (Math.floor(p.y / CELL_U) + 0.5) * CELL_U,
    };
  }

  approachPoint(id: string): Vec {
    const point = this.approach.get(id);
    if (!point) throw new Error(`no approach point for object ${id}`);
    return point;
  }

  objectBox(id: string): Box {
    const box = this.boxOf(id);
    if (!box) throw new Error(`unknown object ${id}`);
    return box;
  }

  distanceToObject(id: string, p: Vec): number {
    return distanceToBox(p.x, p.y, this.objectBox(id));
  }

  findPath(from: Vec, to: Vec): Vec[] | null {
    const start = this.snap(from);
    const goal = this.snap(to);
    const sc = this.index(start);
    const gc = this.index(goal);
    const size = this.cols * this.rows;
    const gScore = new Float64Array(size).fill(Infinity);
    const cameFrom = new Int32Array(size).fill(-1);
    const closed = new Uint8Array(size);
    gScore[sc] = 0;
    const open = new MinHeap();
    open.push(sc, 0);
    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, Math.SQRT2],
      [1, -1, Math.SQRT2],
      [-1, 1, Math.SQRT2],
      [-1, -1, Math.SQRT2],
    ] as const;

    while (open.size > 0) {
      const current = open.pop();
      if (current === gc) break;
      if (closed[current]) continue;
      closed[current] = 1;
      const cx = current % this.cols;
      const cy = Math.floor(current / this.cols);
      for (const [dx, dy, cost] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= this.cols || ny >= this.rows) continue;
        const nIndex = ny * this.cols + nx;
        if (this.blocked[nIndex] || closed[nIndex]) continue;
        if (dx !== 0 && dy !== 0) {
          if (this.blocked[cy * this.cols + nx] || this.blocked[ny * this.cols + cx]) continue;
        }
        const tentative = gScore[current]! + cost * CELL_U;
        if (tentative < gScore[nIndex]!) {
          gScore[nIndex] = tentative;
          cameFrom[nIndex] = current;
          const h = Math.hypot(nx - gc % this.cols, ny - Math.floor(gc / this.cols)) * CELL_U;
          open.push(nIndex, tentative + h);
        }
      }
    }

    if (cameFrom[gc] === -1 && gc !== sc) return null;
    const cells: number[] = [];
    let cursor = gc;
    while (cursor !== -1) {
      cells.push(cursor);
      if (cursor === sc) break;
      cursor = cameFrom[cursor]!;
    }
    cells.reverse();
    return this.simplify(cells.map((index) => this.cellFromIndex(index)));
  }

  private index(p: Vec): number {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(p.x / CELL_U)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(p.y / CELL_U)));
    return cy * this.cols + cx;
  }

  private cellFromIndex(index: number): Vec {
    return {
      x: ((index % this.cols) + 0.5) * CELL_U,
      y: (Math.floor(index / this.cols) + 0.5) * CELL_U,
    };
  }

  private simplify(path: Vec[]): Vec[] {
    if (path.length <= 2) return path;
    const out: Vec[] = [path[0]!];
    for (let i = 1; i < path.length - 1; i += 1) {
      const a = out[out.length - 1]!;
      const b = path[i]!;
      const c = path[i + 1]!;
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(cross) > 1e-9) out.push(b);
    }
    out.push(path[path.length - 1]!);
    return out;
  }
}

class MinHeap {
  private readonly items: Array<{ index: number; priority: number }> = [];

  get size(): number {
    return this.items.length;
  }

  push(index: number, priority: number): void {
    this.items.push({ index, priority });
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent]!.priority <= this.items[i]!.priority) break;
      [this.items[parent], this.items[i]] = [this.items[i]!, this.items[parent]!];
      i = parent;
    }
  }

  pop(): number {
    const top = this.items[0]!;
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.items.length && this.items[left]!.priority < this.items[smallest]!.priority) smallest = left;
        if (right < this.items.length && this.items[right]!.priority < this.items[smallest]!.priority) smallest = right;
        if (smallest === i) break;
        [this.items[smallest], this.items[i]] = [this.items[i]!, this.items[smallest]!];
        i = smallest;
      }
    }
    return top.index;
  }
}

export interface ReachPoint {
  readonly name: string;
  readonly at: Vec;
}

export function connectivityReport(nav: NavGrid, world: WorldData): string[] {
  const points: ReachPoint[] = world.rooms.map((room) => ({
    name: room.id,
    at: nav.snap({ x: room.rect.x + room.rect.w / 2, y: room.rect.y + room.rect.h / 2 }),
  }));
  points.push({ name: "outside", at: nav.snap({ x: 20, y: 20 }) });
  const broken: string[] = [];
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const path = nav.findPath(points[i]!.at, points[j]!.at);
      if (!path) broken.push(`${points[i]!.name} <-> ${points[j]!.name}`);
    }
  }
  return broken;
}
