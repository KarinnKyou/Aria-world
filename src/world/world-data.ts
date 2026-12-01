
import type { Prim, WorldData } from "./types";

const rect = (x: number, y: number, w: number, h: number, r = 0): Prim => ({
  t: "rect",
  x,
  y,
  w,
  h,
  ...(r > 0 ? { r } : {}),
});

const line = (x1: number, y1: number, x2: number, y2: number): Prim => ({
  t: "line",
  a: [x1, y1],
  b: [x2, y2],
});

const hrect = (x: number, y: number, w: number, h: number, r = 0): Prim => ({
  t: "rect",
  x,
  y,
  w,
  h,
  ...(r > 0 ? { r } : {}),
  hollow: true,
});

const PARCEL: ReadonlyArray<readonly [number, number]> = [
  [1.4, 5.0],
  [46.4, 5.0],
  [46.4, 29.4],
  [5.4, 29.4],
  [1.4, 25.4],
];

export const WORLD: WorldData = {
  meta: {
    site: "HOMESTEAD-N01",
    sheet: "SHEET 01 / SCENE 01",
    rev: "REV 001",
    grid: { cols: 48, rows: 30 },
    pop: 1,
    scale: { from: 0, to: 48, major: 8, note: "1 U = 0.5 M · 48 U = 24 M" },
  },

  hut: {
    id: "hut",
    label: "HUT",
    labelAt: [3.0, 23.6],
    walls: [
      line(2.6, 6.0, 26.6, 6.0),
      line(2.6, 6.0, 2.6, 24.0),
      line(26.6, 6.0, 26.6, 24.0),
      line(2.6, 24.0, 10.9, 24.0),
      line(12.9, 24.0, 26.6, 24.0),
      line(14.6, 6.0, 14.6, 11.0),
      line(14.6, 13.0, 14.6, 21.0),
      line(14.6, 23.0, 14.6, 24.0),
      line(2.6, 15.0, 11.2, 15.0),
      line(13.2, 15.0, 26.6, 15.0),
    ],
  },


  openings: [
    { id: "bedroom-living", axis: "y", at: 15.0, from: 11.2, to: 13.2, jamb: 0.3 },
    { id: "bedroom-bath", axis: "x", at: 14.6, from: 11.0, to: 13.0, jamb: 0.3 },
    { id: "living-kitchen", axis: "x", at: 14.6, from: 21.0, to: 23.0, jamb: 0.3 },
  ],

  rooms: [
    { id: "bedroom", label: "BEDROOM", rect: { x: 2.6, y: 6.0, w: 12, h: 9 }, labelAt: [3.0, 6.95] },
    { id: "bath", label: "BATH", rect: { x: 14.6, y: 6.0, w: 12, h: 9 }, labelAt: [15.0, 6.95] },
    { id: "living", label: "LIVING", rect: { x: 2.6, y: 15.0, w: 12, h: 9 }, labelAt: [3.0, 15.95] },
    { id: "kitchen", label: "KITCHEN", rect: { x: 14.6, y: 15.0, w: 12, h: 9 }, labelAt: [15.0, 15.95] },
  ],

  terrain: {
    area: [{ t: "poly", close: true, pts: PARCEL }],
    boundary: [{ t: "poly", close: true, dash: true, pts: PARCEL }],
  },

  objects: [
    {
      id: "bed",
      label: "BED",
      role: "fixture",
      verbs: ["SLEEP"],
      at: [3.0, 12.22],
      prims: [
        rect(2.9, 7.6, 2.0, 4.0, 0.07),
        hrect(3.1, 7.85, 1.6, 0.75, 0.05),
        line(2.9, 9.9, 4.9, 9.9),
      ],
    },
    {
      id: "desk",
      label: "DESK",
      role: "fixture",
      verbs: ["WRITE LETTER"],
      prims: [
        rect(13.25, 9.3, 1.2, 0.6, 0.04),
        hrect(13.4, 9.42, 0.5, 0.36, 0.02),
        line(13.95, 9.42, 14.3, 9.42),
      ],
    },


    {
      id: "bathtub",
      label: "BATHTUB",
      role: "fixture",
      verbs: ["BATHE"],
      prims: [
        rect(17.4, 7.8, 5.4, 2.3, 0.07),
        hrect(17.75, 8.15, 4.7, 1.6, 0.06),
        hrect(18.05, 8.65, 0.35, 0.35),
      ],
    },

    {
      id: "stove",
      label: "STOVE",
      role: "fixture",
      verbs: ["COOK"],
      at: [15.6, 18.22],
      align: "middle",
      prims: [
        rect(15.0, 16.4, 1.2, 1.2, 0.04),
        { t: "circ", cx: 15.38, cy: 16.78, r: 0.12, hollow: true },
        { t: "circ", cx: 15.82, cy: 16.78, r: 0.12, hollow: true },
        { t: "circ", cx: 15.38, cy: 17.22, r: 0.12, hollow: true },
        { t: "circ", cx: 15.82, cy: 17.22, r: 0.12, hollow: true },
      ],
    },
    {
      id: "sink",
      label: "SINK",
      role: "fixture",
      verbs: ["WASH UP"],
      at: [17.8, 18.22],
      align: "middle",
      prims: [
        rect(17.2, 16.4, 1.2, 1.0, 0.04),
        hrect(17.32, 16.52, 0.96, 0.76, 0.1),
        { t: "circ", cx: 17.8, cy: 16.47, r: 0.05 },
      ],
    },

    {
      id: "tv",
      label: "[TV]",
      role: "interface",
      verbs: ["WATCH"],
      at: [6.0, 22.9],
      prims: [rect(6.0, 23.05, 3.8, 0.75, 0.04), line(6.15, 23.2, 9.65, 23.2)],
    },
    {
      id: "low-table",
      label: "LOW TABLE",
      role: "fixture",
      verbs: ["EAT"],
      prims: [rect(6.2, 19.0, 3.4, 1.1, 0.07), hrect(6.45, 19.22, 2.9, 0.66, 0.05)],
    },
    {
      id: "sofa",
      label: "SOFA",
      role: "fixture",
      verbs: ["SIT", "READ MAIL"],
      prims: [
        rect(5.3, 15.2, 5.2, 1.9, 0.07),
        line(5.3, 15.65, 10.5, 15.65),        line(7.0, 15.65, 7.0, 17.1),
        line(8.8, 15.65, 8.8, 17.1),
      ],
    },

    {
      id: "door",
      label: "DOOR · PASS",
      role: "structure",
      at: [10.28, 24.9],
      verbs: ["PASS"],
      prims: [
        { t: "arc", cx: 12.9, cy: 24.0, r: 2.0, a0: 180, a1: 270 },
        line(12.9, 24.0, 12.9, 22.0),
      ],
    },

    {
      id: "pond",
      label: "POND",
      role: "water",
      verbs: ["FISH"],
      prims: [
        {
          t: "poly",
          close: true,
          pts: [
            [36.0, 25.0],
            [35.8, 23.2],
            [36.6, 21.5],
            [38.2, 20.2],
            [40.2, 19.7],
            [42.4, 19.9],
            [44.2, 21.0],
            [45.2, 22.6],
            [45.6, 24.2],
            [44.8, 25.6],
            [43.0, 26.2],
            [40.8, 26.1],
            [38.6, 25.8],
          ],
        },
        { t: "poly", pts: [[37.6, 24.4], [38.8, 23.9], [40.2, 24.0]] },
        { t: "poly", pts: [[41.6, 21.6], [42.8, 22.1], [43.4, 23.1]] },
        { t: "poly", pts: [[39.2, 25.4], [40.4, 25.6], [41.6, 25.3]] },
      ],
    },
    {
      id: "garden",
      label: "GARDEN",
      role: "ground",
      verbs: ["TEND"],
      prims: [
        rect(31.5, 6.2, 13.1, 5.2, 0.05),
        rect(31.9, 6.6, 12.3, 4.4, 0.04),
        { t: "line", a: [32.2, 7.4], b: [44.5, 7.4], dash: true },
        { t: "line", a: [32.2, 8.4], b: [44.5, 8.4], dash: true },
        { t: "line", a: [32.2, 9.4], b: [44.5, 9.4], dash: true },
        { t: "line", a: [32.2, 10.4], b: [44.5, 10.4], dash: true },
      ],
    },
    {
      id: "mailbox",
      label: "[MAILBOX]",
      role: "interface",
      verbs: ["CHECK MAIL"],
      prims: [
        line(9.45, 29.0, 9.45, 28.6),
        rect(9.0, 28.3, 0.9, 0.5, 0.04),
        line(9.15, 28.5, 9.75, 28.5),
      ],
    },
  ],

  aria: {
    id: "aria",
    status: "ARIA",
    at: [28.0, 22.5],
    core: 0.25,
  },

};

export function objectIndex(): { total: number; labels: string[] } {
  const labels = WORLD.objects.map((o) => o.label);
  return { total: labels.length, labels };
}
