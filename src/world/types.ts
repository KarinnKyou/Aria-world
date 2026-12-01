
export type Pt = readonly [number, number];

export type Prim =
  | { t: "rect"; x: number; y: number; w: number; h: number; r?: number; hollow?: boolean }
  | { t: "circ"; cx: number; cy: number; r: number; hollow?: boolean }
  | { t: "line"; a: Pt; b: Pt; dash?: boolean; hollow?: boolean }
  | { t: "poly"; pts: readonly Pt[]; close?: boolean; dash?: boolean; hollow?: boolean }
  | { t: "arc"; cx: number; cy: number; r: number; a0: number; a1: number; hollow?: boolean }

export type Role = "structure" | "fixture" | "interface" | "ground" | "water";

export type Align = "start" | "middle" | "end";

export interface WorldObject {
  readonly id: string;
  readonly label: string;
  readonly role: Role;
  readonly verbs: readonly string[];
  readonly at?: Pt;
  readonly align?: Align;
  readonly prims: readonly Prim[];
}

export interface Room {
  readonly id: string;
  readonly label: string;
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly labelAt: Pt;
  readonly align?: Align;
}

export interface Opening {
  readonly id: string;
  readonly axis: "x" | "y";
  readonly at: number;
  readonly from: number;
  readonly to: number;
  readonly jamb: number;
}

export interface ScaleBar {
  readonly from: number;
  readonly to: number;
  readonly major: number;
  readonly note: string;
}

export interface WorldData {
  readonly meta: {
    readonly site: string;
    readonly sheet: string;
    readonly rev: string;
    readonly grid: { cols: number; rows: number };
    readonly pop: number;
    readonly scale: ScaleBar;
  };
  readonly hut: {
    readonly id: string;
    readonly label: string;
    readonly labelAt: Pt;
    readonly align?: Align;
    readonly walls: readonly Prim[];
  };
  readonly rooms: readonly Room[];
  readonly openings: readonly Opening[];
  readonly terrain: {
    readonly area: readonly Prim[];
    readonly boundary: readonly Prim[];
  };
  readonly objects: readonly WorldObject[];
  readonly aria: {
    readonly id: string;
    readonly status: string;
    readonly at: Pt;
    readonly core: number;
  };

}
