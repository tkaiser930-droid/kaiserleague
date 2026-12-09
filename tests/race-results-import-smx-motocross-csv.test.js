"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseCsv, fetchOfficialResults } = require("../race-results-import");

const csvPath = path.join(__dirname, "fixtures", "fox-raceway-2026-450mx-moto1.csv");
const csv = fs.readFileSync(csvPath, "utf8");

(async () => {
  const parsed = parseCsv(csv, "Round 1 Fox Raceway 2026 450 MX Moto 1", {
    series: "SMX", division: "450", phase: "Moto 1"
  });
  assert.equal(parsed.rows.length, 40, "the complete 40-rider Moto 1 classification is retained");
  assert.deepEqual(parsed.fastestQualifiers.map(row => [row.name, row.number, row.position]), [
    ["Hunter Lawrence", "96", 1]
  ], "the fastest_qualifier checkmark is detected and associated with Hunter Lawrence #96");
  assert.deepEqual(parsed.fastestLaps.map(row => [row.name, row.number, row.position]), [
    ["Jorge Prado", "26", 2]
  ], "the fastest_lap checkmark remains separate and is associated with Jorge Prado #26");

  const uploaded = await fetchOfficialResults({
    series: "SMX", division: "450", phase: "Moto 1", eventType: "Motocross",
    csv, csvName: "round_01_fox_raceway_2026_450mx_moto1.csv"
  });
  assert.equal(uploaded.source, "Official CSV upload");
  assert.equal(uploaded.rows.length, 40);
  assert.deepEqual([uploaded.fastestQualifier.name, uploaded.fastestQualifier.number], ["Hunter Lawrence", "96"]);
  assert.deepEqual([uploaded.fastestLap.name, uploaded.fastestLap.number], ["Jorge Prado", "26"]);

  // Exercise the same applicability rule used by applyOfficialResults without a browser DOM.
  const app = fs.readFileSync(path.resolve(__dirname, "../app.js"), "utf8");
  const helperStart = app.indexOf("function shouldAutoSelectFastestQualifier(");
  const helperEnd = app.indexOf("\nfunction ", helperStart + 1);
  assert(helperStart >= 0 && helperEnd > helperStart, "app exposes a reusable fastest-qualifier applicability rule");
  const context = {};
  vm.runInNewContext(`${app.slice(helperStart, helperEnd)}\nglobalThis.__test = shouldAutoSelectFastestQualifier;`, context);
  const shouldAutoSelect = context.__test;
  assert.equal(shouldAutoSelect("SMX", "Motocross", "Moto 1"), true, "SMX Motocross Moto 1 automatically selects the CSV fastest qualifier");
  assert.equal(shouldAutoSelect("SMX", "Motocross", "Moto 2"), false, "Moto 2 does not show the Moto 1 fastest-qualifier bonus");
  assert.equal(shouldAutoSelect("SMX", "Supercross", ""), true, "standard and Triple Crown Supercross retain qualifier auto-selection");
  assert.equal(shouldAutoSelect("F1", "", "Grand Prix"), true, "F1 qualifier selection remains supported");
  assert.equal(shouldAutoSelect("MotoGP", "", "Grand Prix"), true, "MotoGP qualifier selection remains supported");
  assert.equal(shouldAutoSelect("SMX", "SMX", ""), true, "SMX main events automatically select the CSV fastest qualifier");
  assert.equal(shouldAutoSelect("SMX", "Other", ""), false, "unsupported SMX event formats remain unchanged");
  assert.match(app, /shouldAutoSelectFastestQualifier\(selectedScoringSeries,selectedScoringSeries==="SMX"\?currentSmxEventType\(\):"",scoringPhase\)/,
    "applyOfficialResults uses the tested applicability rule before checking the fastest-qualifier checkbox");

  console.log("SMX Motocross CSV fastest-qualifier tests passed: 40-rider fixture, rider number/name, separate fastest lap, Moto 1 auto-selection and Moto 2 isolation.");
})().catch(error => { console.error(error); process.exitCode = 1; });
