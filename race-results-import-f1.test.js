"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  F1_RESULTS_ARCHIVE,
  hostIsAllowed,
  isF1ArchiveLandingUrl,
  isF1EventResultUrl,
  parseHtml,
  parseCsv,
  fetchOfficialResults
} = require("../race-results-import");

const archiveUrl = "https://www.formula1.com/en/results/2026/races";
const gpUrl = "https://www.formula1.com/en/results/2026/races/1284/miami/race-result";
const sprintUrl = "https://www.formula1.com/en/results/2026/races/1284/miami/sprint-results";
const qualifyingUrl = "https://www.formula1.com/en/results/2026/races/1284/miami/qualifying";
const sprintQualifyingUrl = "https://www.formula1.com/en/results/2026/races/1284/miami/sprint-qualifying";
const fastestUrl = "https://www.formula1.com/en/results/2026/races/1284/miami/fastest-laps";

const archivePage = `<!doctype html><html><head><title>2026 Race Results</title></head><body>
<h1>2026 RACE RESULTS</h1>
<table><thead><tr><th>Grand Prix</th><th>Date</th><th>Winner</th><th>Team</th></tr></thead><tbody>
<tr><td><a href="/en/results/2026/races/1279/australia/race-result">Australia</a></td><td>08 Mar</td><td>George Russell</td><td>Mercedes</td></tr>
<tr><td><a href="/en/results/2026/races/1284/miami/race-result">Miami</a></td><td>03 May</td><td>Kimi Antonelli</td><td>Mercedes</td></tr>
</tbody></table></body></html>`;

const eventPageShell = `<nav><a href="/en/results/2026/races/1284/miami/sprint-results">Sprint</a><a href="/en/results/2026/races/1284/miami/race-result">Race Result</a></nav>`;

function f1ResultPage(session, rows) {
  const data = rows.map(row => `<tr><td>${row[0]}</td><td>${row[1]}</td><td><a href="#"><img alt="${row[2]}" src="/driver.png"></a> ${row[2]} ${row[3] || ""}</td><td>${row[4]}</td><td>19</td><td>${row[5] || "+1.234s"}</td><td>${row[6] || 0}</td></tr>`).join("");
  return `<!doctype html><html><head><title>Formula 1 Miami Grand Prix 2026 - ${session}</title></head><body>
  <h1>FORMULA 1 CRYPTO.COM MIAMI GRAND PRIX 2026 - ${session.toUpperCase()}</h1>
  <table><thead><tr><th>Pos.</th><th>No.</th><th>Driver</th><th>Team</th><th>Laps</th><th>Time / Retired</th><th>Pts.</th></tr></thead><tbody>${data}</tbody></table>
  </body></html>`;
}

