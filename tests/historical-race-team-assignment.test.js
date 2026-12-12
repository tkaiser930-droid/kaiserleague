"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "commissioner.html"), "utf8");
const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");

const start = app.indexOf("const HISTORICAL_PLATE_STATUS_FIELDS=");
const end = app.indexOf("\nfunction renderHistoricalPlateStatusControls", start);
assert(start >= 0 && end > start, "the historical race-team and number-plate update helpers exist");

const context = {
  clean: value => String(value ?? "").trim(),
  canonicalScoreSeries: value => String(value ?? "").trim() === "CAN" ? "Triple Crown Series" : String(value ?? "").trim(),
  eventRoom: value => String(value ?? "").trim(),
  plateCompetitionSeries: (_athlete, requested) => String(requested ?? "").trim(),
  isMXONDivision: value => ["MXON MXGP", "MXON MX2", "MXON Open"].includes(String(value ?? "").trim()),
  snapshotStatusEnabled: value => value === true || value === 1 || (typeof value === "string" && ["true", "1", "yes", "on"].includes(value.trim().toLowerCase())),
  mxonChampionSnapshotEnabled: record => {
    const value = record?.riderMXONChampionAtScoring ?? record?.reigningMXONChampionAtScoring ?? record?.reigningMXONChampion ?? record?.mxonChampionAtScoring;
    return value === true || value === 1 || (typeof value === "string" && ["true", "1", "yes", "on"].includes(value.trim().toLowerCase()));
  },
  mxonPlateDivision: (athlete, requested = "") => {
    const competition = String(requested || athlete?.scoringSeries || "").trim();
    if (competition && competition !== "MXON") return "";
    const candidates = [athlete?.class, athlete?.primarySeries, athlete?.division, athlete?.riderClass].map(value => String(value ?? "").trim());
    const full = candidates.find(value => ["MXON MXGP", "MXON MX2", "MXON Open"].includes(value));
    if (full) return full;
    if (competition !== "MXON") return "";
    const aliases = { MXGP: "MXON MXGP", MX2: "MXON MX2", Open: "MXON Open" };
    return candidates.map(value => aliases[value]).find(Boolean) || "";
  },
  numberPlateColors: (_manufacturer, athlete, competition) => {
    const division = String(athlete.class || "");
    if (["MXON MXGP", "MXON MX2", "MXON Open"].includes(division)) {
      return athlete.reigningMXONChampion ? ["#171717", "#F2D16B"] : division === "MXON MX2" ? ["#000000", "#FFFFFF"] : ["#FFFFFF", "#000000"];
    }
    if (athlete.pointsLeader) return ["#E60012", "#FFFFFF"];
    if (competition === "SMX" && athlete.reigningSMXChampion) return ["#6B2FB9", "#F2D16B"];
    if (competition === "Triple Crown Series" && athlete.reigningTripleCrownChampion) return ["#6B2FB9", "#F2D16B"];
    if (["MXGP", "F1", "MotoGP"].includes(competition) && athlete.reigningWorldChampion) return ["#000000", "#F2D16B"];
    if (["F1", "MotoGP"].includes(competition)) return ["#000000", "#ABCDEF"];
    return ["#FFFFFF", "#000000"];
  }
};
vm.runInNewContext(`${app.slice(start, end)}\nglobalThis.__test = updateHistoricalRaceTeamRecords;`, context);

const records = [
  {
    id: "r1-event1-moto1", riderId: "r1", riderRaceTeam: "Old Team", manufacturer: "Honda", eventKey: "event-1",
    points: 25, bonuses: ["Fastest lap"], riderNumber: "12", numberPlateBackgroundAtScoring: "#000000",
    numberPlateInkAtScoring: "#FFFFFF", riderNumberPlateBackgroundAtScoring: "#000000",
    riderNumberPlateInkAtScoring: "#FFFFFF", riderTeamColorAtScoring: "#173F78",
    riderTeamAccentAtScoring: "#D7193F", riderManufacturerColorAtScoring: "#E60012"
  },
  {
    id: "r1-event1-moto2", riderId: "r1", riderRaceTeam: "Old Team", manufacturer: "Honda", eventKey: "event-1",
    points: 22, bonuses: [], riderNumber: "12", numberPlateBackgroundAtScoring: "#000000",
    numberPlateInkAtScoring: "#FFFFFF", riderTeamColorAtScoring: "#173F78",
    riderTeamAccentAtScoring: "#D7193F", riderManufacturerColorAtScoring: "#E60012"
  },
  {
    id: "r1-event2", riderId: "r1", riderRaceTeam: "Second Team", manufacturer: "Yamaha", eventKey: "event-2",
    points: 20, riderNumber: "12", numberPlateBackgroundAtScoring: "#000000", numberPlateInkAtScoring: "#FFFFFF"
  },
  {
    id: "r2-event1", riderId: "r2", riderRaceTeam: "Other Rider Team", manufacturer: "KTM", eventKey: "event-1",
    points: 18, riderNumber: "18", numberPlateBackgroundAtScoring: "#FFFFFF", numberPlateInkAtScoring: "#000000"
  },
  {
    id: "r1-event3-already", riderId: "r1", riderRaceTeam: "New Team", manufacturer: "Kawasaki", eventKey: "event-3",
    points: 15, riderNumber: "12", riderNumberPlateBackgroundAtScoring: "#000000"
  }
];

