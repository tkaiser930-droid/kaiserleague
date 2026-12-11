"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "commissioner.html"), "utf8");
const start = app.indexOf("function historicalRecordBelongsToYear(");
const end = app.indexOf("let historicalRaceTeamSelectedEventKeys", start);
assert(start >= 0 && end > start, "historical athlete maintenance helpers exist");

const clean = value => String(value ?? "").trim();
const norm = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, "");
const name = athlete => clean(athlete.name || athlete.riderName || "Unnamed athlete");
const cls = athlete => clean(athlete.primarySeries || athlete.class || athlete.riderClass || "450");
const id = athlete => String(athlete.id ?? athlete.riderId ?? `${norm(name(athlete))}-${norm(cls(athlete))}`);
const primary = ["250", "450", "MXGP", "MX2", "CAN 250", "CAN 450", "F1", "MotoGP", "MXON MXGP", "MXON MX2", "MXON Open"];
const context = {
  clean, norm, name, cls, id,
  selectedSeasonYear: 2026,
  PRIMARY_SERIES_OPTIONS: primary,
  SERIES_REMAP: { f2: "F1", f3: "F1", f1academy: "F1", moto2: "MotoGP", moto3: "MotoGP" },
  canonicalScoreSeries: value => clean(value) === "CAN" ? "Triple Crown Series" : clean(value),
  scoreRoundKey: record => `${record.seasonYear || 2026}|${norm(record.series || "")}|${norm(record.event || "")}|${clean(record.round || "")}`
};
vm.runInNewContext(`${app.slice(start, end)}\nglobalThis.__removePlan = historicalNoResultRemovalPlan;\nglobalThis.__associationPlan = historicalAssociationReconciliationPlan;\nglobalThis.__division = historicalDivisionForRecord;`, context);

const athletes = [
  { id: "a1", name: "Rider One", class: "450", primarySeries: "450", number: "10", secondarySeries: ["250", "F1"], secondaryNumbers: { "250": "12", F1: "44" } },
  { id: "a2", name: "Rider Two", class: "450", primarySeries: "450", number: "21", secondarySeries: ["250"] },
  { id: "a3", name: "Rider Three", class: "250", primarySeries: "250", number: "33", secondarySeries: ["450"] },
  { id: "a4", name: "Rider Four", class: "MXGP", primarySeries: "MXGP", number: "4", secondarySeries: [] }
];
const records = [
  // Rider One: three 250 events, but only two unique rounds despite multiple moto sessions at round 1.
  { riderId: "a1", riderName: "Rider One", riderClass: "450", division: "250", series: "SMX", event: "Round 1", round: 1, seasonYear: 2026, scoringPhase: "Moto 1", riderNumber: "12" },
  { riderId: "a1", riderName: "Rider One", riderClass: "450", division: "250", series: "SMX", event: "Round 1", round: 1, seasonYear: 2026, scoringPhase: "Moto 2", riderNumber: "12" },
  { riderId: "a1", riderName: "Rider One", riderClass: "450", division: "250", series: "SMX", event: "Round 2", round: 2, seasonYear: 2026, scoringPhase: "Moto 1", riderNumber: "12" },
  { riderId: "a1", riderName: "Rider One", riderClass: "450", division: "250", series: "SMX", event: "Round 3", round: 3, seasonYear: 2026, scoringPhase: "Moto 1", riderNumber: "12" },
  { riderId: "a1", riderName: "Rider One", riderClass: "450", division: "450", series: "SMX", event: "450 Round 1", round: 1, seasonYear: 2026, riderNumber: "10" },
  // Rider Two: a one-to-one division tie; retain the existing primary.
  { riderId: "a2", riderName: "Rider Two", riderClass: "450", division: "450", series: "SMX", event: "450 Round 1", round: 1, seasonYear: 2026, riderNumber: "21" },
  { riderId: "a2", riderName: "Rider Two", riderClass: "450", division: "250", series: "SMX", event: "250 Round 1", round: 1, seasonYear: 2026, riderNumber: "22" },
  // A different season must not count toward the selected archive.
  { riderId: "a4", riderName: "Rider Four", riderClass: "MXGP", division: "MXGP", series: "MXGP", event: "Old GP", round: 1, seasonYear: 2025, riderNumber: "4" }
];
const teams = [
  { id: "t1", name: "Team One", roster: [
    { ...athletes[0] }, { ...athletes[2] }, { ...athletes[3] }
  ] }
];

