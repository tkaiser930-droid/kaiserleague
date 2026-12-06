"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { parseCsv, fetchOfficialResults } = require("../race-results-import");

const csv = [
  "finish_position,rider_number,rider,bike,race_team,race_1_winner,race_1_fastest_lap,race_2_winner,race_2_fastest_lap,race_3_winner,race_3_fastest_lap,fastest_qualifier",
  "1,1W,Haiden Deegan,Yamaha,Monster Energy Star Racing Yamaha,✓,✓,✓,✓,✓,✓,✓",
  "2,47,Levi Kitchen,Kawasaki,Monster Energy Pro Circuit Kawasaki,,,,,,,"
].join("\n");

(async () => {
  const parsed = parseCsv(csv, "Round 4 Houston 2026 250 SX", { series: "SMX", division: "250" });
  assert.equal(parsed.rows.length, 2, "all selected-class rows remain in the results preview");
  assert.deepEqual(parsed.fastestQualifiers.map(row => [row.name, row.number]), [["Haiden Deegan", "1W"]]);
  assert.deepEqual(parsed.raceWinners.map(row => [row.raceNumber, row.name, row.number]), [
    [1, "Haiden Deegan", "1W"],
    [2, "Haiden Deegan", "1W"],
    [3, "Haiden Deegan", "1W"]
  ], "Race 1/2/3 winner columns are parsed independently");
  assert.deepEqual(parsed.raceFastestLaps.map(row => [row.raceNumber, row.name, row.number]), [
    [1, "Haiden Deegan", "1W"],
    [2, "Haiden Deegan", "1W"],
    [3, "Haiden Deegan", "1W"]
  ], "Race 1/2/3 fastest-lap columns are parsed independently");

  const uploaded = await fetchOfficialResults({
    series: "SMX", division: "250", csv, csvName: "round_04_houston_2026_250sx_scoring.csv"
  });
  assert.equal(uploaded.source, "Official CSV upload");
  assert.equal(uploaded.fastestQualifier.name, "Haiden Deegan");
  assert.equal(uploaded.raceWinners.length, 3);
  assert.equal(uploaded.raceFastestLaps.length, 3);

  // Exercise the exact key mapping used by the scoring grid without needing a browser DOM.
  const app = fs.readFileSync(path.resolve(__dirname, "../app.js"), "utf8");
  const helperStart = app.indexOf("function tripleCrownCsvBonusAssignments(");
  const helperEnd = app.indexOf("\nfunction renderOfficialResultsPreview", helperStart);
  assert(helperStart >= 0 && helperEnd > helperStart, "client exposes its Triple Crown CSV bonus mapping helper");
  const context = {};
  vm.runInNewContext(`${app.slice(helperStart, helperEnd)}\nglobalThis.__test = tripleCrownCsvBonusAssignments;`, context);
  const assignments = JSON.parse(JSON.stringify(context.__test(uploaded)));
  assert.deepEqual(assignments.map(item => item.bonusKey), [
    "race1Winner", "race2Winner", "race3Winner",
    "race1FastestLap", "race2FastestLap", "race3FastestLap"
  ]);
  assert.ok(assignments.every(item => item.name === "Haiden Deegan" && item.number === "1W"));

  assert.match(app, /const tripleCrownSmxSupercross=selectedScoringSeries==="SMX"&&currentSmxEventType\(\)==="Supercross"&&\$\("scoreSmxSupercrossFormat"\)\?\.value==="Triple Crown"/);
  const qualifierRuleStart = app.indexOf("function shouldAutoSelectFastestQualifier(");
  const qualifierRuleEnd = app.indexOf("\nfunction ", qualifierRuleStart + 1);
  assert(qualifierRuleStart >= 0 && qualifierRuleEnd > qualifierRuleStart, "shared fastest-qualifier applicability rule exists");
  vm.runInNewContext(`${app.slice(qualifierRuleStart, qualifierRuleEnd)}\nglobalThis.__qualifierRule = shouldAutoSelectFastestQualifier;`, context);
  assert.equal(context.__qualifierRule("SMX", "Supercross", ""), true, "fastest qualifier auto-selection remains enabled for Triple Crown Supercross");
  assert.match(app, /for\(const assignment of tripleCrownCsvBonusAssignments\(officialImportMeta\)\)/, "race-specific bonuses are automatically checked after result rows load");

  console.log("Triple Crown CSV importer tests passed: fastest qualifier, Race 1/2/3 winners, Race 1/2/3 fastest laps, and scoring-grid bonus key mapping.");
})().catch(error => { console.error(error); process.exitCode = 1; });
