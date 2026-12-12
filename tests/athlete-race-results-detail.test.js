"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const server = fs.readFileSync(require.resolve("../server.js"), "utf8");
const historyHelperStart = server.indexOf("function athleteHistorySeriesKey(");
const historyHelperEnd = server.indexOf("const DRAFT_PROJECTION_ROOMS", historyHelperStart);
const helperStart = server.indexOf("function buildPublicRaceResults(");
const helperEnd = server.indexOf("async function handleApi(", helperStart);
assert(historyHelperStart >= 0 && historyHelperEnd > historyHelperStart, "public athlete-history schedule helpers exist");
assert(helperStart >= 0 && helperEnd > helperStart, "public race-result grouping helper exists");
const serverContext = {
  normalizedName: value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  savedSnapshotFlag: value => value === true || value === 1 || (typeof value === "string" && ["true", "1", "yes", "on"].includes(value.trim().toLowerCase()))
};
vm.runInNewContext(`${server.slice(historyHelperStart, historyHelperEnd)}\n${server.slice(helperStart, helperEnd)}\nglobalThis.__test={buildPublicRaceResults};`, serverContext);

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
const mxonChampionDetailDatabase = { state: {
  kaiserFantasyScores: [{ id: "mxon-champion", resultGroupId: "mxon-moto-1", riderId: "mxon-rider", riderName: "MXON Champion", riderClass: "MXON MXGP", division: "MXON", series: "MXON", nationality: "NZ", riderNumber: "5", riderMXONChampionAtScoring: "true", place: 1, points: 25 }],
  kaiserFantasySchedule: []
}};
const mxonChampionDetail = serverContext.__test.buildPublicRaceResults(mxonChampionDetailDatabase, "mxon-champion", "", 2026);
assert.equal(mxonChampionDetail.results[0].riderMXONChampionAtScoring, true, "full race-result API preserves legacy string-valued reigning MXON champion snapshots");
const tcsLegacyDatabase = {state:{
  kaiserFantasyScores:[
    {id:"tcs-race-2",resultGroupId:"tcs-walton-r2",riderId:"rider-tcs",riderName:"Test Rider",riderClass:"CAN 450",division:"CAN 450",series:"Triple Crown Series",event:"Walton",round:9,scoringPhase:"Race 2",eventDate:"2026-08-22",place:1,points:25}
  ],
  kaiserFantasySchedule:[{id:"walton-schedule",series:"Triple Crown Series",name:"Walton",round:9,date:"2026-08-16",eventType:"Stage 1"}]
}};
const tcsLegacyRace=serverContext.__test.buildPublicRaceResults(tcsLegacyDatabase,"tcs-race-2","",2026);
assert.equal(tcsLegacyRace.eventDate,"2026-08-16","TCS race detail uses the scheduled Walton date instead of a stale score-entry date");
assert.equal(tcsLegacyRace.scoringPhase,"Moto 2","legacy TCS Race 2 details display as Moto 2");
const legacyLogoDatabase = {state:{
  kaiserFantasyScores:[
    {id:"legacy-f1",resultGroupId:"legacy-f1-group",riderId:"f1-1",riderName:"Lewis Hamilton",riderClass:"F1",division:"F1",series:"F1",manufacturer:"Mercedes",place:1,points:25},
    {id:"legacy-motogp",resultGroupId:"legacy-motogp-group",riderId:"gp-1",riderName:"Francesco Bagnaia",riderClass:"MotoGP",division:"MotoGP",series:"MotoGP",manufacturer:"Ducati",place:1,points:25}
  ],
  kaiserFantasyAthletes:[
    {id:"f1-1",name:"Lewis Hamilton",primarySeries:"F1",raceTeam:"Mercedes",manufacturer:"Mercedes"},
    {id:"gp-1",name:"Francesco Bagnaia",primarySeries:"MotoGP",raceTeam:"Ducati",manufacturer:"Ducati"}
  ]
}};
const legacyF1Race=serverContext.__test.buildPublicRaceResults(legacyLogoDatabase,"legacy-f1","",2025);
const legacyMotoGpRace=serverContext.__test.buildPublicRaceResults(legacyLogoDatabase,"legacy-motogp","",2025);
assert.equal(legacyF1Race.results[0].riderRaceTeam,"Mercedes","legacy F1 score records recover the race team from the master athlete record");
assert.equal(legacyMotoGpRace.results[0].riderRaceTeam,"Ducati","legacy MotoGP score records recover the race team from the master athlete record");

