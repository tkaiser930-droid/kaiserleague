"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const server = fs.readFileSync(require.resolve("../server.js"), "utf8");
const helperStart = server.indexOf("function buildPublicRaceResults(");
const helperEnd = server.indexOf("async function handleApi(", helperStart);
assert(helperStart >= 0 && helperEnd > helperStart, "public race-result grouping helper exists");
const serverContext = {
  normalizedName: value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
};
vm.runInNewContext(`${server.slice(helperStart, helperEnd)}\nglobalThis.__test={buildPublicRaceResults};`, serverContext);

const database = {
  state: {
    kaiserFantasyScores: [
      {
        id: "deegan-r3", resultGroupId: "houston-r3-250", riderId: "r1", riderName: "Haiden Deegan",
        riderClass: "250", division: "250", series: "SMX", event: "Houston", round: 4,
        eventType: "Supercross", scoringPhase: "Race 3", scheduledEventId: "houston-2026",
        riderNumber: "1W", manufacturer: "Yamaha", riderRaceTeam: "Monster Energy Yamaha Star Racing",
        riderTeamColorAtScoring: "#003399", riderTeamAccentAtScoring: "#FFFFFF", riderManufacturerColorAtScoring: "#003399",
        riderNumberPlateBackgroundAtScoring: "#E60012", riderNumberPlateInkAtScoring: "#FFFFFF",
        riderPointsLeaderAtScoring: true, riderSMXChampionAtScoring: false,
        riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false,
        place: 1, basePoints: 25, bonusPoints: 4, points: 29,
        bonuses: ["Race 3 Winner", "Race 3 Fastest Lap"]
      },
      {
        id: "mosiman-r3", resultGroupId: "houston-r3-250", riderId: "r2", riderName: "Michael Mosiman",
        riderClass: "250", division: "250", series: "SMX", event: "Houston", round: 4,
        eventType: "Supercross", scoringPhase: "Race 3", scheduledEventId: "houston-2026",
        riderNumber: "90", manufacturer: "Honda", riderRaceTeam: "Honda HRC",
        riderTeamColorAtScoring: "#E60012", riderTeamAccentAtScoring: "#FFFFFF",
        place: 2, basePoints: 22, bonusPoints: 0, points: 22, bonuses: []
      },
      {
        id: "deegan-r2", resultGroupId: "houston-r2-250", riderId: "r1", riderName: "Haiden Deegan",
        riderClass: "250", division: "250", series: "SMX", event: "Houston", round: 4,
        eventType: "Supercross", scoringPhase: "Race 2", scheduledEventId: "houston-2026",
        riderNumber: "1W", manufacturer: "Yamaha", place: 1, basePoints: 25, bonusPoints: 0, points: 25, bonuses: []
      }
    ],
    kaiserFantasySchedule: [{ id: "houston-2026", name: "Houston", date: "2026-04-04", round: 4 }]
  }
};
const race = serverContext.__test.buildPublicRaceResults(database, "deegan-r3", "", 2026);
assert.equal(race.event, "Houston");
assert.equal(race.round, 4);
assert.equal(race.scoringPhase, "Race 3");
assert.equal(race.results.length, 2, "only riders in the exact scored segment are returned");
assert.equal(race.results[0].riderName, "Haiden Deegan");
assert.equal(race.results[0].riderNumber, "1W", "the scoring-time number is retained");
assert.equal(race.results[0].riderTeamColorAtScoring, "#003399", "the scoring-time team color is retained");
assert.equal(race.results[0].riderManufacturerColorAtScoring, "#003399", "the scoring-time manufacturer color is retained");
assert.equal(race.results[0].riderNumberPlateBackgroundAtScoring, "#E60012", "the scoring-time number plate background is retained");
assert.equal(race.results[0].riderNumberPlateInkAtScoring, "#FFFFFF", "the scoring-time number plate ink is retained");
assert.equal(race.results[0].manufacturer, "Yamaha", "the scoring-time brand is retained");
assert.equal(race.results[0].basePoints, 25);
assert.equal(race.results[0].bonusPoints, 4);
assert.deepEqual(JSON.parse(JSON.stringify(race.results[0].bonuses)), ["Race 3 Winner", "Race 3 Fastest Lap"]);
assert.equal(race.results[1].riderName, "Michael Mosiman");
assert.equal(serverContext.__test.buildPublicRaceResults(database, "missing", "missing", 2026), null);

