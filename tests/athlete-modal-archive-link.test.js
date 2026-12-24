"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const modalStart = app.indexOf("function openAthleteDetail(");
const modalEnd = app.indexOf("function athleteResultDateValue(", modalStart);
assert.ok(modalStart >= 0 && modalEnd > modalStart, "athlete detail modal source is present");
const modal = app.slice(modalStart, modalEnd);
assert.match(modal, /athleteSeasonPoints\(a\)/, "the popup calculates current-season points locally from the compact summary/index");
assert.match(modal, /activeSeasonYear\(\)/, "the popup labels points with the selected active season");
assert.match(modal, /athlete-detail-stats-current/, "only the current-season stat uses the compact single-card layout");
assert.match(modal, /resultsArchiveAthleteProfileUrl\(a\)/, "the popup builds an archive deep link for this athlete");
assert.match(modal, /View full athlete profile on Kaiser Motorsports Results Archive/, "the full archive link is visible in the popup");
assert.doesNotMatch(modal, /loadPublicAthleteHistory|loadPublicRaceResults|allAthleteResults|athleteRaceDetail|Career average|Career rounds|Scored Results/, "opening the main-site popup does not request detailed/cross-season history");
assert.match(css, /\.athlete-detail-stats-current\s*\{[^}]*grid-template-columns:\s*minmax\(190px,260px\)/, "the current-season points card uses a single compact column");
assert.match(css, /\.athlete-results-archive-link\s*\{/, "the archive link has a dedicated styled affordance");

const helperStart = app.indexOf("function resultsArchiveAthleteProfileUrl(");
const helperEnd = app.indexOf("function openAthleteDetail(", helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, "archive URL helper is present");
const context = {
  URL,
  window: { KF_RESULTS_ARCHIVE_URL: "https://archive.example.test/", location: { href: "https://fantasy.example.test/draft.html" } },
  location: { href: "https://fantasy.example.test/draft.html" },
  clean: value => String(value ?? "").trim(),
  activeSeasonYear: () => "2026",
  id: athlete => String(athlete.id || ""),
  name: athlete => String(athlete.name || ""),
  cls: athlete => String(athlete.primarySeries || athlete.class || "")
};
vm.runInNewContext(app.slice(helperStart, helperEnd) + "\nresult = resultsArchiveAthleteProfileUrl({id:'rider-42',name:'Jett Lawrence',primarySeries:'450'});", context);
const link = new URL(context.result);
assert.equal(link.origin, "https://archive.example.test", "a configured archive host is respected");
assert.equal(link.searchParams.get("year"), "2026", "the selected season is sent to the archive");
assert.equal(link.searchParams.get("athleteId"), "rider-42", "the stable season-specific athlete id is sent");
assert.equal(link.searchParams.get("athleteName"), "Jett Lawrence", "the athlete name is sent as a fallback identifier");
assert.equal(link.searchParams.get("athleteClass"), "450", "the athlete class disambiguates same-name profiles");
assert.equal(link.hash, "#athlete-history", "the link opens directly in the archive athlete directory");
const defaultContext = { URL, window: { location: { href: "https://fantasy.example.test/draft.html" } }, location: { href: "https://fantasy.example.test/draft.html" }, clean: context.clean, activeSeasonYear: context.activeSeasonYear, id: context.id, name: context.name, cls: context.cls };
vm.runInNewContext(app.slice(helperStart, helperEnd) + "\nresult = resultsArchiveAthleteProfileUrl({id:'rider-42',name:'Jett Lawrence',primarySeries:'450'});", defaultContext);
assert.equal(new URL(defaultContext.result).origin, "https://kaiser-motorsports-results-archive.onrender.com", "the default link targets the Results Archive Render service");

console.log("athlete-modal-archive-link.test.js passed");
