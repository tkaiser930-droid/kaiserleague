"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "draft.html"), "utf8");

const helperStart = server.indexOf("function calculateDraftProjectionComponent(");
const helperEnd = server.indexOf("function summarizeHistoricalRider(", helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, "projection calculation helpers exist");
const helperSource = server.slice(helperStart, helperEnd);
const context = { Math, Number, Set, Map };
vm.runInNewContext(`${helperSource}\nglobalThis.__test = { calculateDraftProjectionComponent, calculateOverallSmxWeightedProjection };`, context);

const rounds = new Map([[2026, new Map([
  ["west-1", { region: "West" }], ["west-2", { region: "West" }], ["east-1", { region: "East" }],
  ["east-west-1", { region: "East/West" }], ["east-west-2", { region: "East/West" }]
])]]);
const west = context.__test.calculateDraftProjectionComponent([{ year: 2026, rounds: new Set(["w1", "w2"]), regions: new Set(["West"]), points: 40 }], rounds, true);
assert.equal(west.totalRoundsRun, 4, "250 West counts West plus East/West rounds, excluding East-only rounds");
assert.equal(west.rounds, 2);
const east = context.__test.calculateDraftProjectionComponent([{ year: 2026, rounds: new Set(["e1"]), regions: new Set(["East"]), points: 20 }], rounds, true);
assert.equal(east.totalRoundsRun, 3, "250 East counts East plus East/West rounds, excluding West-only rounds");
const weights = context.__test.calculateOverallSmxWeightedProjection({
  Supercross: { projectedScore: 10 }, SMX: { projectedScore: 20 }, Motocross: { projectedScore: 5 }
});
assert.equal(weights, 13, "Overall SMX applies weights 2:2:1 and normalizes by five");
assert.match(html, /<option value="Overall SMX">Overall SMX \(Supercross ×2 \+ SMX ×2 \+ Motocross ×1\)<\/option>/, "the draft UI offers the weighted Overall SMX option");
assert.match(app, /breakdown\.Supercross/, "the projected-pick table displays the separate Supercross adjusted value");
assert.match(app, /breakdown\.SMX/, "the projected-pick table displays the separate SMX adjusted value");
assert.match(app, /breakdown\.Motocross/, "the projected-pick table displays the separate Motocross adjusted value");
assert.match(app, /attendance-adjusted Supercross ×2 \+ attendance-adjusted SMX ×2 \+ attendance-adjusted Motocross ×1/, "the projection table explains its weighted formula");
console.log("Overall SMX weighted projection tests passed.");
