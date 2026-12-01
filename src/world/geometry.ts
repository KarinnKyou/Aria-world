
export const SHEET = { w: 1600, h: 1000 } as const;

export const PLATE = { x: 40, y: 40, w: 1520, h: 920 } as const;

export const CELL = 27;

const TOP_GUTTER = 42;

export interface Projection {
  readonly x: number;
  readonly y: number;
  readonly cell: number;
  readonly w: number;
  readonly h: number;
}

export function project(cols: number, rows: number): Projection {
  const w = cols * CELL;
  const h = rows * CELL;
  return {
    x: PLATE.x + (PLATE.w - w) / 2,
    y: PLATE.y + TOP_GUTTER,
    cell: CELL,
    w,
    h,
  };
}