const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
assert.match(app, /data-athlete-race-result=/, "athlete history entries provide a race-result drilldown control");
assert.match(app, /fetch\(`\/api\/public\/race-results\?\$\{params\.toString\(\)\}`/, "race detail fetches all scored riders for the selected segment");
assert.match(app, /is-selected-athlete/, "the selected athlete is highlighted in the event results");
assert.match(app, /historical-rider-team-colors/, "the event results display the saved team-color banner");
assert.match(app, /<td>\$\{brandBadge\(record\.manufacturer\|\|"Unknown Manufacturer"\)\}<\/td>/, "the event results restore the standard manufacturer logo-and-name badge");
assert.match(app, /function manufacturerLogoHTML\(value,className=/, "the selected athlete summary can render the manufacturer logo independently");
assert.match(app, /function historicalSelectedBrandHTML\(record,useRaceTeam\)\{[\s\S]*?manufacturerLogoHTML\(manufacturer\)[\s\S]*?historicalSelectedAthleteHTML/, "the selected athlete summary renders a centered manufacturer logo");
assert.match(app, /if\(useRaceTeam\)[\s\S]*?historicalTeamBrandConfig\(record\)[\s\S]*?historical-race-selected-team-brand[\s\S]*?teamName/, "F1 and MotoGP selected-athlete banners use the resolved saved race-team logo");
assert.match(app, /const useRaceTeam=isHistoricalTeamColorSeries\(record\)&&!!clean\(record\?\.riderRaceTeam\)/, "F1 and MotoGP are detected from all historical record series fields for race-team branding");
assert.match(app, /storedColor=String\(useRaceTeam\?record\?\.riderTeamColorAtScoring:record\?\.riderManufacturerColorAtScoring/, "F1 and MotoGP use scoring-time race-team color while other series use manufacturer color");
assert.match(app, /--historical-selected-brand-color:/, "the selected athlete summary uses the scoring-time monochrome brand color");

// Exercise the selected-athlete panel with actual series-specific data. F1 and
// MotoGP must show race-team logo/name and team color; other series must show
// manufacturer logo and manufacturer color.
const selectedPanelStart = app.indexOf("function historicalSelectedBrandHTML(");
const selectedPanelEnd = app.indexOf("\nfunction historicalRaceAthleteHTML(", selectedPanelStart);
assert(selectedPanelStart >= 0 && selectedPanelEnd > selectedPanelStart, "series-aware selected-athlete renderer exists");
const selectedPanelContext = {
  clean: value => String(value ?? "").trim(),
  esc: value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"),
  norm: value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  raceTeamBrand: value => ({ Ferrari:{color:"#DC0000",image:"assets/ferrari-team.svg",fit:"square"}, Ducati:{color:"#800020",image:"assets/ducati-team.svg",fit:"wide"} })[value] || null,
  historicalTeamBrandConfig: record => ({ Ferrari:{color:"#DC0000",image:"assets/ferrari-team.svg",fit:"square"}, Ducati:{color:"#800020",image:"assets/ducati-team.svg",fit:"wide"} })[record?.riderRaceTeam] || null,
  historicalRaceTeamColor: (teamName,savedColor,fallback) => /vr46|pertaminaenduro/i.test(String(teamName||"")) ? "#EFFF00" : (/^#[0-9a-f]{6}$/i.test(String(savedColor||"")) ? savedColor : fallback),
  isMotoGPKTMFactoryTeam: record => {const team=String(record?.riderRaceTeam||"").toLowerCase().replace(/[^a-z0-9]/g,"");return String(record?.series||record?.division||"").toUpperCase().startsWith("MOTOGP") && (team.includes("ktmfactory")||team.includes("redbullktm")) && !team.includes("tech3");},
  isHistoricalTeamColorSeries: record => [record?.series,record?.division,record?.riderClass,record?.athleteClass].some(value=>["F1","MOTOGP"].includes(String(value||"").toUpperCase())),
  isTeamColorSeries: athlete => ["F1","MOTOGP"].includes(String(athlete?.class || "").toUpperCase()),
  athleteSidebarColor: () => "#777777",
  mcolor: value => value === "Yamaha" ? "#003399" : "#6B7280",
  manufacturerLogoHTML: value => `<img class="${value}-manufacturer-logo" alt="${value} logo">`,
  athletePlateSnapshotFromRecord: () => ({}),
  numberHTML: number => `<plate>${number}</plate>`,
  ordinalPlace: place => `${place}th`
};
vm.runInNewContext(`${app.slice(selectedPanelStart, selectedPanelEnd)}\nglobalThis.__renderSelectedPanel = historicalSelectedAthleteHTML;`, selectedPanelContext);
const f1SelectedPanel = selectedPanelContext.__renderSelectedPanel({series:"F1",division:"F1",riderName:"Charles Leclerc",riderNumber:"16",manufacturer:"Mercedes",riderRaceTeam:"Ferrari",riderTeamColorAtScoring:"#DC0000",riderManufacturerColorAtScoring:"#00A19B",place:1});
assert.match(f1SelectedPanel, /Ferrari race team logo/, "F1 selected-athlete panel uses the race-team logo");
assert.doesNotMatch(f1SelectedPanel, /historical-race-selected-brand-name|<strong[^>]*>Ferrari<\/strong>/, "F1 selected-athlete panel shows only the race-team logo without a visible team name");
assert.match(f1SelectedPanel, /--historical-selected-brand-color:#DC0000/, "F1 selected-athlete panel uses the race-team color");
assert.doesNotMatch(f1SelectedPanel, /Mercedes-manufacturer-logo/, "F1 selected-athlete panel does not substitute the manufacturer for the race team");
const motoGpSelectedPanel = selectedPanelContext.__renderSelectedPanel({series:"MotoGP",division:"MotoGP",riderName:"Francesco Bagnaia",riderNumber:"63",manufacturer:"Ducati",riderRaceTeam:"Ducati",riderTeamColorAtScoring:"#800020",riderManufacturerColorAtScoring:"#800020",place:2});
assert.match(motoGpSelectedPanel, /Ducati race team logo/, "MotoGP selected-athlete panel uses the race-team logo");
assert.doesNotMatch(motoGpSelectedPanel, /historical-race-selected-brand-name|<strong[^>]*>Ducati<\/strong>/, "MotoGP selected-athlete panel shows only the race-team logo without a visible team name");
const vr46SelectedPanel = selectedPanelContext.__renderSelectedPanel({series:"MotoGP",division:"MotoGP",riderName:"Fabio Di Giannantonio",riderNumber:"49",manufacturer:"Ducati",riderRaceTeam:"Pertamina Enduro VR46 Racing Team",riderTeamColorAtScoring:"#111111",place:3});
assert.match(vr46SelectedPanel, /--historical-selected-brand-color:#EFFF00/, "VR46 selected-athlete panel normalizes old saved black color to neon yellow");
const ktmMotoGpSelectedPanel = selectedPanelContext.__renderSelectedPanel({series:"MotoGP",division:"MotoGP",riderName:"Brad Binder",riderNumber:"33",manufacturer:"KTM",riderRaceTeam:"Red Bull KTM Factory Racing",riderTeamColorAtScoring:"#F36C21",place:4});
assert.match(ktmMotoGpSelectedPanel, /KTM-manufacturer-logo/, "MotoGP Red Bull KTM Factory Racing selected panel uses the standard KTM manufacturer logo");
assert.doesNotMatch(ktmMotoGpSelectedPanel, /Red Bull KTM Factory Racing race team logo/, "MotoGP KTM selected panel does not use the combined race-team logo");
const smxSelectedPanel = selectedPanelContext.__renderSelectedPanel({series:"SMX",division:"450",riderName:"Eli Tomac",riderNumber:"3",manufacturer:"Yamaha",riderRaceTeam:"Monster Energy Yamaha Star Racing",riderTeamColorAtScoring:"#003399",riderManufacturerColorAtScoring:"#003399",place:3});
assert.match(smxSelectedPanel, /Yamaha-manufacturer-logo/, "SMX selected-athlete panel uses the manufacturer logo");
assert.doesNotMatch(smxSelectedPanel, /historical-race-selected-brand-name|<strong[^>]*>Yamaha<\/strong>/, "SMX selected-athlete panel shows only the manufacturer logo without a visible manufacturer name");
assert.doesNotMatch(smxSelectedPanel, /Monster Energy Yamaha Star Racing/, "SMX selected-athlete panel does not substitute race-team branding");
assert.match(app, /function brandBadge\(value\)\{[\s\S]*?brand-badge[\s\S]*?brand-label/, "race results reuse the site's original branded badge renderer");
assert.match(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /historical-race-selected-athlete\{[\s\S]*?background:var\(--historical-selected-brand-color/, "selected-athlete panel is a solid manufacturer-color banner");
assert.match(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /historical-race-selected-brand-logo\{[\s\S]*?max-width:168px;max-height:116px/, "the logo is enlarged and centered between athlete name and number");
assert.doesNotMatch(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /historical-race-selected-brand-name\s*\{/, "selected-athlete panel has no visible brand-name label beside the logo");
assert.match(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /historical-race-selected-athlete\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(140px,190px\) minmax\(0,1fr\)/, "desktop panel uses equal flexible side columns so the logo is horizontally centered between rider name and number");
assert.match(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /historical-race-selected-copy\{grid-column:1;grid-row:1/, "rider name stays in the left column");
assert.match(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /historical-race-selected-brand-logo-wrap\{grid-column:2;grid-row:1;justify-self:center/, "logo is centered in the middle column");
assert.match(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /historical-race-selected-number\{grid-column:3;grid-row:1;justify-self:end/, "number plate stays at the right edge of the third column");
assert.match(fs.readFileSync(require.resolve("../styles.css"), "utf8"), /@media\(max-width:600px\)[\s\S]*?historical-race-selected-athlete\{grid-template-columns:minmax\(0,1fr\) minmax\(64px,82px\) minmax\(0,1fr\)/, "mobile panel keeps the logo centered between equal flexible side columns");
assert.doesNotMatch(app, /historicalBrandBannerHTML|historical-race-brand-banner/, "manufacturer branding is not replaced with a plain monochromatic block");
assert.match(app, /riderManufacturerColorAtScoring:mcolor\(x\.a\.manufacturer\)/, "new scores snapshot the manufacturer brand color at scoring time");
assert.match(server, /riderManufacturerColorAtScoring: record\.riderManufacturerColorAtScoring \|\| ""/, "the public race-results API returns the saved manufacturer color");
assert.match(app, /riderTeamColorAtScoring:athleteSidebarColor\(x\.a\)/, "new scores snapshot the rider team color at scoring time");
assert.match(app, /riderNumberPlateBackgroundAtScoring:colors\[0\]/, "new scores snapshot the actual number-plate background color");
assert.match(server, /api\/public\/race-results/, "the public API exposes the race result drilldown");
assert.doesNotMatch(app.match(/function historicalTeamColorHTML\(record\)\{([\s\S]*?)\n\}/)?.[1] || "", /esc\(record\?\.riderRaceTeam/, "race team names are not displayed in the color-banner component");
const profileRenderer = app.slice(app.indexOf("function openAthleteDetail("), app.indexOf("function athleteResultDateValue("));
assert.match(profileRenderer, /athleteBannerHTML\(a\)/, "the athlete profile uses the series-aware top banner");
const athleteBannerHelper = app.match(/function athleteBannerHTML\(athlete\)\{([\s\S]*?)\n\}/)?.[1] || "";
assert.match(athleteBannerHelper, /isTeamColorSeries\(athlete\)[\s\S]*?raceTeamBannerHTML/, "F1 and MotoGP profiles use their race-team banner");
assert.match(athleteBannerHelper, /isMotoGPKTMFactoryTeam\(athlete\)/, "MotoGP KTM factory athletes use the standard KTM logo override");
assert.match(athleteBannerHelper, /manufacturerBannerHTML/, "other athlete profiles retain the manufacturer banner");
const athleteListRenderer = app.match(/function renderAthletes\(\)\{([\s\S]*?)\nlet activeDirectoryPage/)?.[1] || "";
assert.match(athleteListRenderer, /table\(\["Athlete","Series","Race Team","Manufacturer","Season Points","Fantasy Team"\]/, "the All Athletes table restores its Race Team column");
assert.match(athleteListRenderer, /esc\(a\.raceTeam\|\|"—"\)/, "the All Athletes table displays each athlete's race team");
assert.match(app, /table\(\["Position","","Athlete","Brand","Bonuses","Finish Points","Bonus Points","Total Points"\]/, "the historical race-results table has an unlabeled narrow color strip between position and athlete number");
assert.match(app, /historical-race-color-cell[^<]*">\$\{historicalTeamColorHTML\(record,true\)\}/, "each result row places the vertical color banner between position and the number plate");
const teamColorHelper = app.match(/function historicalTeamColorHTML\(record,vertical=false\)\{([\s\S]*?)\n\}/)?.[1] || "";
assert.match(teamColorHelper, /--historic-team-color:/, "team banner uses its stored single color");
assert.doesNotMatch(teamColorHelper, /historic-team-accent|storedAccent|<span><\/span>/, "team banner is a single monochromatic color");
assert.match(app, /const selectedBanner=selected\?historicalSelectedAthleteHTML\(selected\):""/, "the race detail uses the dedicated monochrome selected-athlete manufacturer panel");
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

console.log("Athlete race-results detail tests passed: segment drilldown, selected-athlete highlight, centered logo-only manufacturer/race-team branding, scoring-time colors and number plates, bonuses, and no race-team labels in result rows.");
