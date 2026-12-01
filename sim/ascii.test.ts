import assert from "node:assert/strict";
import { test } from "node:test";

import { WORLD } from "../src/world/world-data";
import {
  hostPlaceOf,
  labelPlacement,
  placeAnchor,
  planDims,
  planPlaces,
  planSize,
  renderPlan,
  renderPlanMapped,
  toCells,
} from "../src/world/plan";

const places = planPlaces(WORLD);
const her = { x: 8, y: 20 };

function cellAt(rendered: { text: string; trimTop: number; trimLeft: number }, row: number, col: number): string {
  return rendered.text.split("\n")[row - rendered.trimTop]?.[col - rendered.trimLeft] ?? " ";
}

test("derivation: a temporarily added SHED appears with closed borders, and disappears when removed", () => {
  const without = renderPlan(WORLD, places, her);
  assert.equal(without.includes("SHED"), false);

  const withShed = renderPlan(WORLD, [...places, { id: "shed", label: "SHED", x: 2, y: 26, w: 8, h: 4 }], her);
  assert.equal(withShed.includes("SHED"), true);
  const lines = withShed.split("\n");
  const labelLine = lines.find((line) => line.includes("SHED"));
  assert.ok(labelLine);
  assert.ok(/[│├┤┼]/.test(labelLine!), "the SHED row must have a vertical line");

  const removed = renderPlan(WORLD, places.filter((place) => place.id !== "shed"), her);
  assert.equal(removed.includes("SHED"), false);
});

test("her at any position: exactly one @, right after its place label, no throw", () => {
  const dims = planDims(WORLD);
  const points: Array<{ name: string; x: number; y: number }> = [
    ...places.map((place) => ({ name: place.id, x: place.x + place.w / 2, y: place.y + place.h / 2 })),
    { name: "between-hut-and-pond", x: 31, y: 20 },
    { name: "yard-south-west", x: 5, y: 27 },
    { name: "yard-south-east", x: 44, y: 27 },
    { name: "yard-north-east", x: 44, y: 6 },
    { name: "on-the-divider", x: 14.6, y: 20 },
  ];
  const BOX = /[│─┌┐└┘├┤┬┴┼]/;
  for (const point of points) {
    const host = hostPlaceOf({ x: point.x, y: point.y }, places);
    const placement = labelPlacement(host, dims);
    assert.ok(placement, `${point.name}: no label placement for ${host.id}`);
    const rendered = renderPlanMapped(WORLD, places, { x: point.x, y: point.y });
    const atRow = placement!.row;
    const atCol = placement!.col + placement!.label.length + 1;
    const line = rendered.text.split("\n")[atRow - rendered.trimTop] ?? "";

    assert.equal((rendered.text.match(/@/g) ?? []).length, 1, `${point.name}: expected exactly one @`);
    assert.equal(cellAt(rendered, atRow, atCol), "@", `${point.name}: @ is not after ${host.id}'s label (row ${atRow} col ${atCol})`);
    assert.equal(cellAt(rendered, atRow, atCol - 1), " ", `${point.name}: the cell left of @ must be a space`);
    assert.equal(
      line.slice(atCol - rendered.trimLeft - 1 - placement!.label.length, atCol - rendered.trimLeft - 1),
      placement!.label,
      `${point.name}: left of @ should be ${host.id}'s label`,
    );
    assert.equal(BOX.test(cellAt(rendered, atRow, atCol - 2)), false, `${point.name}: second cell left of @ is a border char, so it is stuck to a wall`);
  }
});

test("caption coords share one source with the closure assertion: right edge column + label row", () => {
  const dims = planDims(WORLD);
  const mailbox = places.find((place) => place.id === "mailbox")!;
  const cells = toCells(mailbox, dims.cols, dims.rows);
  const rendered = renderPlanMapped(WORLD, places, { x: 0, y: 0 });
  const anchor = placeAnchor(WORLD, "mailbox");
  assert.ok(anchor, "mailbox anchor");
  assert.equal(anchor!.col + rendered.trimLeft, cells.c1 + 1, "right edge column");
  assert.equal(anchor!.row + rendered.trimTop, labelPlacement(mailbox, dims)!.row, "label row");
  assert.equal(anchor!.bottomRow + rendered.trimTop, cells.r1 + 1, "box bottom row");
  const line = rendered.text.split("\n")[anchor!.row]!;
  assert.ok(/[│┐┘┤]/.test(line[anchor!.col]!), `right edge char is "${line[anchor!.col]}"`);
  assert.equal(placeAnchor(WORLD, "nope"), null);
});

test("size caps: width <= 80ch, rows <= 20", () => {
  const plan = renderPlan(WORLD, places, her);
  const size = planSize(plan);
  assert.ok(size.cols <= 80, `width ${size.cols} > 80`);
  assert.ok(size.rows <= 20, `rows ${size.rows} > 20`);
});

test("every place name appears in the result", () => {
  const plan = renderPlan(WORLD, places, her);
  for (const place of places) {
    assert.ok(plan.includes(place.label.slice(0, 3)), `${place.id}: missing label`);
  }
});

test("all border characters present, and every place has its four corners", () => {
  const plan = renderPlan(WORLD, places, her);
  for (const char of ["┌", "┐", "└", "┘", "─", "│"]) {
    assert.ok(plan.includes(char), `missing ${char}`);
  }
  const dims = planDims(WORLD);
  const rendered = renderPlanMapped(WORLD, places, her);
  const lines = rendered.text.split("\n");
  const at = (row: number, col: number): string => lines[row - rendered.trimTop]?.[col - rendered.trimLeft] ?? " ";
  const TL = "┌├┬┼";
  const BR = "┘┤┴┼";
  for (const place of places) {
    const cells = toCells(place, dims.cols, dims.rows);
    assert.ok(TL.includes(at(cells.r0 + 1, cells.c0 + 1)), `${place.id} top-left: "${at(cells.r0 + 1, cells.c0 + 1)}"`);
    assert.ok(BR.includes(at(cells.r1 + 1, cells.c1 + 1)), `${place.id} bottom-right: "${at(cells.r1 + 1, cells.c1 + 1)}"`);
  }
});

test("outgoing draws no @: a null position draws none and does not throw", () => {
  const places = planPlaces(WORLD);
  const rendered = renderPlanMapped(WORLD, places, null);
  assert.equal((rendered.text.match(/@/g) ?? []).length, 0, "no @ when goingTo is set but the position is null");
  const withHer = renderPlanMapped(WORLD, places, { x: 7, y: 10 });
  assert.equal((withHer.text.match(/@/g) ?? []).length, 1, "exactly one @ after arrival");
});