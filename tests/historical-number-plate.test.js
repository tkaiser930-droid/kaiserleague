"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const start = app.indexOf("const BRAND={");
const end = app.indexOf("function normalizeNumber", start);
assert(start >= 0 && end > start, "number-plate and historical snapshot helpers exist");
const context = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
  esc: value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[character]),
  cls: athlete => String(athlete?.primarySeries || athlete?.class || athlete?.riderClass || athlete?.category || athlete?.series || "450").trim()
};
vm.runInNewContext(`${app.slice(start,end)}\nglobalThis.__test={numberHTML,athletePlateSnapshotFromRecord,athletePlateScoringSnapshot};`, context);
const plate = (flags, series = "450") => context.__test.numberHTML("18", "Honda", { class: series, manufacturer: "Honda", ...flags });
assert.match(plate({ pointsLeader: true }), /--number-color:#E60012;--number-ink:#FFFFFF/, "points leader keeps the red plate with white numbers");
assert.match(plate({ reigningSMXChampion: true }), /--number-color:#6B2FB9;--number-ink:#F2D16B/, "reigning SMX champion keeps the purple/gold plate");
assert.match(plate({ reigningTripleCrownChampion: true }), /--number-color:#6B2FB9;--number-ink:#F2D16B/, "reigning Triple Crown champion keeps the purple/gold plate");
assert.match(plate({ reigningWorldChampion: true }), /--number-color:#000000;--number-ink:#F2D16B/, "reigning world champion keeps the black/gold plate");
const historic = context.__test.athletePlateSnapshotFromRecord(
  { class: "450", pointsLeader: true, reigningSMXChampion: false, reigningTripleCrownChampion: false, reigningWorldChampion: false, raceTeam: "Current Team", manufacturer: "Honda" },
  { riderPointsLeaderAtScoring: false, riderSMXChampionAtScoring: true, riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false, riderRaceTeam: "Scoring Team", manufacturer: "KTM" }
);
assert.equal(historic.pointsLeader, false, "current points-leader status cannot leak into an older scoring snapshot");
assert.equal(historic.reigningSMXChampion, true);
assert.equal(historic.raceTeam, "Scoring Team");
assert.equal(historic.manufacturer, "KTM");
assert.match(context.__test.numberHTML("18", historic.manufacturer, historic), /--number-color:#6B2FB9;--number-ink:#F2D16B/, "historical profile uses status captured on the scored result");
const secondaryDivisionPlate = context.__test.athletePlateScoringSnapshot(
  { class: "450", manufacturer: "Honda", pointsLeader: false, reigningSMXChampion: false, reigningTripleCrownChampion: false, reigningWorldChampion: false },
  "250"
);
assert.equal(secondaryDivisionPlate.riderNumberPlateBackgroundAtScoring, "#000000", "secondary-class scoring snapshots use the scored division's plate scheme");
assert.equal(secondaryDivisionPlate.riderNumberPlateInkAtScoring, "#FFFFFF");
const storedTeamPlate = context.__test.athletePlateSnapshotFromRecord(
  { class: "F1", raceTeam: "Current team", manufacturer: "Mercedes" },
  { riderRaceTeam: "Scoring team", manufacturer: "Mercedes", riderNumberPlateBackgroundAtScoring: "#000000", riderNumberPlateInkAtScoring: "#ABCDEF" }
);
assert.match(context.__test.numberHTML("44", "Mercedes", storedTeamPlate), /--number-color:#000000;--number-ink:#ABCDEF/, "saved team plate colors override later team-branding changes");
const updatedOnResave = context.__test.athletePlateScoringSnapshot({
  pointsLeader: true,
  reigningSMXChampion: false,
  reigningTripleCrownChampion: true,
  reigningWorldChampion: false
});
assert.deepEqual(JSON.parse(JSON.stringify(updatedOnResave)), {
  riderPointsLeaderAtScoring: true,
  riderSMXChampionAtScoring: false,
  riderTripleCrownChampionAtScoring: true,
  riderWorldChampionAtScoring: false,
  riderNumberPlateBackgroundAtScoring: "#E60012",
  riderNumberPlateInkAtScoring: "#FFFFFF"
}, "re-saving a result replaces every historical plate flag with the athlete's current status");
assert.match(app, /\.\.\.athletePlateScoringSnapshot\(x\.a,division\)/, "re-saved results refresh the scoring-time plate snapshot using the event division");
assert.doesNotMatch(app, /riderPointsLeaderAtScoring:old\?old\.riderPointsLeaderAtScoring/, "re-saving no longer preserves stale points-leader status");
assert.match(app, /athletePlateSnapshotFromRecord\(\{\.\.\.athlete,primarySeries:resultClass,class:resultClass\},record\)/, "each public historical result renders its own scoring-time plate");
const server = fs.readFileSync(require.resolve("../server.js"), "utf8");
for (const key of ["riderPointsLeaderAtScoring", "riderSMXChampionAtScoring", "riderTripleCrownChampionAtScoring", "riderWorldChampionAtScoring"]) {
  assert.ok(server.includes(`${key}: record.${key} === true`), `public history API exposes ${key}`);
}
for (const key of ["riderNumberPlateBackgroundAtScoring", "riderNumberPlateInkAtScoring"]) {
  assert.ok(server.includes(`${key}: record.${key} || ""`), `public history API exposes ${key}`);
}
console.log("Historical number-plate tests passed: score-time status snapshots and status refresh when a result is re-saved.");