const gpPage = f1ResultPage("Race Result", [
  [1, 1, "Lando Norris", "NOR", "McLaren", "1:33:19.273", 25],
  [2, 81, "Oscar Piastri", "PIA", "McLaren", "+3.766s", 18],
  [3, 12, "Kimi Antonelli", "ANT", "Mercedes", "+6.251s", 15],
  ["NC", 27, "Nico Hulkenberg", "HUL", "Audi", "DNF", 0]
]).replace("</body></html>", `${eventPageShell}</body></html>`);
const sprintPage = f1ResultPage("Sprint", [
  [1, 1, "Lando Norris", "NOR", "McLaren", "29:15.045", 8],
  [2, 81, "Oscar Piastri", "PIA", "McLaren", "+3.766s", 7],
  [3, 16, "Charles Leclerc", "LEC", "Ferrari", "+6.251s", 6]
]);
function f1QualifyingPage(session, rows) {
  const data = rows.map(row => `<tr><td>${row[0]}</td><td>${row[1]}</td><td><a href="#"><img alt="${row[2]}" src="/driver.png"></a> ${row[2]} ${row[3] || ""}</td><td>${row[4]}</td><td>${row[5] || "1:30.000"}</td><td>${row[6] || "1:29.000"}</td><td>${row[7] || "1:28.000"}</td><td>19</td></tr>`).join("");
  return `<!doctype html><html><head><title>Formula 1 Miami Grand Prix 2026 - ${session}</title></head><body>
  <h1>FORMULA 1 CRYPTO.COM MIAMI GRAND PRIX 2026 - ${session.toUpperCase()}</h1>
  <table><thead><tr><th>Pos.</th><th>No.</th><th>Driver</th><th>Team</th><th>Q1</th><th>Q2</th><th>Q3</th><th>Laps</th></tr></thead><tbody>${data}</tbody></table>
  </body></html>`;
}
const qualifyingPage = f1QualifyingPage("Qualifying", [
  [1, 1, "Lando Norris", "NOR", "McLaren", "1:28.000", "1:27.500", "1:27.100"],
  [2, 81, "Oscar Piastri", "PIA", "McLaren", "1:28.200", "1:27.700", "1:27.300"]
]);
const sprintQualifyingPage = f1QualifyingPage("Sprint Qualifying", [
  [1, 81, "Oscar Piastri", "PIA", "McLaren", "1:28.000", "1:27.500", "1:27.100"],
  [2, 1, "Lando Norris", "NOR", "McLaren", "1:28.200", "1:27.700", "1:27.300"]
]);
const fastestLapsPage = `<!doctype html><html><head><title>Formula 1 Miami Grand Prix 2026 - Fastest Laps</title></head><body>
<h1>FORMULA 1 CRYPTO.COM MIAMI GRAND PRIX 2026 - FASTEST LAPS</h1>
<table><thead><tr><th>Pos.</th><th>No.</th><th>Driver</th><th>Team</th><th>Lap</th><th>Time of Day</th><th>Time</th><th>Avg. Speed</th></tr></thead><tbody>
<tr><td>1</td><td>1</td><td><a><img alt="Lando Norris" src="/driver.png"></a> Lando Norris NOR</td><td>McLaren</td><td>35</td><td>14:03:29</td><td>1:31.869</td><td>212.075</td></tr>
<tr><td>2</td><td>81</td><td><a><img alt="Oscar Piastri" src="/driver.png"></a> Oscar Piastri PIA</td><td>McLaren</td><td>30</td><td>13:56:02</td><td>1:31.949</td><td>211.891</td></tr>
</tbody></table></body></html>`;