const result = context.__test(
  records,
  record => record.riderId === "r1",
  record => record.eventKey === "event-1" || record.eventKey === "event-3",
  "New Team",
  "Kawasaki",
  record => record.eventKey
);

assert.equal(result.updatedRecords, 2, "only the two selected athlete records with a different team are changed");
assert.equal(result.updatedEvents, 1, "only one selected event actually needed a team correction");
assert.equal(result.records[0].riderRaceTeam, "New Team");
assert.equal(result.records[1].riderRaceTeam, "New Team");
assert.equal(result.records[0].manufacturer, "Kawasaki", "manufacturer is updated alongside race team");
assert.equal(result.records[1].manufacturer, "Kawasaki", "all selected sessions receive both requested attribution values");
assert.deepEqual(result.records[2], records[2], "the same rider's unselected event is untouched");
assert.deepEqual(result.records[3], records[3], "another athlete's record is untouched");
assert.deepEqual(result.records[4], records[4], "a selected event that already has the requested team remains unchanged");

for (const index of [0, 1]) {
  const before = records[index];
  const after = result.records[index];
  for (const key of Object.keys(before)) {
    if (key === "riderRaceTeam" || key === "manufacturer") continue;
    assert.deepEqual(after[key], before[key], `only race team and manufacturer may change; ${key} must be preserved`);
  }
}

for (const id of [
  "historicalRaceTeamTool", "historicalRaceTeamAthlete", "historicalRaceTeamName",
  "historicalRaceTeamRemove",
  "historicalRaceTeamEvents", "historicalRaceManufacturer", "historicalRaceManufacturerOptions", "historicalRaceNumber",
  "historicalRaceTeamSelectAll", "historicalRaceTeamClearSelection",
  "historicalRaceTeamApply", "historicalRaceTeamMessage"
]) assert.match(html, new RegExp(`id=["']${id}["']`), `missing historical race-team control ${id}`);

assert.match(app, /if\(year>=active\).*Event-specific corrections are available only in archived seasons/s, "the correction action is restricted to archived years");
assert.match(app, /renderHistoricalRaceTeamTool\(records\)/, "the historical correction controls render from the selected archive scoring ledger");
assert.match(app, /await persistHistoricalScoreCorrections\(preview\.records,preview\.changedRecords\)/, "historical team corrections save only changed rows through the GitHub patch endpoint");
assert.match(app, /const clearRaceTeam=removeRaceTeam===true/, "the correction supports an explicit race-team removal action");
assert.match(app, /updated\.riderRaceTeam=clearRaceTeam\?"":requestedRaceTeam/, "the correction can clear race-team attribution without changing other fields");
assert.match(app, /removeRaceTeam\?"REMOVE existing attribution"/, "the confirmation clearly identifies race-team removal");
assert.match(app, /if\(manufacturerChanged\)updated\.manufacturer=requestedManufacturer/, "the correction writes manufacturer attribution only when requested");
assert.match(app, /if\(numberChanged\)updated\.riderNumber=requestedRiderNumber/, "the correction writes rider number only when requested");
assert.match(html, /Leave blank to keep current race team/, "blank race-team input explicitly means no change");
assert.match(html, /Remove the existing race-team attribution from the selected events/, "the archive correction exposes an explicit race-team removal checkbox");
assert.match(html, /Leave blank to keep current manufacturer/, "blank manufacturer input explicitly means no change");
assert.match(html, /Leave blank to keep current number/, "blank rider-number input explicitly means no change");
assert.match(app, /Existing number-plate background, ink, and team\/manufacturer color snapshots will remain unchanged/s, "attribution-only changes preserve existing plate and branding snapshots");
assert.match(html, /historicalPlateStatusEnable/, "the historical correction has a separate enable control for plate checkmarks");
for (const id of ["historicalPlatePointsLeader", "historicalPlateSMXChampion", "historicalPlateTripleCrownChampion", "historicalPlateWorldChampion", "historicalPlateMXONChampion"]) {
  assert.match(html, new RegExp(`id=["']${id}["']`), `missing plate checkmark control ${id}`);
}
assert.match(app, /riderNumberPlateBackgroundAtScoring=colors\[0\]/, "an explicit plate-status correction recalculates the archived plate background");
assert.match(app, /riderNumberPlateInkAtScoring=colors\[1\]/, "an explicit plate-status correction recalculates the archived plate ink");