const originalRecords = structuredClone(records);
const removePlan = context.__removePlan(athletes, teams, records, 2026);
assert.deepEqual(removePlan.removed.map(rider => rider.id), ["a3", "a4"], "only athletes without results in the selected year are removed");
assert.deepEqual(removePlan.athletes.map(rider => rider.id), ["a1", "a2"], "result-bearing athletes remain in the selected season directory");
assert.deepEqual(removePlan.teams[0].roster.map(rider => rider.id), ["a1"], "no-result athletes are removed from team roster copies");
assert.deepEqual(records, originalRecords, "cleanup planning does not modify the scoring ledger");

const associationPlan = context.__associationPlan(athletes, teams, records, 2026);
const one = associationPlan.updates.find(update => update.before.id === "a1");
assert(one, "Rider One requires an association update");
assert.equal(one.after.primarySeries, "250", "the most-raced division becomes primary");
assert.deepEqual(Array.from(one.after.secondarySeries), ["450"], "unraced F1 secondary is removed and the raced 450 division remains secondary");
assert.equal(one.after.number, "12", "the new primary number uses the recorded number for that division");
assert.deepEqual({ ...one.after.secondaryNumbers }, { "450": "10" }, "secondary number data is retained only for divisions actually raced");
const two = associationPlan.updates.find(update => update.before.id === "a2");
assert(two, "Rider Two requires an association update because its unraced secondary is removed");
assert.equal(two.after.primarySeries, "450", "a tie preserves the current primary division");
assert.deepEqual(Array.from(two.after.secondarySeries), ["250"], "a raced secondary remains when tied");
assert.equal(two.after.secondaryNumbers["250"], "22", "the secondary number reflects the recorded division number");
assert.equal(associationPlan.updates.some(update => update.before.id === "a4"), false, "a 2025 result does not count in the 2026 archive");
assert.equal(associationPlan.athletes.find(rider => rider.id === "a1").primarySeries, "250", "master athlete directory receives the reconciled associations");
assert.equal(associationPlan.teams[0].roster[0].primarySeries, "250", "matching fantasy roster copies receive the same association changes");
assert.equal(associationPlan.teams[0].roster[1].primarySeries, "250", "unrelated team roster athlete retains its original association");
assert.deepEqual(records, originalRecords, "association reconciliation does not edit scoring records or color snapshots");
assert.equal(records[0].riderNumber, "12", "scoring records are not rewritten by association reconciliation");
assert.equal(records[0].division, "250", "scoring division snapshots are unchanged");
assert.equal(context.__division({ series: "MXON", division: "MX2" }), "MXON MX2", "MXON division aliases map to the matching MXON association");

for (const control of ["historicalAthleteMaintenanceTool", "historicalRemoveNoResultRiders", "historicalReconcileAssociations", "historicalAthleteMaintenanceNote"]) {
  assert.match(html, new RegExp(`id=["']${control}["']`), `missing maintenance control ${control}`);
}
assert.match(app, /if\(year>=active\).*Athlete cleanup is available only in archived seasons/s, "no-result cleanup is restricted to archived seasons");
assert.match(app, /if\(year>=active\).*Association reconciliation is available only in archived seasons/s, "association reconciliation is restricted to archived seasons");
assert.match(app, /await Promise\.all\(\[Promise\.resolve\(saveAthletes\(plan\.athletes\)\),Promise\.resolve\(saveTeams\(plan\.teams\)\)\]\)/, "both athlete records and roster copies are saved together");
assert.match(app, /The division with the most unique scored events becomes primary/, "the confirmation explains how division frequency is calculated");

console.log("Historical athlete maintenance tests passed: selected-year no-result cleanup, team-roster copy cleanup, unique-event division counts, tie handling, unraced secondary removal, number mapping, MXON division normalization, and preserved scoring records.");
