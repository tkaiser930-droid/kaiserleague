"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const start = app.indexOf("function smxSupercrossPointsForRaceSize(");
const end = app.indexOf("\nfunction f1PointsForRaceSize", start);
assert(start >= 0 && end > start, "SMX Supercross field-size scoring helper exists");
const helperEnd = app.indexOf("\nconst SCORE_BONUSES", end);
assert(helperEnd > end, "F1 field-size scoring helper exists");
const helpers = app.slice(start, helperEnd);
const context = {
  SMX_POSITION_POINTS: [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0],
  SX_MX_POSITION_POINTS: [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1],
  F1_SPRINT_POSITION_POINTS: Array.from({ length: 22 }, (_, index) => index < 8 ? 8 - index : 0)
};
vm.runInNewContext(`${helpers}\nglobalThis.__test = { smxSupercrossPointsForRaceSize, f1PointsForRaceSize };`, context);
const smx20 = Array.from(context.__test.smxSupercrossPointsForRaceSize(20));
const smx22 = Array.from(context.__test.smxSupercrossPointsForRaceSize(22));
assert.equal(smx20.length, 20);
assert.deepEqual(smx20, [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1], "20-rider SMX scoring remains unchanged");
assert.equal(smx22.length, 22);
assert.deepEqual(smx22, [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0], "22-rider SMX scoring uses 25, 22, 20, 18, 17 then decreases by one to 0");
const f1_20 = Array.from(context.__test.f1PointsForRaceSize(20));
const f1_22 = Array.from(context.__test.f1PointsForRaceSize(22));
const f1_24 = Array.from(context.__test.f1PointsForRaceSize(24));
assert.equal(f1_20.length, 20);
assert.deepEqual(f1_20, [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1], "20-driver F1 Grand Prix mirrors the 20-rider Supercross table");
assert.deepEqual(f1_22, [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0]);
assert.equal(f1_24.length, 24);
assert.deepEqual(f1_24.slice(0,22), f1_22, "24-driver F1 uses the same points as the 22-driver table");
assert.deepEqual(f1_24.slice(22), [0,0], "23rd and 24th receive zero points");
const sprint24 = Array.from(context.__test.f1PointsForRaceSize(24, "Sprint"));
assert.deepEqual(sprint24.slice(0,8), [8,7,6,5,4,3,2,1], "Sprint points remain unchanged");
assert.ok(sprint24.slice(8).every(points => points === 0), "all remaining Sprint finish positions score zero");
assert.match(app, /raceSize:config\.raceSize\|\|0/, "the selected race size is saved with each scored segment");
assert.match(app, /first\.raceSize/, "editing a scored event restores its original field size");
assert.match(app, /Fastest qualifier \+3 and fastest lap \+1/, "F1 bonus values remain unchanged");
const commissioner = fs.readFileSync(require.resolve("../commissioner.html"), "utf8");
assert.match(commissioner, /id="scoreRaceSize"/, "commissioner scoring includes the race-size selector");
assert.match(commissioner, /id="scoredEventSeriesFilter"/, "previously scored events can be filtered by series before editing");
assert.match(commissioner, /id="scoredEventDivisionFilter"/, "previously scored events can be filtered by division before editing");
assert.match(commissioner, /id="scoredEventSearch"/, "previously scored events can be searched before editing");
assert.match(app, /const seriesGroups=allGroups\.filter\(g=>!seriesFilter\|\|g\.series===seriesFilter\)/, "scored-event list applies the selected series filter");
assert.match(app, /function beginEditScoring\(groupKey\)/, "filtered scored-event entries retain the normal edit workflow");
console.log("Race size and scoring-edit filter tests passed: SMX 20/22, F1 20/22/24, Sprint table, F1 bonus preservation, and series/division/event filters.");
