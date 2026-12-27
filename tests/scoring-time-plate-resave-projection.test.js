"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
const html = fs.readFileSync(path.join(root, "draft.html"), "utf8");

// The SMX projection type matcher must isolate each component for individual and Overall projections.
const matcherStart = server.indexOf("function draftProjectionEventType(");
const matcherEnd = server.indexOf("\nfunction summarizeHistoricalRider", matcherStart);
assert(matcherStart >= 0 && matcherEnd > matcherStart, "server exposes an SMX event-type projection matcher");
const serverContext = {
  normalizedName(value) { return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""); }
};
vm.runInNewContext(`${server.slice(matcherStart, matcherEnd)}\nglobalThis.__test = recordMatchesSmxProjectionType;`, serverContext);
const matchesType = serverContext.__test;
assert.equal(matchesType({ eventType: "Supercross" }, "Supercross"), true);
assert.equal(matchesType({ eventType: "Motocross" }, "Supercross"), false);
assert.equal(matchesType({ eventType: "SMX" }, "Supercross"), false);
assert.equal(matchesType({ eventType: "Motocross" }, "Motocross"), true);
assert.equal(matchesType({ eventType: "SMX" }, "SMX"), true);

// Legacy scored results should recover the event type from the linked schedule.
assert.match(server, /eventType: record\.eventType \|\| scheduled\?\.eventType \|\| ""/, "historical projection recovers event type from its scheduled event");
assert.match(server, /room === "SMX" && !recordMatchesSmxProjectionType\(record, projectionType\)/, "SMX projections filter to the selected Supercross, Motocross, or SMX event type");
assert.match(server, /url\.searchParams\.get\("smxEventType"\) \|\| "Supercross"/, "the server defaults SMX projections to Supercross");
assert.match(server, /const validSmxEventTypes = \["Supercross", "Motocross", "SMX", "Overall SMX"\]/, "the server accepts only the three supported SMX average modes");

// The selector is visible for the SMX draft room and defaults to Supercross.
assert.match(html, /id="draftSmxProjectionTypeWrap"/, "projected draft page includes an SMX-only average selector");
assert.match(html, /<option value="Supercross" selected>Supercross<\/option>[\s\S]*<option value="Motocross">Motocross<\/option>[\s\S]*<option value="SMX">SMX<\/option>[\s\S]*<option value="Overall SMX">Overall SMX/, "SMX selector offers individual components and weighted Overall SMX while defaulting to Supercross");
assert.match(app, /draftSmxProjectionType\(\)\{return \$\("draftSmxProjectionType"\)\?\.value\|\|"Supercross"\}/, "client-side projection mode defaults to Supercross");
assert.match(app, /wrap\.hidden=room!=="SMX"/, "SMX average selector is hidden outside the SMX draft room");
assert.match(server, /const projectionTypes = isOverallSmx \? \["Supercross", "SMX", "Motocross"\]/, "Overall SMX evaluates each category independently");
assert.match(server, /calculateOverallSmxWeightedProjection/, "Overall SMX returns the weighted combined score");
assert.match(app, /&smxEventType=\$\{encodeURIComponent\(smxType\)\}/, "client sends the selected SMX event type to the projection API");
assert.match(app, /\$\("draftSmxProjectionType"\)\?\.value\|\|"Supercross"/, "client reads the selected SMX projection mode");
assert.match(app, /draftProjectionCacheKey\(room,timeline=draftProjectionTimeline\(\),smxType=draftSmxProjectionType\(\)\)\{return `\$\{room\}\|\$\{timeline\}\|\$\{room==="SMX"\?smxType:"all"\}`\}/, "projection caches are separated by selected SMX average type");
console.log("Re-saved historical plate and SMX projected-average tests passed.");