const manufacturerOnly = context.__test(
  records,
  record => record.riderId === "r1",
  record => record.eventKey === "event-1",
  "",
  "Suzuki",
  record => record.eventKey
);
assert.equal(manufacturerOnly.records[0].manufacturer, "Suzuki", "manufacturer-only correction works");
assert.equal(manufacturerOnly.records[0].riderRaceTeam, records[0].riderRaceTeam, "blank race-team input preserves the current race team");
assert.equal(manufacturerOnly.records[2], records[2], "manufacturer-only change does not affect unselected events");
const raceTeamOnly = context.__test(
  records,
  record => record.riderId === "r1",
  record => record.eventKey === "event-1",
  "New Team",
  "",
  record => record.eventKey
);
assert.equal(raceTeamOnly.records[0].riderRaceTeam, "New Team", "race-team-only correction works");
assert.equal(raceTeamOnly.records[0].manufacturer, records[0].manufacturer, "blank manufacturer input preserves the current manufacturer");

const removedRaceTeam = context.__test(
  records,
  record => record.riderId === "r1",
  record => record.eventKey === "event-1",
  "",
  "",
  record => record.eventKey,
  "",
  {},
  true
);
assert.equal(removedRaceTeam.updatedRecords, 2, "explicit removal clears all selected scored sessions for the athlete");
assert.equal(removedRaceTeam.records[0].riderRaceTeam, "", "race-team removal stores an empty attribution");
assert.equal(removedRaceTeam.records[1].riderRaceTeam, "", "race-team removal clears each selected session");
assert.equal(removedRaceTeam.records[2], records[2], "race-team removal leaves unselected events unchanged");
assert.equal(removedRaceTeam.records[3], records[3], "race-team removal leaves other athletes unchanged");
for (const index of [0, 1]) {
  for (const key of Object.keys(records[index])) {
    if (key === "riderRaceTeam") continue;
    assert.deepEqual(removedRaceTeam.records[index][key], records[index][key], `race-team removal preserves ${key}`);
  }
}

const removedLegacyRaceTeam = context.__test(
  [{ id: "legacy", riderId: "r1", raceTeam: "Legacy Team", points: 5, eventKey: "event-legacy" }],
  record => record.riderId === "r1",
  () => true,
  "",
  "",
  record => record.eventKey,
  "",
  {},
  true
);
assert.equal(removedLegacyRaceTeam.records[0].raceTeam, "", "removal also clears the legacy raceTeam alias to prevent fallback display");
assert.equal(removedLegacyRaceTeam.records[0].riderRaceTeam, "", "legacy records gain an explicit empty riderRaceTeam value");

const removedAndManufacturerUpdated = context.__test(
  records,
  record => record.riderId === "r1",
  record => record.eventKey === "event-1",
  "",
  "Suzuki",
  record => record.eventKey,
  "",
  {},
  true
);
assert.equal(removedAndManufacturerUpdated.records[0].riderRaceTeam, "", "race-team removal can be combined with another correction");
assert.equal(removedAndManufacturerUpdated.records[0].manufacturer, "Suzuki", "manufacturer correction still works alongside race-team removal");
assert.equal(removedAndManufacturerUpdated.records[0].riderTeamColorAtScoring, records[0].riderTeamColorAtScoring, "race-team removal preserves saved team-color snapshots");

