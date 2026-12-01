
import type { Needs } from "./needs";

export interface Vec {
  readonly x: number;
  readonly y: number;
}

export interface Activity {
  readonly verb: string;
  readonly target: string;
  minutesLeft: number;
  readonly totalMinutes: number;
}

export interface MoveState {
  readonly path: Vec[];
  traveledU: number;
  readonly lengthU: number;
}

export interface SimState {
  pos: Vec;
  needs: Needs;
  activity: Activity | null;
  move: MoveState | null;
  pending: { verb: string; target: string; why: string; source: string } | null;
  phaseId: string;
  decisions: number;
  lastDecisionMinute: number;
}

export function actualMinutesFrom(startMinute: number, endMinute: number): number {
  return Math.max(0, Math.round(endMinute - startMinute));
}

export function resumedMinutesLeft(startedAtMinute: number, totalMinutes: number, nowMinute: number): number {
  const elapsed = Math.max(0, nowMinute - startedAtMinute);
  return totalMinutes - elapsed;
}
