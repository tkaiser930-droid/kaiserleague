"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseCsv, fetchOfficialResults } = require("../race-results-import");

const csv = fs.readFileSync(path.join(__dirname, "fixtures", "mxon_2026_qualifying_mx2.csv"), "utf8");
const expectedNationAwards = [
  { name: "Mathis Valin", number: "8", position: 1, nationPlace: 1, bonusKey: "nationFirstQualifying", bonusLabel: "Nation 1st Qualifying", bonusPoints: 3 },
  { name: "Guillem Farres", number: "29", position: 4, nationPlace: 2, bonusKey: "nationSecondQualifying", bonusLabel: "Nation 2nd Qualifying", bonusPoints: 2 },
  { name: "Sacha Coenen", number: "11", position: 7, nationPlace: 3, bonusKey: "nationThirdQualifying", bonusLabel: "Nation 3rd Qualifying", bonusPoints: 1 }
];

(async () => {
  const parsed = parseCsv(csv, "mxon_2026_qualifying_mx2.csv", {
    series: "MXON", division: "MXON MX2", phase: "MX2 Qualifying Race"
  });
  assert.equal(parsed.rows.length, 32, "all 32 MXON MX2 qualifying riders are retained");
  assert.deepEqual(parsed.nationQualifyingAwards, expectedNationAwards,
    "nation first / second / third qualifier markers map to the correct MXON qualifying bonus keys and point values");
  assert.deepEqual(parsed.fastestLap, { name: "Mathis Valin", number: "8", position: 1 },
    "fastest_lap remains a separate fastest-lap rider marker");

  const uploaded = await fetchOfficialResults({
    series: "MXON", division: "MXON MX2", phase: "MX2 Qualifying Race",
    csv, csvName: "mxon_2026_qualifying_mx2.csv"
  });
  assert.equal(uploaded.source, "Official CSV upload");
  assert.equal(uploaded.division, "MXON MX2");
  assert.deepEqual(uploaded.nationQualifyingAwards, expectedNationAwards,
    "fetchOfficialResults carries all three nation qualifying bonuses through to the scoring client");
  assert.equal(uploaded.fastestLap.name, "Mathis Valin");

  const app = fs.readFileSync(path.resolve(__dirname, "../app.js"), "utf8");
  const helperStart = app.indexOf("function mxonNationQualifyingCsvBonusAssignments(");
  const helperEnd = app.indexOf("\nfunction renderOfficialResultsPreview", helperStart);
  assert(helperStart >= 0 && helperEnd > helperStart, "client exposes the MXON nation-qualifying assignment helper");
  const context = {};
  vm.runInNewContext(`${app.slice(helperStart, helperEnd)}\nglobalThis.__assign = mxonNationQualifyingCsvBonusAssignments;`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.__assign(uploaded))), expectedNationAwards.map(item => ({
    bonusKey: item.bonusKey,
    nationPlace: item.nationPlace,
    name: item.name,
    number: item.number,
    position: item.position,
    bonusLabel: item.bonusLabel,
    bonusPoints: item.bonusPoints
  })), "client assignment helper retains each rider, number, nation placing and scoring key");

  for (const [key, label, points] of [
    ["nationFirstQualifying", "Nation 1st Qualifying", 3],
    ["nationSecondQualifying", "Nation 2nd Qualifying", 2],
    ["nationThirdQualifying", "Nation 3rd Qualifying", 1]
  ]) {
    assert.ok(app.includes(`["${key}","${label}",${points}]`), `${label} checkbox is present in MXON qualifying scoring config`);
  }
  assert.match(app, /const mxonQualifyingRace=selectedScoringSeries==="MXON"&&scoringPhase\.includes\("Qualifying Race"\)/,
    "nation qualifying bonus markers are only applied to MXON qualifying-race sessions");
  assert.match(app, /for\(const assignment of mxonNationQualifyingCsvBonusAssignments\(officialImportMeta\)\)/,
    "each imported nation bonus is matched to its rider and applied to the corresponding scoring checkbox");
  assert.match(app, /mxonNationBonusLabel/,
    "CSV preview reports the three detected nation-qualifying awards");
  assert.match(app, /Nation First \/ Second \/ Third Qualifier markers \(for MXON qualifying races\)/,
    "CSV import instructions document the nation qualifying marker columns");

  console.log("MXON qualifying CSV tests passed: 32 riders, Nation 1st/2nd/3rd qualifying bonus markers, scoring-grid assignment, and separate fastest lap.");
})().catch(error => { console.error(error); process.exitCode = 1; });
