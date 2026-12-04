"use strict";

const assert = require("node:assert/strict");
const { parseCsv, fetchOfficialResults } = require("../race-results-import");

const csv = [
  "finish_position,rider_number,rider,bike,heat_win,fastest_qualifier,fastest_lap",
  "1,3,Eli Tomac,KTM,✓,,✓",
  "2,96,Hunter Lawrence,Honda,✓,✓,",
  "3,94,Ken Roczen,Suzuki,,,",
  "4,1,Cooper Webb,Yamaha,,,"
].join("\n");

(async () => {
  const parsed = parseCsv(csv, "Daytona 2026 450 SX scoring", { series: "SMX", division: "450" });
  assert.equal(parsed.rows.length, 4, "all 450 result rows should be retained");
  assert.equal(parsed.rows[0].bestLap, "", "a fastest_lap checkmark is a bonus marker, not a lap time");
  assert.deepEqual(parsed.heatWinners.map(row => [row.heatNumber, row.heatLabel, row.name, row.number]), [
    [0, "CSV heat winner", "Eli Tomac", "3"],
    [0, "CSV heat winner", "Hunter Lawrence", "96"]
  ], "heat_win flags are retained without guessing the heat number when the CSV does not include it");
  assert.deepEqual(parsed.fastestQualifiers.map(row => [row.name, row.number]), [["Hunter Lawrence", "96"]]);
  assert.deepEqual([parsed.fastestLap.name, parsed.fastestLap.number], ["Eli Tomac", "3"]);

  const uploaded = await fetchOfficialResults({
    series: "SMX", division: "450", csv, csvName: "daytona_2026_450sx_scoring.csv"
  });
  assert.equal(uploaded.source, "Official CSV upload");
  assert.equal(uploaded.fastestQualifier.name, "Hunter Lawrence");
  assert.equal(uploaded.fastestLap.name, "Eli Tomac");
  assert.equal(uploaded.heatWinners.length, 2);

  console.log("CSV bonus importer tests passed: heat_win, fastest_qualifier, fastest_lap markers and non-time lap values.");
})().catch(error => { console.error(error); process.exitCode = 1; });