async function withMockFetch(map, callback) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async input => {
    const url = String(input);
    calls.push(url);
    if (!(url in map)) throw new Error(`Unexpected fetch: ${url}`);
    return new Response(map[url], { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  };
  try { return await callback(calls); }
  finally { global.fetch = original; }
}

(async () => {
  assert.equal(F1_RESULTS_ARCHIVE, "https://www.formula1.com/en/results");
  assert.equal(hostIsAllowed("www.formula1.com", "F1"), true);
  assert.equal(hostIsAllowed("formula1.com", "F1"), true);
  assert.equal(hostIsAllowed("example.com", "F1"), false);
  assert.equal(isF1ArchiveLandingUrl(new URL("https://www.formula1.com/en/results")), true);
  assert.equal(isF1ArchiveLandingUrl(new URL(archiveUrl)), true);
  assert.equal(isF1EventResultUrl(new URL(gpUrl)), true);
  assert.equal(isF1EventResultUrl(new URL(sprintUrl)), true);
  assert.equal(isF1EventResultUrl(new URL(qualifyingUrl)), true);
  assert.equal(isF1EventResultUrl(new URL(sprintQualifyingUrl)), true);

  // Regression fixture from the 2025 Australian Grand Prix CSV export. Its
  // exact headers use driver_number and race-prefixed bonus marker columns.
  const australiaCsv = fs.readFileSync(path.join(__dirname, "fixtures", "australia-2025-f1-grand-prix-scoring.csv"), "utf8");
  const australiaCsvParsed = parseCsv(australiaCsv, "Round 1 Australia 2025 F1 Grand Prix", { series: "F1" });
  assert.equal(australiaCsvParsed.rows.length, 20, "all 20 Australian GP drivers, including NC drivers, remain in source order");
  assert.equal(australiaCsvParsed.rows.every(row => /^\d+$/.test(row.number)), true, "the driver number is populated for every classified and NC row");
  assert.equal(new Set(australiaCsvParsed.rows.map(row => row.number)).size, 20, "all 20 distinct driver numbers are retained");
  assert.deepEqual(australiaCsvParsed.rows.slice(0, 4).map(row => [row.displayPosition, row.number, row.name, row.team]), [
    ["1", "4", "Lando Norris", "McLaren"],
    ["2", "1", "Max Verstappen", "Red Bull Racing"],
    ["3", "63", "George Russell", "Mercedes"],
    ["4", "12", "Kimi Antonelli", "Mercedes"]
  ], "driver_number imports the actual F1 driver number for every row");
  assert.deepEqual(australiaCsvParsed.fastestQualifiers.map(row => [row.name, row.number]), [["Lando Norris", "4"]], "race_fastest_qualifier identifies the correct driver and number");
  assert.deepEqual([australiaCsvParsed.fastestLap.name, australiaCsvParsed.fastestLap.number], ["Lando Norris", "4"], "race_fastest_lap identifies the correct driver and number");
  assert.equal(australiaCsvParsed.rows[0].bestLap, "", "a checked race_fastest_lap marker is not treated as a lap time");
  const australiaCsvImport = await fetchOfficialResults({
    series: "F1", phase: "Grand Prix", csv: australiaCsv, csvName: "round_01_australia_2025_f1_grand_prix_scoring.csv"
  });
  assert.equal(australiaCsvImport.source, "Official CSV upload");
  assert.equal(australiaCsvImport.rows.length, 20);
  assert.deepEqual([australiaCsvImport.fastestQualifier.name, australiaCsvImport.fastestQualifier.number], ["Lando Norris", "4"]);
  assert.deepEqual([australiaCsvImport.fastestLap.name, australiaCsvImport.fastestLap.number], ["Lando Norris", "4"]);

  // Regression fixture from the supplied 2025 Chinese GP Sprint CSV. Sprint
  // bonus markers use sprint_fastest_qualifier and sprint_fastest_lap and must
  // only populate the Sprint scoring session.
  const chinaSprintCsv = fs.readFileSync(path.join(__dirname, "fixtures", "china-2025-f1-sprint-scoring.csv"), "utf8");
  const chinaSprintParsed = parseCsv(chinaSprintCsv, "Round 2 China 2025 F1 Sprint", { series: "F1", phase: "Sprint" });
  assert.equal(chinaSprintParsed.rows.length, 20, "all 20 China Sprint drivers are imported");
  assert.equal(chinaSprintParsed.rows.every(row => /^\d+$/.test(row.number)), true, "all Sprint driver numbers are retained");
  assert.equal(new Set(chinaSprintParsed.rows.map(row => row.number)).size, 20, "all 20 Sprint driver numbers remain distinct");
  assert.deepEqual(chinaSprintParsed.rows.slice(0, 4).map(row => [row.displayPosition, row.number, row.name, row.team]), [
    ["1", "44", "Lewis Hamilton", "Ferrari"],
    ["2", "81", "Oscar Piastri", "McLaren"],
    ["3", "1", "Max Verstappen", "Red Bull Racing"],
    ["4", "63", "George Russell", "Mercedes"]
  ], "Sprint positions, driver numbers and teams are imported from the selected CSV");
  assert.deepEqual(chinaSprintParsed.fastestQualifiers.map(row => [row.name, row.number]), [["Lewis Hamilton", "44"]], "sprint_fastest_qualifier identifies the correct Sprint qualifier and number");
  assert.deepEqual([chinaSprintParsed.fastestLap.name, chinaSprintParsed.fastestLap.number], ["Lewis Hamilton", "44"], "sprint_fastest_lap identifies the correct Sprint fastest-lap driver and number");
  assert.equal(chinaSprintParsed.fastestQualifierSessionTitle, "Sprint Qualifying");
  assert.equal(chinaSprintParsed.rows[0].bestLap, "", "a checked Sprint fastest-lap marker is not treated as a lap time");
  const chinaSprintGrandPrixPhase = parseCsv(chinaSprintCsv, "Round 2 China 2025 F1 Sprint", { series: "F1", phase: "Grand Prix" });
  assert.equal(chinaSprintGrandPrixPhase.fastestQualifier, null, "Sprint qualifier marker does not leak into Grand Prix scoring");
  assert.equal(chinaSprintGrandPrixPhase.fastestLap, null, "Sprint fastest-lap marker does not leak into Grand Prix scoring");
  const chinaSprintImport = await fetchOfficialResults({
    series: "F1", phase: "Sprint", csv: chinaSprintCsv, csvName: "round_02_china_2025_f1_sprint_scoring.csv"
  });
  assert.equal(chinaSprintImport.source, "Official CSV upload");
  assert.equal(chinaSprintImport.sessionTitle, "Sprint");
  assert.equal(chinaSprintImport.rows.length, 20);
  assert.deepEqual([chinaSprintImport.fastestQualifier.name, chinaSprintImport.fastestQualifier.number], ["Lewis Hamilton", "44"]);
  assert.deepEqual([chinaSprintImport.fastestLap.name, chinaSprintImport.fastestLap.number], ["Lewis Hamilton", "44"]);

  const directParsed = parseHtml(gpPage, "Official Formula 1 Race Result", { series: "F1", url: gpUrl });
  assert.deepEqual(directParsed.rows.map(row => [row.position, row.displayPosition, row.number, row.name]), [
    [1, "1", "1", "Lando Norris"], [2, "2", "81", "Oscar Piastri"], [3, "3", "12", "Kimi Antonelli"], [4, "NC", "27", "Nico Hulkenberg"]
  ]);
  assert.equal(directParsed.rows[0].team, "McLaren");
  assert.equal(directParsed.rows[3].status, "NC");
  assert.equal(directParsed.rows[3].sourceOrder, 3);
  const multipleNc = parseHtml(f1ResultPage("Race Result", [
    [1, 1, "Lando Norris", "NOR", "McLaren", "1:33:19.273", 25],
    ["NC", 27, "Nico Hulkenberg", "HUL", "Audi", "DNF", 0],
    ["NC", 11, "Sergio Perez", "PER", "Cadillac", "DNF", 0]
  ]), "F1 NC order", { series: "F1" });
  assert.deepEqual(multipleNc.rows.filter(row => row.status === "NC").map(row => [row.position, row.name]), [[2, "Nico Hulkenberg"], [3, "Sergio Perez"]], "NC drivers receive sequential positions in their official displayed order");

  const sprintImport = await withMockFetch({ [archiveUrl]: archivePage, [gpUrl]: gpPage, [sprintUrl]: sprintPage, [sprintQualifyingUrl]: sprintQualifyingPage }, async calls => {
    const result = await fetchOfficialResults({
      url: F1_RESULTS_ARCHIVE,
      series: "F1",
      event: "Miami Grand Prix",
      eventDate: "2026-05-03",
      phase: "Sprint"
    });
    assert.deepEqual(calls, [archiveUrl, gpUrl, sprintUrl, sprintQualifyingUrl]);
    return result;
  });
  assert.equal(sprintImport.sessionTitle, "Sprint");
  assert.equal(sprintImport.eventTitle, "FORMULA 1 CRYPTO.COM MIAMI GRAND PRIX 2026 - RACE RESULT");
  assert.deepEqual(sprintImport.rows.map(row => row.position), [1, 2, 3]);
  assert.equal(sprintImport.rows[0].name, "Lando Norris");
  assert.equal(sprintImport.fastestLap, null, "Sprint imports must not use the event-wide Grand Prix fastest-laps table");
  assert.equal(sprintImport.fastestQualifier.name, "Oscar Piastri", "Sprint sessions use Sprint Qualifying, not Grand Prix Qualifying");
  assert.equal(sprintImport.fastestQualifierSessionTitle, "Sprint Qualifying");
  assert.equal(sprintImport.fastestQualifier.sourceUrl, sprintQualifyingUrl);

  const gpImport = await withMockFetch({ [archiveUrl]: archivePage, [gpUrl]: gpPage, [qualifyingUrl]: qualifyingPage, [fastestUrl]: fastestLapsPage }, async calls => {
    const result = await fetchOfficialResults({
      url: F1_RESULTS_ARCHIVE,
      series: "F1",
      event: "Miami Grand Prix",
      eventDate: "2026-05-03",
      phase: "Grand Prix"
    });
    assert.deepEqual(calls, [archiveUrl, gpUrl, qualifyingUrl, fastestUrl]);
    return result;
  });
  assert.equal(gpImport.sessionTitle, "Grand Prix");
  assert.equal(gpImport.rows[0].name, "Lando Norris");
  assert.equal(gpImport.fastestLap.name, "Lando Norris");
  assert.equal(gpImport.fastestLap.number, "1");
  assert.equal(gpImport.fastestQualifier.name, "Lando Norris");
  assert.equal(gpImport.fastestQualifierSessionTitle, "Qualifying");

  // A direct Sprint URL still obeys the selected scoring tab; Grand Prix selection resolves to Race Result.
  await withMockFetch({ [gpUrl]: gpPage, [qualifyingUrl]: qualifyingPage, [fastestUrl]: fastestLapsPage }, async calls => {
    const result = await fetchOfficialResults({ url: sprintUrl, series: "F1", phase: "Grand Prix" });
    assert.equal(result.sessionTitle, "Grand Prix");
    assert.equal(result.rows[0].name, "Lando Norris");
    assert.deepEqual(calls, [gpUrl, qualifyingUrl, fastestUrl]);
  });

  const nonSprintEvent = `<!doctype html><html><body><h1>British Grand Prix 2026</h1><a href="/en/results/2026/races/1290/great-britain/race-result">Race Result</a></body></html>`;
  await withMockFetch({ ["https://www.formula1.com/en/results/2026/races/1290/great-britain/race-result"]: nonSprintEvent }, async () => {
    await assert.rejects(
      () => fetchOfficialResults({ url: "https://www.formula1.com/en/results/2026/races/1290/great-britain/race-result", series: "F1", phase: "Sprint" }),
      /does not provide.*Sprint|may not be a Sprint weekend/i
    );
  });

  // Direct qualifying and sprint-qualifying URLs are accepted but the selected scoring phase still chooses the matching source.
  await withMockFetch({ [gpUrl]: gpPage, [sprintUrl]: sprintPage, [sprintQualifyingUrl]: sprintQualifyingPage }, async calls => {
    const result = await fetchOfficialResults({ url: qualifyingUrl, series: "F1", phase: "Sprint" });
    assert.equal(result.sessionTitle, "Sprint");
    assert.equal(result.fastestQualifier.name, "Oscar Piastri");
    assert.deepEqual(calls, [gpUrl, sprintUrl, sprintQualifyingUrl]);
  });

  console.log("F1 importer tests passed: Grand Prix and Sprint CSV driver numbers with phase-specific fastest-qualifier/fastest-lap markers, NC retention and source order, archive event/date matching, Grand Prix and Sprint routing, separate Qualifying/Sprint Qualifying fastest-qualifier lookups, fastest-lap page mapping, direct session URL enforcement, and non-Sprint weekend validation.");
})().catch(error => { console.error(error); process.exitCode = 1; });