const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
assert.match(app, /data-athlete-race-result=/, "athlete history entries provide a race-result drilldown control");
assert.match(app, /fetch\(`\/api\/public\/race-results\?\$\{params\.toString\(\)\}`/, "race detail fetches all scored riders for the selected segment");
assert.match(app, /is-selected-athlete/, "the selected athlete is highlighted in the event results");
assert.match(app, /historical-rider-team-colors/, "the event results display the saved team-color banner");
assert.match(app, /<td>\$\{brandBadge\(record\.manufacturer\|\|"Unknown Manufacturer"\)\}<\/td>/, "the event results restore the standard manufacturer logo-and-name badge");
assert.match(app, /<div class="historical-race-selected-brand">\$\{brandBadge\(selected\.manufacturer\|\|"Unknown Manufacturer"\)\}<\/div>/, "the selected athlete summary restores the standard manufacturer logo-and-name badge");
assert.match(app, /function brandBadge\(value\)\{[\s\S]*?brand-badge[\s\S]*?brand-label/, "race results reuse the site's original branded badge renderer");
assert.doesNotMatch(app, /historicalBrandBannerHTML|historical-race-brand-banner/, "manufacturer branding is not replaced with a plain monochromatic block");
assert.match(app, /riderManufacturerColorAtScoring:mcolor\(x\.a\.manufacturer\)/, "new scores snapshot the manufacturer brand color at scoring time");
assert.match(server, /riderManufacturerColorAtScoring: record\.riderManufacturerColorAtScoring \|\| ""/, "the public race-results API returns the saved manufacturer color");
assert.match(app, /riderTeamColorAtScoring:athleteSidebarColor\(x\.a\)/, "new scores snapshot the rider team color at scoring time");
assert.match(app, /riderNumberPlateBackgroundAtScoring:colors\[0\]/, "new scores snapshot the actual number-plate background color");
assert.match(server, /api\/public\/race-results/, "the public API exposes the race result drilldown");
assert.doesNotMatch(app.match(/function historicalTeamColorHTML\(record\)\{([\s\S]*?)\n\}/)?.[1] || "", /esc\(record\?\.riderRaceTeam/, "race team names are not displayed in the color-banner component");
const profileRenderer = app.slice(app.indexOf("function openAthleteDetail("), app.indexOf("function athleteResultDateValue("));
assert.match(profileRenderer, /athleteBannerHTML\(a\)/, "the athlete profile uses the series-aware top banner");
const athleteBannerHelper = app.match(/function athleteBannerHTML\(athlete\)\{([^\n]+)\}/)?.[1] || "";
assert.match(athleteBannerHelper, /isTeamColorSeries\(athlete\).*raceTeamBannerHTML/, "F1 and MotoGP profiles use their race-team banner");
assert.match(athleteBannerHelper, /manufacturerBannerHTML/, "other athlete profiles retain the manufacturer banner");
const athleteListRenderer = app.match(/function renderAthletes\(\)\{([\s\S]*?)\nlet activeDirectoryPage/)?.[1] || "";
assert.match(athleteListRenderer, /table\(\["Athlete","Series","Race Team","Manufacturer","Season Points","Fantasy Team"\]/, "the All Athletes table restores its Race Team column");
assert.match(athleteListRenderer, /esc\(a\.raceTeam\|\|"—"\)/, "the All Athletes table displays each athlete's race team");
assert.match(app, /table\(\["Position","","Athlete","Brand","Bonuses","Finish Points","Bonus Points","Total Points"\]/, "the historical race-results table has an unlabeled narrow color strip between position and athlete number");
assert.match(app, /historical-race-color-cell[^<]*">\$\{historicalTeamColorHTML\(record,true\)\}/, "each result row places the vertical color banner between position and the number plate");
const teamColorHelper = app.match(/function historicalTeamColorHTML\(record,vertical=false\)\{([\s\S]*?)\n\}/)?.[1] || "";
assert.match(teamColorHelper, /--historic-team-color:/, "team banner uses its stored single color");
assert.doesNotMatch(teamColorHelper, /historic-team-accent|storedAccent|<span><\/span>/, "team banner is a single monochromatic color");
assert.match(app, /<div class="historical-race-selected-brand">\$\{brandBadge\(selected\.manufacturer\|\|"Unknown Manufacturer"\)\}<\/div>/, "the selected athlete summary restores the standard manufacturer logo-and-name badge");
assert.match(app, /historical-rider-team-colors--vertical/, "the team color is rendered as a vertical banner rather than a Team Colors table column");
assert.ok(app.includes('${esc(race.seasonYear||year)} · ${results.length.toLocaleString()} Athletes'), "race-results header shows the athlete count beside the season year");
assert.ok(!app.includes('${esc(race.seasonYear||year)} · ${results.length.toLocaleString()} riders'), "race-results header does not label athletes as riders");

const page = fs.readFileSync(require.resolve("../athletes.html"), "utf8");
assert.match(page, /data-page="athletes"/, "feature runs on the Athletes tab");

// The shared table helper accepts the canonical array-of-row-HTML input and
// also safely accepts a pre-rendered string for legacy callers. The race
// drilldown must pass its mapped rows as an array, not join them prematurely.
const tableStart = app.indexOf("function table(h,rows){");
const tableEnd = app.indexOf("\nfunction options(", tableStart);
assert(tableStart >= 0 && tableEnd > tableStart, "shared table renderer exists");
const tableContext = {};
vm.runInNewContext(`${app.slice(tableStart, tableEnd)}\nglobalThis.__table=table;`, tableContext);
const arrayTable = tableContext.__table(["Position"], ["<tr><td>1st</td></tr>"]);
assert.match(arrayTable, /<td>1st<\/td>/, "table renderer joins row arrays");
const stringTable = tableContext.__table(["Position"], "<tr><td>2nd</td></tr>");
assert.match(stringTable, /<td>2nd<\/td>/, "table renderer safely accepts pre-rendered row HTML");
const raceRenderer = app.slice(app.indexOf("async function loadPublicRaceResults("), app.indexOf("async function loadPublicAthleteHistory("));
assert.match(raceRenderer, /const rows=results\.map\(record=>\{[\s\S]*?\n  \}\);\n  target\.innerHTML=/, "race detail passes row arrays to the shared table renderer");

console.log("Athlete race-results detail tests passed: full segment drilldown, selected-athlete highlight, scoring-time plate/number/color/brand, bonuses, and no race-team label.");
