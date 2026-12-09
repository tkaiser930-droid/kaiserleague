"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseCsv, fetchOfficialResults } = require("../race-results-import");

const fixturePath = path.resolve(__dirname, "fixtures/smx-round-01-columbus-2026-450-smx-scoring.csv");
const csv = fs.readFileSync(fixturePath, "utf8");

(async () => {
  const parsed = parseCsv(csv, "Columbus 2026 450 SMX", {
    series: "SMX", division: "450", eventType: "SMX"
  });

  assert.equal(parsed.rows.length, 22, "all 22 riders are retained for the 22-rider SMX format");
  assert.deepEqual(parsed.fastestQualifiers.map(row => [row.name, row.number, row.position]), [
    ["Haiden Deegan", "38", 1]
  ], "fastest_qualifier identifies Haiden Deegan #38");
  assert.deepEqual(parsed.motoWinners.map(row => [row.motoNumber, row.name, row.number]), [
    [1, "Haiden Deegan", "38"],
    [2, "Haiden Deegan", "38"]
  ], "moto1_win and moto2_win remain separate and correctly mapped");
  assert.deepEqual(parsed.motoFastestLaps.map(row => [row.motoNumber, row.name, row.number]), [
    [1, "Haiden Deegan", "38"],
    [2, "Ken Roczen", "94"]
  ], "moto1_fastest_lap and moto2_fastest_lap remain separate and correctly mapped");
  assert.equal(parsed.fastestLap, null, "moto-specific fastest-lap checkmarks are not collapsed into a generic fastest-lap field");
  assert.deepEqual(parsed.raceWinners, [], "SMX moto markers are not misclassified as Triple Crown race markers");

  const uploaded = await fetchOfficialResults({
    series: "SMX", division: "450", eventType: "SMX", phase: "Moto 1",
    csv, csvName: "smx_round_01_columbus_2026_450smx_scoring.csv"
  });
  assert.equal(uploaded.source, "Official CSV upload");
  assert.equal(uploaded.rows.length, 22);
  assert.equal(uploaded.motoWinners.length, 2);
  assert.equal(uploaded.motoFastestLaps.length, 2);
  assert.equal(uploaded.fastestQualifiers.length, 1);

  const app = fs.readFileSync(path.resolve(__dirname, "../app.js"), "utf8");
  const helperStart = app.indexOf("function smxMainEventCsvBonusAssignments(");
  const helperEnd = app.indexOf("\nfunction ", helperStart + 1);
  assert(helperStart >= 0 && helperEnd > helperStart, "SMX main-event bonus mapping helper exists");
  const context = {};
  vm.runInNewContext(`${app.slice(helperStart, helperEnd)}\nglobalThis.__test = smxMainEventCsvBonusAssignments;`, context);
  const assignments = JSON.parse(JSON.stringify(context.__test(uploaded)));
  assert.deepEqual(assignments.map(item => item.bonusKey), [
    "moto1Winner", "moto2Winner", "moto1FastestLap", "moto2FastestLap"
  ], "all CSV moto markers map to the existing scoring checkbox keys");
  assert.deepEqual(assignments.map(item => [item.name, item.number]), [
    ["Haiden Deegan", "38"],
    ["Haiden Deegan", "38"],
    ["Haiden Deegan", "38"],
    ["Ken Roczen", "94"]
  ]);

  const qualifierStart = app.indexOf("function shouldAutoSelectFastestQualifier(");
  const qualifierEnd = app.indexOf("\nfunction ", qualifierStart + 1);
  vm.runInNewContext(`${app.slice(qualifierStart, qualifierEnd)}\nglobalThis.__qualifier = shouldAutoSelectFastestQualifier;`, context);
  assert.equal(context.__qualifier("SMX", "SMX", ""), true,
    "the generic fastest qualifier CSV flag automatically selects the SMX main-event bonus");
  assert.match(app, /const smxMainEvent=selectedScoringSeries==="SMX"&&currentSmxType==="SMX"/,
    "bonus assignments are scoped to SMX main events");
  assert.match(app, /for\(const assignment of smxMainEventCsvBonusAssignments\(officialImportMeta\)\)/,
    "all four moto-specific bonuses are applied after imported positions load");
  assert.match(app, /SMX moto CSV bonuses:/,
    "the import preview displays detected moto winner and fastest-lap markers");

  console.log("SMX main-event CSV bonus tests passed: 22 riders, fastest qualifier, Moto 1/2 winners, Moto 1/2 fastest laps, and scoring-grid assignment keys.");
})().catch(error => { console.error(error); process.exitCode = 1; });
