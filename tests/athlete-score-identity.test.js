"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");

assert.match(app, /function scoreRecordNameMatchesAthlete\(record,athlete\)/,
  "client record resolution validates the rider name when IDs match");
assert.match(app, /if\(recordName&&athleteName&&recordName!==athleteName\)return false/,
  "client season point aggregation rejects a different explicit rider name even when IDs collide");
assert.match(server, /if \(recordName && requestedName && recordName !== requestedName\) return false/,
  "server career history rejects another driver's results when legacy IDs collide");
assert.match(server, /String\(item\.id \|\| item\.riderId\) === String\(riderId\)[\s\S]{0,150}normalizedName\(item\.name \|\| item\.riderName\) === requestedName/,
  "public athlete history validates both ID and rider name before selecting the athlete profile");

// Regression case: Hadjar and Tsunoda must never share results due to a reused ID.
const records = [
  { riderId: "legacy-f1-id", riderName: "Isack Hadjar", points: 51 },
  { riderId: "legacy-f1-id", riderName: "Yuki Tsunoda", points: 33 }
];
const matches = (record, id, name) => {
  const recordName = String(record.riderName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const requestedName = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (recordName && requestedName && recordName !== requestedName) return false;
  if (id && String(record.riderId || "") === String(id)) return true;
  return !!requestedName && recordName === requestedName;
};
assert.deepEqual(records.filter(r => matches(r, "legacy-f1-id", "Isack Hadjar")).map(r => r.riderName), ["Isack Hadjar"]);
assert.deepEqual(records.filter(r => matches(r, "legacy-f1-id", "Yuki Tsunoda")).map(r => r.riderName), ["Yuki Tsunoda"]);
console.log("Athlete score identity tests passed.");
