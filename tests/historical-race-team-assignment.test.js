"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "commissioner.html"), "utf8");
const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");

const start = app.indexOf("function updateHistoricalRaceTeamRecords(");
const end = app.indexOf("\nfunction renderHistoricalRaceTeamTool", start);
assert(start >= 0 && end > start, "the historical race-team update helper exists");

const context = {
  clean: value => String(value ?? "").trim()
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
  "historicalRaceTeamEvents", "historicalRaceManufacturer", "historicalRaceManufacturerOptions", "historicalRaceNumber",
  "historicalRaceTeamSelectAll", "historicalRaceTeamClearSelection",
  "historicalRaceTeamApply", "historicalRaceTeamMessage"
]) assert.match(html, new RegExp(`id=["']${id}["']`), `missing historical race-team control ${id}`);

assert.match(app, /if\(year>=active\).*Event-specific corrections are available only in archived seasons/s, "the correction action is restricted to archived years");
assert.match(app, /renderHistoricalRaceTeamTool\(records\)/, "the historical correction controls render from the selected archive scoring ledger");
assert.match(app, /await persistScoringResults\(preview\.records\)/, "historical team corrections wait for the existing GitHub save confirmation");
assert.match(app, /if\(teamChanged\)updated\.riderRaceTeam=requestedRaceTeam/, "the correction writes race-team attribution only when requested");
assert.match(app, /if\(manufacturerChanged\)updated\.manufacturer=requestedManufacturer/, "the correction writes manufacturer attribution only when requested");
assert.match(app, /if\(numberChanged\)updated\.riderNumber=requestedRiderNumber/, "the correction writes rider number only when requested");
assert.match(html, /Leave blank to keep current race team/, "blank race-team input explicitly means no change");
assert.match(html, /Leave blank to keep current manufacturer/, "blank manufacturer input explicitly means no change");
assert.match(html, /Leave blank to keep current number/, "blank rider-number input explicitly means no change");
assert.match(app, /number-plate colors, and saved team-color snapshots will remain unchanged/s, "the confirmation explains that scoring color snapshots are preserved");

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

assert.match(css, /\.historical-race-team-events\s*\{/, "the event selector has dedicated scrollable styling");
assert.match(css, /historical-race-team-controls\{margin-top:8px;grid-template-columns:repeat\(4/, "the four historical attribution controls align in one desktop row");

console.log("Historical race-team/manufacturer/rider-number assignment tests passed: archived-event scoping, combined and single-field corrections, selected athlete/event isolation, and preservation of points, bonuses, number-plate colors, and saved team-color snapshots.");