const combinedWithNumber = context.__test(
  records,
  record => record.riderId === "r1",
  record => record.eventKey === "event-1",
  "New Team",
  "Kawasaki",
  record => record.eventKey,
  "7"
);
assert.equal(combinedWithNumber.records[0].riderNumber, "7", "rider number can be corrected alongside race team and manufacturer");
assert.equal(combinedWithNumber.records[1].riderNumber, "7", "all selected event sessions receive the new rider number");
assert.equal(combinedWithNumber.records[0].riderNumberPlateBackgroundAtScoring, records[0].riderNumberPlateBackgroundAtScoring, "rider-number correction preserves the saved plate background");
assert.equal(combinedWithNumber.records[0].riderNumberPlateInkAtScoring, records[0].riderNumberPlateInkAtScoring, "rider-number correction preserves the saved plate ink");
assert.equal(combinedWithNumber.records[0].riderTeamColorAtScoring, records[0].riderTeamColorAtScoring, "rider-number correction preserves saved team colors");
const numberOnly = context.__test(
  records,
  record => record.riderId === "r1",
  record => record.eventKey === "event-1",
  "",
  "",
  record => record.eventKey,
  "9"
);
assert.equal(numberOnly.records[0].riderNumber, "9", "rider-number-only correction works");
assert.equal(numberOnly.records[0].riderRaceTeam, records[0].riderRaceTeam, "number-only correction preserves race team");
assert.equal(numberOnly.records[0].manufacturer, records[0].manufacturer, "number-only correction preserves manufacturer");

