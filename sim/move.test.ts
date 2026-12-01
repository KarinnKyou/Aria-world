import assert from "node:assert/strict";
import { test } from "node:test";

import { WORLD } from "../src/world/world-data";
import { CELL_U, NavGrid, WALK_SPEED_U_PER_S, pathLength, travelSeconds } from "./move";

const nav = new NavGrid(WORLD);

test("duration = path length / 2.4 u/s", () => {
  assert.equal(WALK_SPEED_U_PER_S, 2.4);
  assert.equal(travelSeconds(24), 10);
  assert.equal(travelSeconds(0), 0);
  assert.ok(Math.abs(travelSeconds(1.2) - 0.5) < 1e-12);
});

test("the grid matches the world, 0.25u per cell", () => {
  assert.equal(CELL_U, 0.25);
  assert.equal(nav.cols, WORLD.meta.grid.cols / CELL_U);
  assert.equal(nav.rows, WORLD.meta.grid.rows / CELL_U);
});

test("the spot beside the bed is walkable, furniture interiors are not", () => {
  const bedApproach = nav.approachPoint("bed");
  assert.equal(nav.isWalkable(bedApproach), true);
  assert.equal(nav.isWalkable({ x: 3.9, y: 9.6 }), false);
});

test("bedroom to pond has a path longer than the straight line (walls in the way)", () => {
  const from = nav.approachPoint("bathtub");
  const to = nav.approachPoint("pond");
  const path = nav.findPath(from, to);
  assert.ok(path, "path should exist");
  const length = pathLength(path!);
  const straight = Math.hypot(from.x - to.x, from.y - to.y);
  assert.ok(length >= straight - 1e-9, "path cannot be shorter than the straight line");
  const crossedDoor = path!.some((p) => p.y > 23.5 && p.y < 25.5 && p.x > 10 && p.x < 14);
  assert.equal(crossedDoor, true, "path must leave the hut through the door gap");
});

test("every step on the path lands on a walkable cell", () => {
  const path = nav.findPath(nav.approachPoint("bed"), nav.approachPoint("garden"));
  assert.ok(path);
  for (const point of path!) {
    assert.equal(nav.isWalkable(point), true, `point ${point.x},${point.y} should be walkable`);
  }
});

test("reach: standing on the spot, she is within 1.5u of the object", () => {
  for (const id of ["bed", "bathtub", "stove", "sink", "low-table", "sofa", "tv", "garden", "pond", "mailbox"]) {
    const approach = nav.approachPoint(id);
    const distance = nav.distanceToObject(id, approach);
    assert.ok(distance <= 1.5, `${id}: distance ${distance} should be <= 1.5`);
  }
});
