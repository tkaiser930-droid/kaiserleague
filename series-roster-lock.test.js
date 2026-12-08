"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const teamsPage = fs.readFileSync(path.join(root, "teams.html"), "utf8");
const readme = fs.readFileSync(path.join(root, "README.txt"), "utf8");

const start = app.indexOf("function rosterRoomForSeries(");
const end = app.indexOf("\nfunction activeRosterLockEvents", start);
assert(start >= 0 && end > start, "series-to-roster-lock helpers must exist");
const helperSource = app.slice(start, end);
const context = {
  clean: value => String(value ?? "").trim(),
  MXON_SUB_SERIES: ["MXON MXGP", "MXON MX2", "MXON Open"],
  eventRoom(series) {
    const value = String(series || "").trim();
    if (["CAN", "CAN 250", "CAN 450"].includes(value)) return "Triple Crown Series";
    if (["250", "450", "SMX"].includes(value)) return "SMX";
    if (["MXGP", "MX2"].includes(value)) return "MXGP";
    if (["MXON", "MXON MXGP", "MXON MX2", "MXON Open"].includes(value)) return "MXON";
    return value;
  },
  athleteSeries(athlete) {
    return [athlete.primarySeries || athlete.class, ...(athlete.secondarySeries || [])].filter(Boolean);
  }
};
vm.runInNewContext(`${helperSource}\nglobalThis.rosterLockTest = { rosterRoomForSeries, lockedRosterRoomsForAthlete, isAthleteRosterLocked };`, context);
const { rosterRoomForSeries, lockedRosterRoomsForAthlete, isAthleteRosterLocked } = context.rosterLockTest;

const activeF1 = [{ series: "F1" }];
const activeSmx = [{ series: "SMX" }];
const activeMotorsportPair = [{ series: "F1" }, { series: "SMX" }];
const f1Driver = { name: "F1 Driver", primarySeries: "F1" };
const smxRider = { name: "SMX Rider", primarySeries: "450" };
const mxgpRider = { name: "MXGP Rider", primarySeries: "MXGP" };
const motoGpRider = { name: "MotoGP Rider", primarySeries: "MotoGP" };

assert.equal(rosterRoomForSeries("F1"), "F1");
assert.equal(rosterRoomForSeries("450"), "SMX");
assert.equal(rosterRoomForSeries("CAN 250"), "Triple Crown Series");
assert.equal(rosterRoomForSeries("MXON MX2"), "MXON");
assert.equal(isAthleteRosterLocked(f1Driver, activeF1), true, "an active F1 event locks F1 athletes");
assert.equal(isAthleteRosterLocked(smxRider, activeF1), false, "an active F1 event does not lock SMX athletes");
assert.equal(isAthleteRosterLocked(mxgpRider, activeF1), false, "an active F1 event does not lock MXGP athletes");
assert.equal(isAthleteRosterLocked(motoGpRider, activeF1), false, "an active F1 event does not lock MotoGP athletes");
assert.equal(isAthleteRosterLocked(smxRider, activeSmx), true, "an active SMX event locks SMX 250/450 athletes");
assert.equal(isAthleteRosterLocked(f1Driver, activeSmx), false, "an active SMX event does not lock F1 athletes");
assert.deepEqual(Array.from(lockedRosterRoomsForAthlete({ name: "CAN rider", primarySeries: "CAN 250" }, [{ series: "Triple Crown Series" }])), ["Triple Crown Series"]);
assert.deepEqual(Array.from(lockedRosterRoomsForAthlete({ name: "MXON rider", primarySeries: "MXGP", secondarySeries: ["MXON MX2"] }, [{ series: "MXON" }])), ["MXON"]);
assert.equal(isAthleteRosterLocked({ name: "regular MXGP rider", primarySeries: "MXGP" }, [{ series: "MXON" }]), false, "MXON does not lock MXGP athletes without an MXON affiliation");
assert.equal(isAthleteRosterLocked({ name: "multi-series athlete", primarySeries: "450", secondarySeries: ["F1"] }, activeF1), true, "a multi-series athlete is locked if any affiliated series is active");
assert.equal(isAthleteRosterLocked({ name: "multi-series athlete", primarySeries: "450", secondarySeries: ["F1"] }, activeMotorsportPair), true);
assert.deepEqual(Array.from(lockedRosterRoomsForAthlete(smxRider, [])), []);

assert.match(app, /Series Roster Lock Active[\s\S]*Other series remain open/, "the lock notice explains that only active series are locked");
assert.match(app, /disabled:locked\.length>0/, "free agents in active series are disabled in the add-athlete selector");
assert.match(app, /data-drop=.*?disabled title="Locked while/, "drop buttons are disabled only for athletes in active series");
assert.match(app, /const lockedRooms=lockedRosterRoomsForAthlete\(a\);if\(lockedRooms\.length\)/, "add action validates the selected athlete against active series locks");
assert.match(app, /name="\$\{n\}" value="\$\{esc\(id\(a\)\)\}" \$\{locked\.length\?"disabled":""\}/, "trade checkboxes are disabled only for athletes in active series");
assert.match(app, /const lockedMovements=\[\.\.\.offeredAthletes,\.\.\.requestedAthletes\][\s\S]*roster movements locked by an active event/, "trade proposal validates each offered/requested athlete independently");
assert.match(app, /This trade cannot be accepted while \$\{locked\.join\(", "\)\} has an active event/, "trade acceptance rechecks active-series locks at response time");
assert.doesNotMatch(app, /if\(renderRosterLockNotice\("manage"\)\)return|if\(renderRosterLockNotice\("trades"\)\)return|if\(!renderRosterLockNotice\("manage"\)\)|if\(!renderRosterLockNotice\("trades"\)\)/, "there are no remaining global lock gates for Team Management or Trade Center");
assert.match(teamsPage, /locked only for athletes in a series with an active scheduled event/, "Teams page describes series-specific roster locks");
assert.match(readme, /lock only for athletes affiliated with an actively scheduled series/, "README describes series-specific roster locks");

console.log("Series-specific roster lock tests passed: active-series isolation, SMX/TCS/MXON mapping, multi-series protection, add/drop and trade enforcement.");