const plateRecords = [
  { id: "smx", riderId: "r1", series: "SMX", division: "450", eventKey: "smx-event", riderRaceTeam: "Team A", manufacturer: "Honda", riderNumber: "12", points: 25, bonuses: ["Fastest lap"], riderPointsLeaderAtScoring: false, riderSMXChampionAtScoring: false, riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false, riderMXONChampionAtScoring: false, riderNumberPlateBackgroundAtScoring: "#FFFFFF", riderNumberPlateInkAtScoring: "#000000", riderTeamColorAtScoring: "#123456", riderTeamAccentAtScoring: "#654321", riderManufacturerColorAtScoring: "#AABBCC" },
  { id: "tcs", riderId: "r1", series: "Triple Crown Series", division: "CAN 450", eventKey: "tcs-event", riderRaceTeam: "Team B", manufacturer: "KTM", riderNumber: "12", points: 22, riderPointsLeaderAtScoring: false, riderSMXChampionAtScoring: false, riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false, riderMXONChampionAtScoring: false, riderNumberPlateBackgroundAtScoring: "#FFFFFF", riderNumberPlateInkAtScoring: "#000000", riderTeamColorAtScoring: "#234567", riderManufacturerColorAtScoring: "#BBCDAA" },
  { id: "world", riderId: "r1", series: "MXGP", division: "MXGP", eventKey: "world-event", riderRaceTeam: "Team C", manufacturer: "KTM", riderNumber: "12", points: 20, riderPointsLeaderAtScoring: false, riderSMXChampionAtScoring: false, riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false, riderMXONChampionAtScoring: false, riderNumberPlateBackgroundAtScoring: "#FFFFFF", riderNumberPlateInkAtScoring: "#000000", riderTeamColorAtScoring: "#345678", riderManufacturerColorAtScoring: "#CCDDEE" },
  { id: "mxon", riderId: "r1", series: "MXON", division: "MXON MX2", eventKey: "mxon-event", riderRaceTeam: "Team D", manufacturer: "KTM", riderNumber: "12", points: 18, riderPointsLeaderAtScoring: false, riderSMXChampionAtScoring: false, riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false, riderMXONChampionAtScoring: false, riderNumberPlateBackgroundAtScoring: "#000000", riderNumberPlateInkAtScoring: "#FFFFFF", riderTeamColorAtScoring: "#456789", riderManufacturerColorAtScoring: "#DDEEFF" }
];
const plateCorrected = context.__test(
  plateRecords,
  record => record.riderId === "r1",
  () => true,
  "", "", record => record.eventKey, "",
  { reigningSMXChampion: true, reigningTripleCrownChampion: true, reigningWorldChampion: true, reigningMXONChampion: true }
);
assert.equal(plateCorrected.updatedRecords, 4, "plate status correction applies across all selected events");
assert.equal(plateCorrected.records[0].riderSMXChampionAtScoring, true, "SMX champion checkmark is recorded for SMX events");
assert.equal(plateCorrected.records[0].riderTripleCrownChampionAtScoring, false, "TCS champion checkmark cannot leak into SMX records");
assert.equal(plateCorrected.records[0].riderWorldChampionAtScoring, false, "World champion checkmark cannot leak into SMX records");
assert.equal(plateCorrected.records[0].riderMXONChampionAtScoring, false, "MXON champion checkmark cannot leak into SMX records");
assert.equal(plateCorrected.records[0].riderNumberPlateBackgroundAtScoring, "#6B2FB9", "SMX champion checkbox regenerates the purple plate background");
assert.equal(plateCorrected.records[1].riderTripleCrownChampionAtScoring, true, "Triple Crown champion checkmark is scoped to Triple Crown events");
assert.equal(plateCorrected.records[1].riderSMXChampionAtScoring, false, "SMX champion checkmark is cleared from non-SMX records");
assert.equal(plateCorrected.records[1].riderNumberPlateInkAtScoring, "#F2D16B", "Triple Crown champion checkbox regenerates gold number ink");
assert.equal(plateCorrected.records[2].riderWorldChampionAtScoring, true, "World champion checkmark applies to MXGP");
assert.equal(plateCorrected.records[2].riderNumberPlateBackgroundAtScoring, "#000000", "World champion checkbox regenerates black plate background");
assert.equal(plateCorrected.records[3].riderMXONChampionAtScoring, true, "MXON champion checkmark applies to an MXON division");
assert.equal(plateCorrected.records[3].riderNumberPlateBackgroundAtScoring, "#171717", "MXON champion checkbox regenerates the MXON champion snapshot backing color");
const shortDivisionMxon = context.__test(
  [{ id: "mxon-short", riderId: "r1", series: "MXON", division: "MXGP", eventKey: "mxon-short-event", riderMXONChampionAtScoring: false, riderNumber: "5", manufacturer: "KTM" }],
  record => record.riderId === "r1",
  () => true,
  "", "", record => record.eventKey, "",
  { reigningMXONChampion: true }
);
assert.equal(shortDivisionMxon.records[0].riderMXONChampionAtScoring, true, "MXON champion correction recognizes legacy short-form MXGP divisions under the MXON competition");
for (let index = 0; index < plateRecords.length; index++) {
  for (const key of ["points", "bonuses", "riderNumber", "riderTeamColorAtScoring", "riderTeamAccentAtScoring", "riderManufacturerColorAtScoring"]) {
    assert.deepEqual(plateCorrected.records[index][key], plateRecords[index][key], `${key} is preserved when correcting number-plate checkmarks`);
  }
}
const pointsLeaderCorrected = context.__test(
  plateRecords,
  record => record.riderId === "r1",
  record => record.eventKey === "smx-event",
  "", "", record => record.eventKey, "", { pointsLeader: true }
);
assert.equal(pointsLeaderCorrected.records[0].riderPointsLeaderAtScoring, true, "points leader checkmark is added to selected historic records");
assert.equal(pointsLeaderCorrected.records[0].riderNumberPlateBackgroundAtScoring, "#E60012", "points leader checkmark regenerates the red plate");
assert.equal(pointsLeaderCorrected.records[1], plateRecords[1], "unselected events are untouched by number-plate correction");
const clearedChampion = context.__test(
  [plateCorrected.records[0]],
  record => record.riderId === "r1",
  () => true,
  "", "", record => record.eventKey, "", { reigningSMXChampion: false }
);
assert.equal(clearedChampion.records[0].riderSMXChampionAtScoring, false, "an existing champion checkmark can be cleared");
assert.equal(clearedChampion.records[0].riderNumberPlateBackgroundAtScoring, "#FFFFFF", "clearing a champion checkmark restores the standard class plate");

assert.match(css, /\.historical-race-team-events\s*\{/, "the event selector has dedicated scrollable styling");
assert.match(css, /historical-race-team-controls\{margin-top:8px;grid-template-columns:repeat\(4/, "the four historical attribution controls align in one desktop row");
assert.match(css, /historical-plate-status-options/, "number-plate status checkboxes have dedicated responsive styling");

console.log("Historical attribution and number-plate correction tests passed: archived-event scoping, race-team/manufacturer/number updates, explicit status checkbox updates, series-scoped champion flags, plate-color regeneration, and preservation of points, bonuses, and separate team/manufacturer color snapshots.");
