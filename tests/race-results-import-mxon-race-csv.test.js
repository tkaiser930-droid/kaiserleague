"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseCsv, fetchOfficialResults } = require("../race-results-import");

const csv = fs.readFileSync(path.join(__dirname, "fixtures", "mxon_2026_race_1_mxgp_mx2.csv"), "utf8");
const expectedNationAwards = [
  { name: "Jorge Prado", number: "28", position: 2, nationPlace: 1, bonusKey: "nationFirst", bonusLabel: "Nation 1st", bonusPoints: 10 },
  { name: "Lucas Coenen", number: "10", position: 3, nationPlace: 2, bonusKey: "nationSecond", bonusLabel: "Nation 2nd", bonusPoints: 5 },
  { name: "Guillem Farres", number: "29", position: 4, nationPlace: 1, bonusKey: "nationFirst", bonusLabel: "Nation 1st", bonusPoints: 10 },
  { name: "Roan Van De Moosdijk", number: "55", position: 9, nationPlace: 3, bonusKey: "nationThird", bonusLabel: "Nation 3rd", bonusPoints: 3 },
  { name: "Sacha Coenen", number: "11", position: 12, nationPlace: 2, bonusKey: "nationSecond", bonusLabel: "Nation 2nd", bonusPoints: 5 },
  { name: "Glenn Coldenhoff", number: "56", position: 14, nationPlace: 3, bonusKey: "nationThird", bonusLabel: "Nation 3rd", bonusPoints: 3 }
];

(async () => {
  const parsed = parseCsv(csv, "mxon_2026_race_1_mxgp_mx2.csv", {
    series: "MXON", division: "MXON MXGP", phase: "Moto 1"
  });
  assert.equal(parsed.rows.length, 40, "all 40 MXON moto riders are retained");
  assert.deepEqual(parsed.nationRaceAwards, expectedNationAwards,
    "nation_first / nation_second / nation_third markers map to the MXON moto nation bonus keys and point values");
  assert.deepEqual(parsed.fastestLap, { name: "Jorge Prado", number: "28", position: 2 },
    "fastest_lap independently identifies the rider receiving the MXON moto fastest-lap bonus");
  assert.deepEqual(parsed.nationQualifyingAwards, [], "moto nation markers are not misread as qualifying awards");

  const uploaded = await fetchOfficialResults({
    series: "MXON", division: "MXON MXGP", phase: "Moto 1",
    csv, csvName: "mxon_2026_race_1_mxgp_mx2.csv"
  });
  assert.equal(uploaded.source, "Official CSV upload");
  assert.equal(uploaded.division, "MXON MXGP");
  assert.deepEqual(uploaded.nationRaceAwards, expectedNationAwards,
    "fetchOfficialResults carries the nation race awards through to the scoring client");
  assert.equal(uploaded.fastestLap.name, "Jorge Prado");

  const app = fs.readFileSync(path.resolve(__dirname, "../app.js"), "utf8");
  const helperStart = app.indexOf("function mxonNationRaceCsvBonusAssignments(");
  const helperEnd = app.indexOf("\nfunction renderOfficialResultsPreview", helperStart);
  assert(helperStart >= 0 && helperEnd > helperStart, "client exposes the MXON nation-race assignment helper");
  const context = {};
  vm.runInNewContext(`${app.slice(helperStart, helperEnd)}\nglobalThis.__assign = mxonNationRaceCsvBonusAssignments;`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.__assign(uploaded))), expectedNationAwards.map(item => ({
    bonusKey: item.bonusKey,
    nationPlace: item.nationPlace,
    name: item.name,
    number: item.number,
    position: item.position,
    bonusLabel: item.bonusLabel,
    bonusPoints: item.bonusPoints
  })), "client assignment helper retains each MXON nation recipient and scoring key");

  for (const [key, label, points] of [
    ["nationFirst", "Nation 1st", 10],
    ["nationSecond", "Nation 2nd", 5],
    ["nationThird", "Nation 3rd", 3]
  ]) {
    assert.ok(app.includes(`["${key}","${label}",${points}]`), `${label} checkbox is present in MXON moto scoring config`);
  }
  assert.match(app, /const mxonMotoRace=selectedScoringSeries==="MXON"&&!mxonQualifyingRace/,
    "race nation awards are only applied to MXON moto scoring segments");
  assert.match(app, /for\(const assignment of mxonNationRaceCsvBonusAssignments\(officialImportMeta\)\)/,
    "imported nation race awards are matched to the rider and applied to the corresponding scoring checkbox");
  assert.match(app, /MXON nation race bonuses:/,
    "CSV preview displays the detected MXON nation race awards");

  console.log("MXON race CSV tests passed: 40 riders, Nation 1st/2nd/3rd moto bonuses, fastest lap, scoring-grid assignment and preview.");
})().catch(error => { console.error(error); process.exitCode = 1; });
