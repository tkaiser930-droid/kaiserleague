"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing ${name} function`);
  const next = source.indexOf("\nfunction ", start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

const functions = [
  "snapshotStatusEnabled",
  "mxonChampionSnapshotEnabled",
  "isMXONDivision",
  "plateCompetitionSeries",
  "mxonPlateDivision",
  "numberPlateColors",
  "numberHTML",
  "athletePlateSnapshotFromRecord",
  "athletePlateScoringSnapshot"
].map(extractFunction).join("\n");

const context = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
  cls: athlete => String(athlete?.primarySeries || athlete?.class || athlete?.riderClass || "450"),
  mcolor: () => "#E60012",
  raceTeamBrand: () => null,
  normalizeNationality: value => String(value || "").toUpperCase(),
  normalizeRegion: (_country, value) => String(value || ""),
  KNOWN_NATIONALITY: {},
  flagEmoji: () => "",
  esc: value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]))
};
vm.createContext(context);
vm.runInContext(`${functions}\nglobalThis.plateColors = numberPlateColors; globalThis.renderNumber = numberHTML; globalThis.historySnapshot = athletePlateSnapshotFromRecord; globalThis.scoreSnapshot = athletePlateScoringSnapshot;`, context);

const bothCurrent = { class: "450", primarySeries: "450", scoringSeries: "SMX", pointsLeader: true, reigningSMXChampion: true };
assert.deepEqual(Array.from(context.plateColors("Honda", bothCurrent, "SMX")), ["#E60012", "#F2D16B"], "combined SMX champion and points leader is gold on red");
assert.deepEqual(Array.from(context.plateColors("Honda", { ...bothCurrent, reigningSMXChampion: false }, "SMX")), ["#E60012", "#FFFFFF"], "points leader alone remains white on red");
assert.deepEqual(Array.from(context.plateColors("Honda", { ...bothCurrent, pointsLeader: false }, "SMX")), ["#6B2FB9", "#F2D16B"], "reigning SMX champion alone remains gold on purple");
assert.deepEqual(Array.from(context.plateColors("Honda", { ...bothCurrent, scoringSeries: "Triple Crown Series" }, "Triple Crown Series")), ["#E60012", "#FFFFFF"], "combined SMX styling does not leak into Triple Crown Series");

const savedOldColors = {
  ...bothCurrent,
  numberPlateBackgroundAtScoring: "#E60012",
  numberPlateInkAtScoring: "#FFFFFF"
};
assert.match(context.renderNumber("1", "Honda", savedOldColors), /--number-color:#E60012;--number-ink:#F2D16B/, "combined status overrides a previously saved red/white snapshot in the displayed plate");

const savedRecord = {
  series: "SMX", division: "450", riderClass: "450", riderPointsLeaderAtScoring: true,
  riderSMXChampionAtScoring: true, riderNumberPlateBackgroundAtScoring: "#E60012",
  riderNumberPlateInkAtScoring: "#FFFFFF", riderNumber: "1"
};
const historyAthlete = context.historySnapshot({ class: "450", primarySeries: "450", manufacturer: "Honda" }, savedRecord);
assert.equal(historyAthlete.pointsLeader, true);
assert.equal(historyAthlete.reigningSMXChampion, true);
assert.match(context.renderNumber("1", "Honda", historyAthlete), /--number-color:#E60012;--number-ink:#F2D16B/, "athlete-history rendering upgrades old combined snapshots to gold on red");

const scoringSnapshot = context.scoreSnapshot(bothCurrent, "450", "SMX");
assert.equal(scoringSnapshot.riderPointsLeaderAtScoring, true);
assert.equal(scoringSnapshot.riderSMXChampionAtScoring, true);
assert.equal(scoringSnapshot.riderNumberPlateBackgroundAtScoring, "#E60012");
assert.equal(scoringSnapshot.riderNumberPlateInkAtScoring, "#F2D16B", "new scored results persist the gold ink on red background");

console.log("Combined reigning-SMX-champion and current-points-leader plate tests passed.");
