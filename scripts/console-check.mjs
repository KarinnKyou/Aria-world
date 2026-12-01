#!/usr/bin/env node

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { WORLD } = require("../var/sim-build/src/world/world-data.js");
const { NavGrid, connectivityReport } = require("../var/sim-build/sim/move.js");

const failures = [];
const ids = WORLD.objects.map((object) => object.id);
const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicates.length > 0) failures.push(`duplicate object ids: ${duplicates.join(", ")}`);
if (WORLD.objects.length !== 12) failures.push(`expected 12 objects, found ${WORLD.objects.length}`);

const verbCount = WORLD.objects.reduce((sum, object) => sum + object.verbs.length, 0);
for (const object of WORLD.objects) {
  if (object.verbs.length < 1) failures.push(`${object.id} has no verb`);
}
const unattached = [...new Set(WORLD.objects.flatMap((object) => object.verbs))].filter(
  (verb) => !WORLD.objects.some((object) => object.verbs.includes(verb)),
);
if (unattached.length > 0) failures.push(`verbs not attached to any object: ${unattached.join(", ")}`);

const { renderPlanMapped, planPlaces, toCells, planDims, hostPlaceOf, labelPlacement } = require("../var/sim-build/src/world/plan.js");
const rendered = renderPlanMapped(WORLD, planPlaces(WORLD), { x: 0, y: 0 });
const planLines = rendered.text.split("\n");
const dims = planDims(WORLD);
const allPlaces = [
  ...WORLD.rooms.map((room) => ({ id: room.id, label: room.label, ...room.rect })),
  ...planPlaces(WORLD).filter((place) => !WORLD.rooms.some((room) => room.id === place.id)),
];
const at = (row, col) => planLines[row - rendered.trimTop]?.[col - rendered.trimLeft] ?? " ";
const CORNER = { topLeft: "┌├┬┼", topRight: "┐┤┬┼", bottomLeft: "└├┴┼", bottomRight: "┘┤┴┼" };
const EDGE_H = "─┬┴┼";
const EDGE_V = "│├┤┼";
let closure = 0;
for (const place of allPlaces) {
  const cells = toCells(place, dims.cols, dims.rows);
  const c0 = cells.c0 + 1;
  const c1 = cells.c1 + 1;
  const r0 = cells.r0 + 1;
  const r1 = cells.r1 + 1;
  const problems = [];
  if (!CORNER.topLeft.includes(at(r0, c0))) problems.push(`top-left "${at(r0, c0)}"`);
  if (!CORNER.topRight.includes(at(r0, c1))) problems.push(`top-right "${at(r0, c1)}"`);
  if (!CORNER.bottomLeft.includes(at(r1, c0))) problems.push(`bottom-left "${at(r1, c0)}"`);
  if (!CORNER.bottomRight.includes(at(r1, c1))) problems.push(`bottom-right "${at(r1, c1)}"`);
  for (let col = c0 + 1; col < c1; col += 1) {
    if (!EDGE_H.includes(at(r0, col))) problems.push(`top edge col ${col}`);
    if (!EDGE_H.includes(at(r1, col))) problems.push(`bottom edge col ${col}`);
  }
  for (let row = r0 + 1; row < r1; row += 1) {
    if (!EDGE_V.includes(at(row, c0))) problems.push(`left edge row ${row}`);
    if (!EDGE_V.includes(at(row, c1))) problems.push(`right edge row ${row}`);
  }
  if (problems.length === 0) {
    console.log(`[closure] ${place.id.padEnd(9)} PASS  rows ${r0}..${r1}  cols ${c0}..${c1}`);
  } else {
    closure += 1;
    console.log(`[closure] ${place.id.padEnd(9)} FAIL  ${problems.slice(0, 6).join("; ")}`);
  }
}
if (closure > 0) failures.push(`${closure} place(s) not closed`);

const herPlaces = planPlaces(WORLD);
const herPoints = [
  ...herPlaces.map((place) => ({
    name: place.id,
    x: place.x + place.w / 2,
    y: place.y + place.h / 2,
  })),
  { name: "between", x: 31, y: 20 },
  { name: "yard-sw", x: 5, y: 27 },
  { name: "yard-se", x: 44, y: 27 },
  { name: "yard-ne", x: 44, y: 6 },
  { name: "divider", x: 14.6, y: 20 },
];
const herDims = planDims(WORLD);
const BOX_CHARS = /[│─┌┐└┘├┤┬┴┼]/;
let herFailures = 0;
for (const point of herPoints) {
  const host = hostPlaceOf({ x: point.x, y: point.y }, herPlaces);
  const placement = labelPlacement(host, herDims);
  if (!placement) {
    herFailures += 1;
    console.log(`[her-marker] ${point.name.padEnd(9)} FAIL  ${host.id} has no label row`);
    continue;
  }
  let rendered;
  try {
    rendered = renderPlanMapped(WORLD, herPlaces, { x: point.x, y: point.y });
  } catch (error) {
    herFailures += 1;
    console.log(`[her-marker] ${point.name.padEnd(9)} FAIL  renderPlan threw: ${error.message}`);
    continue;
  }
  const lines = rendered.text.split("\n");
  const at = (row, col) => lines[row - rendered.trimTop]?.[col - rendered.trimLeft] ?? " ";
  const atRow = placement.row;
  const atCol = placement.col + placement.label.length + 1;
  const total = (rendered.text.match(/@/g) ?? []).length;
  const problems = [];
  if (total !== 1) problems.push(`@ count=${total}`);
  if (at(atRow, atCol) !== "@") problems.push(`no @ after ${host.id} label (row ${atRow} col ${atCol})`);
  if (at(atRow, atCol - 1) !== " ") problems.push(`left cell is "${at(atRow, atCol - 1)}", expected a space`);
  const left2 = at(atRow, atCol - 2);
  if (BOX_CHARS.test(left2) || left2 === " ") problems.push(`left-2 is "${left2}", expected the label's last character`);
  if (problems.length === 0) {
    console.log(`[her-marker] ${point.name.padEnd(9)} PASS  @ after ${host.id} at row ${atRow} col ${atCol}`);
  } else {
    herFailures += 1;
    console.log(`[her-marker] ${point.name.padEnd(9)} FAIL  ${problems.join("; ")}`);
  }
}
if (herFailures > 0) failures.push(`${herFailures} position(s) failed the @ check`);

const nav = new NavGrid(WORLD);
const broken = connectivityReport(nav, WORLD);
if (broken.length > 0) failures.push(`unreachable: ${broken.join(", ")}`);

if (WORLD.openings.length !== 3) failures.push(`expected 3 openings, found ${WORLD.openings.length}`);
for (const opening of WORLD.openings) {
  const width = opening.to - opening.from;
  if (Math.abs(width - 2) > 1e-6) failures.push(`opening ${opening.id} is ${width.toFixed(2)}u wide, expected 2.00`);
}

console.log(`[data] objects=${WORLD.objects.length} verbs=${verbCount} openings=${WORLD.openings.length} places=${WORLD.rooms.length}`);
console.log(`[data] ${ids.join(" ")}`);
for (const opening of WORLD.openings) {
  console.log(`[data] opening ${opening.id} ${opening.axis}=${opening.at} ${opening.from}-${opening.to} (${(opening.to - opening.from).toFixed(2)}u)`);
}
if (failures.length > 0) {
  console.log(`[data] FAILED with ${failures.length} problem(s):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log("[data] OK: ids unique, one verb each, all places connected, openings 2.00u");
