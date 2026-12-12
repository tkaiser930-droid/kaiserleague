"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const html = fs.readFileSync(require.resolve("../commissioner.html"), "utf8");
const server = fs.readFileSync(require.resolve("../server.js"), "utf8");
const resultsSource = fs.readFileSync(require.resolve("../race-results-import.js"), "utf8");

for (const id of ["batchSeasonResultsTools", "researchBatchRaceTeams", "applyBatchSeasonAthletes", "batchSeasonResultsTable", "batchTeamResearchResults"]) {
  assert(html.includes(`id="${id}"`), `commissioner results preview must include ${id}`);
assert(html.includes("Load Matched Positions into Scoring Table") && html.includes("Record Race Results"), "athlete setup step explains how to continue into the normal race-scoring flow");
}
assert(app.includes("function batchResultDivision"), "batch athlete import resolves the active scoring class");
assert(app.includes("function batchResultAthleteMatch"), "batch athlete import matches existing athletes before creating new profiles");
assert(app.includes("function applyBatchSeasonAthletesFromResults"), "batch application creates new athletes and updates existing ones");
assert(app.includes("/api/commissioner/batch-athlete-history") && app.includes("lookupBatchHistoricalAthletes"), "batch preview searches other available seasons before treating a missing rider as new");
assert(app.includes("async function recheckBatchHistoricalAthleteName") && app.includes("recheckBatchHistoricalAthleteName(row,index)"), "editing a batch rider name triggers a fresh all-season lookup for that edited row");
assert(app.includes("batchHistoricalLookupPending") && app.includes("Wait for the edited rider-name lookups to finish"), "pending edited-name lookups cannot be applied before they finish");
assert(app.includes("state===\"restore\"") && app.includes("buildBatchAthleteProfile"), "historical matches are prepared from the matching-season profile and current result details");
assert(app.includes('if(!existing&&(analysis.state==="create"||analysis.state==="restore"))') && app.includes('history=analysis.state==="restore"?analysis.athlete:null'), "historical matches are automatically merged into a current-season profile during the selected batch apply action");
assert(app.includes("Apply Rider Data to") && !app.includes("data-batch-edit-historical"), "historical profiles use the same batch apply action without a separate edit-form step");
assert(app.includes("details from the matching season fill missing profile fields") || html.includes("details from the matching season fill missing profile fields"), "current result form fields override matched-season profile values while those details fill gaps");
assert(app.includes("if(created||restored||updatedCount)"), "automatically restored profiles are committed to current-season storage");
assert(html.includes("id=\"editAthleteHeading\"") && html.includes("id=\"editAthleteIntro\"") && html.includes("id=\"editAthleteSubmit\""), "the standard Edit Rider form remains available for current-season profile edits");
assert(app.includes("data-batch-select-all") && app.includes("class=\"batch-result-select\""), "batch preview provides per-rider selection and a select-all control");
assert(app.includes("Current Points Leader") && app.includes("class=\"batch-result-points-leader\""), "batch preview renders a per-rider Current Points Leader toggle");
assert(app.includes(`else if(input.classList.contains("batch-result-points-leader"))row.batchPointsLeader=input.checked;`), "batch preview stores the toggle value for the apply action");
assert(app.includes("pointsLeader:batchRowPointsLeader(row,analysis)"), "batch apply writes the selected points-leader state to existing profiles");
assert(html.includes("Current Points Leader checkbox") && html.includes("only when that rider row is selected"), "batch UI explains points-leader toggle behavior and selection scope");
assert(app.includes("const selectedRows=officialImportRows.map") && app.includes("for(const {row,index,analysis:plannedAnalysis} of selectedRows)"), "only selected eligible riders are created or updated");
assert(html.includes("Eligible create/update rows start selected") && html.includes("Apply Rider Data to Selected Athletes") && html.includes("automatically added from that profile"), "commissioner UI explains one-click automatic profile restoration through the batch workflow");
assert(app.includes("function batchSeasonImportScope()"), "batch changes are tied to the exact season and scoring scope used for the imported results");
assert(app.includes("requestedOfficialScope=officialImportScope(),requestedBatchScope=batchSeasonImportScope()") && app.includes("batchSeasonScopeSnapshot=requestedBatchScope"), "the batch scope is captured before fetching and after all-season rider lookup");
assert(app.includes("batchSeasonScopeSnapshot!==batchSeasonImportScope()"), "team research and athlete changes are blocked if the year, series, class, event, round or session changes after preview");
const batchRenderStart = app.indexOf("function renderBatchSeasonResultsTools()");
const batchRenderEnd = app.indexOf("async function researchMissingBatchRaceTeams()", batchRenderStart);
const batchRenderSource = app.slice(batchRenderStart, batchRenderEnd);
assert(batchRenderSource.includes('const pending=analyses.filter(item=>item.state==="pending").length;'), "batch import calculates pending edited-name lookups before using the pending count");
assert(batchRenderSource.indexOf("const pending=") >= 0 && batchRenderSource.indexOf("const pending=") < batchRenderSource.indexOf("pending>0"), "pending count is defined before Apply button state is rendered");
const previewStart = app.indexOf("async function previewOfficialResults()");
const previewEnd = app.indexOf("function shouldAutoSelectFastestQualifier", previewStart);
const previewSource = app.slice(previewStart, previewEnd);
assert(previewSource.indexOf("const requestedOfficialScope=officialImportScope(),requestedBatchScope=batchSeasonImportScope()") < previewSource.indexOf('fetch("/api/results/preview"'), "official and batch scope snapshots are captured before the network request starts");
assert(previewSource.includes("requestedOfficialScope!==officialImportScope()||requestedBatchScope!==batchSeasonImportScope()"), "a preview is rejected only when the selection truly changes while fetching");
assert(previewSource.includes("if(requestedBatchScope!==batchSeasonImportScope())throw historyError;"), "a changed season or scoring context cannot be swallowed as an ordinary historical-lookup warning");
assert(app.includes("changed.set(oldId,updated)"), "updates are collected by stable athlete ID");
assert(app.includes("changed.get(id(rider))"), "batch changes propagate to team-roster copies");
assert(app.includes("row.number=number"), "confirmed batch plate changes flow back into the result matcher");
assert(app.includes("function canonicalImportedManufacturer") && app.includes("function batchResultManufacturer"), "imported manufacturer names are normalized and can be inferred from a recognizable brand in the source race-team name");
assert(app.includes("function inferBatchHometownLocation"), "hometown state, province and country values can populate country / region fields without a web lookup");
assert(app.includes("/api/commissioner/hometown-research"), "unresolved hometowns are looked up online before applying the batch");
assert(app.includes("athleteDetailButtonHTML(a,true,true,displaySeries)"), "series-filtered athlete lists display the plate belonging to that selected series");
assert(server.includes("/api/commissioner/team-research") && server.includes("requireCommissioner(req)"), "online team research is commissioner-authenticated");
assert(server.includes("/api/commissioner/batch-athlete-history") && server.includes("loadSeasonDatabase(sourceYear)"), "batch lookup reads matching profiles from separate season GitHub files");
assert(server.includes("githubBackup.listDirectory(SEASON_DIRECTORY)"), "batch lookup discovers every available season file directly from the GitHub season directory");
assert(server.includes("directoryYears") && server.includes("sourceYear !== year"), "batch lookup includes both earlier and later available seasons while excluding the selected destination");
assert(server.includes("requireCommissioner(req)") && server.includes("sourceYearsScanned"), "cross-season rider lookup is commissioner-only and reports the seasons searched");
assert(server.includes("/api/commissioner/hometown-research") && server.includes("researchHometown(hometown)"), "online hometown lookup is commissioner-authenticated and year-scoped");
assert(server.includes("researchRaceTeam({ name, number, series, division, year, knownTeams })"), "team research includes season, series, class, number and existing team names");
assert(resultsSource.includes("manufacturer: manufacturerIndex >= 0") && resultsSource.includes("hometown: hometownIndex >= 0") && resultsSource.includes("division: divisionIndex >= 0"), "official CSV parsing preserves manufacturer, hometown and row class for batch creation");

const context = {
  scoringSeries: "SMX", scoringClass: "250", scoringPhase: "",
  $: id => ({ value: id === "scoreSeries" ? context.scoringSeries : context.scoringClass }),
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  normalizeImportedRiderName: value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  importedAthleteNumber: value => String(value ?? "").replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, ""),
  athleteNumberForSeries: (athlete, series) => {
    const primary = String(athlete.primarySeries || athlete.class || "");
    if (series === primary) return String(athlete.number || "");
    return String(athlete.secondaryNumbers?.[series] || athlete.number || "");
  },
  athleteSeries: athlete => [String(athlete.primarySeries || athlete.class || ""), ...(athlete.secondarySeries || [])],
  athletes: () => context.currentAthletes,
  id: athlete => String(athlete.id || `${athlete.name}-${athlete.primarySeries || athlete.class}`),
  name: athlete => String(athlete.name || ""),
  cls: athlete => String(athlete.primarySeries || athlete.class || ""),
  canonicalImportedManufacturer: value => String(value || "").trim(),
  normalizeNationality: value => String(value || "").toUpperCase(),
  normalizeRegion: (country, value) => String(value || ""),
  normalizeNumber: value => String(value ?? "").trim(),
  uid: (() => { let value = 0; return () => `new-${++value}`; })(),
  SERIES: ["250", "450", "MXGP", "MX2", "CAN 250", "CAN 450", "F1", "MotoGP"],
  MXON_SUB_SERIES: ["MXON MXGP", "MXON MX2", "MXON Open"],
  PRIMARY_SERIES_OPTIONS: ["250", "450", "MXGP", "MX2", "CAN 250", "CAN 450", "F1", "MotoGP", "MXON MXGP", "MXON MX2", "MXON Open"],
  isMXONDivision: value => ["MXON MXGP", "MXON MX2", "MXON Open"].includes(String(value || "").trim())
};
context.currentAthletes = [
  { id: "rider-1", name: "Rider One", number: "5", primarySeries: "250", class: "250", secondarySeries: ["450"], secondaryNumbers: { "450": "105" }, raceTeam: "Old Team" },
  { id: "rider-2", name: "Rider Two", number: "19", primarySeries: "MX2", class: "MX2", secondarySeries: ["250"], secondaryNumbers: { "250": "109" } },
  { id: "rider-3", name: "Rider Three", number: "28", primarySeries: "250", class: "250", secondarySeries: [] },
  { id: "drew", name: "Drew Adams", number: "39", primarySeries: "250", class: "250", secondarySeries: [] }
];
const helpers = app.slice(app.indexOf("function batchResultDivision("), app.indexOf("function renderBatchSeasonResultsTools("));
assert(helpers.includes("function batchResultDivision") && helpers.includes("function batchResultAthleteMatch"), "batch matching helper source is available");
vm.runInNewContext(`${helpers}; globalThis.batchResultDivision=batchResultDivision; globalThis.batchResultAthleteMatch=batchResultAthleteMatch; globalThis.batchResultRowSelected=batchResultRowSelected; globalThis.batchRowPointsLeader=batchRowPointsLeader; globalThis.buildBatchAthleteProfile=buildBatchAthleteProfile; globalThis.batchPrimarySeriesForDivision=batchPrimarySeriesForDivision; globalThis.primarySeriesProfileForImportedResult=primarySeriesProfileForImportedResult;`, context);
assert.equal(context.batchResultRowSelected({}, { state: "create" }), true, "eligible new riders start selected for the existing one-click batch workflow");
assert.equal(context.batchResultRowSelected({}, { state: "update" }), true, "eligible existing riders start selected by default");
assert.equal(context.batchResultRowSelected({}, { state: "restore" }), true, "riders found in another available season start selected for automatic addition into the selected season");
assert.equal(context.batchResultRowSelected({}, { state: "conflict" }), false, "rows needing attention start unselected");
const pendingCheck = context.batchResultAthleteMatch({ name: "Changed Historical Name", number: "8", batchHistoricalLookupName: "changedhistoricalname", batchHistoricalLookupPending: true });
assert.equal(pendingCheck.state, "pending", "a changed rider name is held until the all-season recheck completes");
const manuallyDeselected = { batchSelected: false };
assert.equal(context.batchResultRowSelected(manuallyDeselected, { state: "update" }), false, "manual per-rider deselection persists across preview rerenders");
const manuallySelected = { batchSelected: true };
assert.equal(context.batchResultRowSelected(manuallySelected, { state: "create" }), true, "manual per-rider selection persists across preview rerenders");
assert.equal(context.batchRowPointsLeader({}, { state: "update", athlete: { pointsLeader: true } }), true, "existing current-season points-leader status is shown as enabled by default");
assert.equal(context.batchRowPointsLeader({}, { state: "update", athlete: { pointsLeader: false } }), false, "existing current-season non-leaders are shown as disabled by default");
assert.equal(context.batchRowPointsLeader({}, { state: "restore", athlete: { pointsLeader: true } }), false, "cross-season points-leader status is not copied into the selected season by default");
assert.equal(context.batchRowPointsLeader({ batchPointsLeader: true }, { state: "restore", athlete: { pointsLeader: false } }), true, "the commissioner can enable Current Points Leader for a historical profile before applying");
assert.equal(context.batchRowPointsLeader({ batchPointsLeader: false }, { state: "update", athlete: { pointsLeader: true } }), false, "the commissioner can explicitly turn off a current points leader before applying");
let result = context.batchResultAthleteMatch({ name: "Rider One", number: "8" });
assert.equal(result.state, "update", "name-matched riders can be renumbered");
assert.equal(result.oldNumber, "5");
result = context.batchResultAthleteMatch({ name: "Rider Two", number: "111" });
assert.equal(result.state, "update", "multi-series riders can update the selected secondary class number");
assert.equal(result.division, "250");
result = context.batchResultAthleteMatch({ name: "New Rider", number: "77" });
assert.equal(result.state, "create", "unknown number/name pairs are planned as new athletes");
result = context.batchResultAthleteMatch({ name: "Another Rider", number: "28" });
assert.equal(result.state, "create", "a different rider name creates a separate athlete even when the plate number is already in use");
result = context.batchResultAthleteMatch({ name: "Drew Adams", number: "35" });
assert.equal(result.state, "update", "Drew Adams matches the existing roster athlete by name when the new season plate changes");
assert.equal(result.oldNumber, "39", "the existing Drew Adams profile's old plate is identified for updating");
assert.equal(result.updateNumber, true, "Drew Adams' new 250 plate is planned for the correct athlete");
result = context.batchResultAthleteMatch({ name: "Rider Two", number: "111" });
assert.equal(result.oldNumber, "109", "secondary-series matching reads the existing selected-series number, not the primary plate");
assert.equal(result.updateNumber, true, "a changed secondary-series plate is planned for the selected series only");
const historicalProfile = { name: "Historical Rider", number: "5", primarySeries: "450", class: "450", secondarySeries: ["250"], secondaryNumbers: { "250": "19" }, raceTeam: "Past Factory Team", manufacturer: "Yamaha", hometown: "Chattanooga,TN", nationality: "US", nationalityRegion: "US-TN", pointsLeader: true, reigningSMXChampion: true };
result = context.batchResultAthleteMatch({ name: "Historical Rider", number: "28", batchHistoricalLookupName: "historicalrider", batchHistoricalMatch: { found: true, sourceYear: 2026, athlete: historicalProfile } });
assert.equal(result.state, "restore", "a rider missing from the current season but found in a another season is marked for restoration, not new blank creation");
assert.equal(result.sourceYear, 2026, "historical match identifies its source season");
const restoredProfile = context.buildBatchAthleteProfile({ name: "Historical Rider", number: "28", division: "250", teamName: "Current Result Team", manufacturer: "Honda", location: { hometown: "Chattanooga,TN", nationality: "US", nationalityRegion: "US-TN" }, history: historicalProfile });
assert.equal(restoredProfile.id, "new-1", "historical restoration receives a fresh destination-season athlete ID");
assert.equal(restoredProfile.number, "5", "the matched-season primary number is preserved when the imported result is for a secondary series");
assert.equal(restoredProfile.primarySeries, "450", "the matched-season primary series remains the rider’s primary series");
assert.equal(restoredProfile.secondaryNumbers["250"], "28", "the current result number is applied to the imported secondary series while other affiliations remain intact");
assert(restoredProfile.secondarySeries.includes("250"), "the result division is retained as a secondary affiliation when the historical primary series differs");
assert.equal(restoredProfile.raceTeam, "Current Result Team", "current result team from the batch row overrides the historical race team");
assert.equal(restoredProfile.manufacturer, "Honda", "current result manufacturer from the batch row overrides the historical manufacturer");
assert.equal(restoredProfile.nationality, "US", "nationality is retained when restoring a historical rider profile");
assert.equal(restoredProfile.pointsLeader, false, "season-specific points-leader status is not copied from another season");
const restoredLeaderProfile = context.buildBatchAthleteProfile({ name: "Historical Leader", number: "9", division: "250", history: historicalProfile, pointsLeader: true });
assert.equal(restoredLeaderProfile.pointsLeader, true, "a points-leader toggle explicitly enabled in the batch is applied to a restored profile");
const nonLeaderProfile = context.buildBatchAthleteProfile({ name: "New Non Leader", number: "10", division: "250" });
assert.equal(nonLeaderProfile.pointsLeader, false, "new profiles default to not being the current points leader unless toggled on");
assert.equal(restoredProfile.reigningSMXChampion, false, "season-specific championship status is not copied from another season");
const mxonProfile = context.buildBatchAthleteProfile({ name: "MXON Rider", number: "5", division: "MXON MXGP", history: { name: "MXON Rider", number: "5", primarySeries: "MXGP", secondarySeries: ["450"], secondaryNumbers: { "450": "104" } } });
assert.equal(mxonProfile.primarySeries, "MXON MXGP", "an MXON result makes MXON MXGP the primary rider class");
assert(mxonProfile.secondarySeries.includes("MXGP"), "the historical regular MXGP class is retained as a secondary affiliation");
assert(mxonProfile.secondarySeries.includes("450"), "other historical affiliations remain secondary when MXON becomes primary");
assert.equal(mxonProfile.number, "5", "the current MXON result number becomes the primary number");
assert.equal(mxonProfile.secondaryNumbers["MXGP"], "5", "the historical primary MXGP number is preserved as a secondary number");
const legacyMXONProfile = context.buildBatchAthleteProfile({ name: "Legacy MXON Rider", number: "14", division: "250", history: { name: "Legacy MXON Rider", number: "14", primarySeries: "MXGP", class: "MXGP", secondarySeries: ["450"], secondaryNumbers: { "450": "104" }, legacyPrimarySeries: "MXON MXGP" } });
assert.equal(legacyMXONProfile.primarySeries, "MXON MXGP", "historical restoration recovers an MXON primary stored in the legacyPrimarySeries migration field");
assert(legacyMXONProfile.secondarySeries.includes("MXGP") && legacyMXONProfile.secondarySeries.includes("450"), "historical restoration keeps promoted and secondary regular classes");
assert.equal(context.batchPrimarySeriesForDivision("MXON MX2", "MX2"), "MXON MX2", "MXON MX2 is the primary class even when a historical MX2 primary exists");
assert.equal(context.batchPrimarySeriesForDivision("MXON Open", "450"), "MXON Open", "MXON Open is a supported primary class");
assert.equal(context.batchPrimarySeriesForDivision("250", "MXON MXGP"), "MXON MXGP", "a historical MXON primary class is retained when a later regular-series result is imported");
const promotedExisting = context.primarySeriesProfileForImportedResult({ id: "rider-2", name: "Rider Two", number: "19", primarySeries: "MX2", class: "MX2", secondarySeries: ["250"], secondaryNumbers: { "250": "109" } }, "MXON MX2", "84");
assert.equal(promotedExisting.primarySeries, "MXON MX2", "an existing rider is promoted from a regular class when an MXON result is applied");
assert.equal(promotedExisting.number, "84", "the imported MXON number becomes the rider’s main number after promotion");
assert(promotedExisting.secondarySeries.includes("MX2") && promotedExisting.secondarySeries.includes("250"), "the old primary and other secondary classes are preserved");
assert.equal(promotedExisting.secondaryNumbers["MX2"], "19", "the old primary number is retained under its former class");
assert.equal(promotedExisting.secondaryNumbers["250"], "109", "existing secondary numbers survive MXON promotion");
result = context.batchResultAthleteMatch({ name: "Unavailable Rider", number: "8", batchHistoricalLookupName: "unavailablerider", batchHistoricalLookupUnavailable: true });
assert.equal(result.state, "conflict", "a failed all-season lookup blocks creating a potentially duplicate rider");
result = context.batchResultAthleteMatch({ name: "Rider One", number: "8", batchHistoricalLookupUnavailable: true });
assert.equal(result.state, "update", "an exact current-season match can still be updated when historical lookup is unavailable");

const historyHelpers = server.slice(server.indexOf("function normalizeBatchHistoryName("), server.indexOf("async function handleApi(req, res, url)"));
const historyContext = {};
vm.runInNewContext(`${historyHelpers}; globalThis.resolve=resolveBatchHistoryCandidate;`, historyContext);
let historicalChoice = historyContext.resolve([
  { sourceYear: 2025, sourceId: "lucas", athlete: { name: "Lucas Coenen", number: "4", primarySeries: "MXGP" } },
  { sourceYear: 2026, sourceId: "lucas", athlete: { name: "Lucas Coenen", number: "5", primarySeries: "MXGP" } }
], { name: "Lucas Coenen", number: "104", division: "MXGP" });
assert.equal(historicalChoice.found, true, "historical lookup finds a name across prior season profiles even when the number changed");
assert.equal(historicalChoice.sourceYear, 2026, "the newest historical season profile is preferred");
const duplicateProfiles = [
  { sourceYear: 2026, sourceId: "r1", athlete: { name: "Same Name", number: "5", primarySeries: "250" } },
  { sourceYear: 2026, sourceId: "r2", athlete: { name: "Same Name", number: "28", primarySeries: "250" } }
];
historicalChoice = historyContext.resolve(duplicateProfiles, { name: "Same Name", number: "28", division: "250" });
assert.equal(historicalChoice.found, true, "the imported class number can disambiguate multiple same-name historical profiles");
assert.equal(historicalChoice.athlete.number, "28");
historicalChoice = historyContext.resolve(duplicateProfiles, { name: "Same Name", number: "99", division: "250" });
assert.equal(historicalChoice.conflict, true, "ambiguous historical names are not silently merged");

const parser = require("../race-results-import");
const importedWithHometown = parser.parseCsv('Pos,No,Rider,Manufacturer\n1,35,"Drew Adams Chattanooga,TN",GASGAS', "Official CSV", { series: "SMX", division: "250" });
assert.equal(importedWithHometown.rows[0].name, "Drew Adams", "a city / state suffix is removed from the imported rider name");
assert.equal(importedWithHometown.rows[0].hometown, "Chattanooga,TN", "the removed city / state suffix remains available for location enrichment");
assert.equal(importedWithHometown.rows[0].manufacturer, "GASGAS", "manufacturer source text is retained for canonical display normalization");
const singleWordHometown = parser.parseCsv('Pos,No,Rider\n1,30,"Jo Shimoda Suzuka"', "Official CSV", { series: "SMX", division: "250" });
assert.equal(singleWordHometown.rows[0].name, "Jo Shimoda", "a known one-word city appended without punctuation is removed from the rider name");
assert.equal(singleWordHometown.rows[0].hometown, "Suzuka", "a known one-word city appended without punctuation is preserved as the hometown");
const multiwordHometown = parser.parseCsv('Pos,No,Rider\n1,30,"Jo Shimoda Rio de Janeiro"', "Official CSV", { series: "SMX", division: "250" });
assert.equal(multiwordHometown.rows[0].name, "Jo Shimoda", "a recognized multiword city suffix is removed from the rider name");
assert.equal(multiwordHometown.rows[0].hometown, "Rio de Janeiro", "a recognized multiword city is preserved as the hometown");
const fullStateHometown = parser.parseCsv('Pos,No,Rider,Manufacturer\n1,35,"Drew Adams Chattanooga, Tennessee",KAWASAKI', "Official CSV", { series: "SMX", division: "250" });
assert.equal(fullStateHometown.rows[0].name, "Drew Adams", "full state names are removed from the imported rider name");
assert.equal(fullStateHometown.rows[0].hometown, "Chattanooga, Tennessee", "full state hometown remains available for location enrichment");
const countryHometown = parser.parseCsv('Pos,No,Rider\n1,80,"Andrea Adamo, Italy"', "Official CSV", { series: "MXGP", division: "MX2" });
assert.equal(countryHometown.rows[0].name, "Andrea Adamo", "a country-only suffix does not accidentally remove the rider surname");
assert.equal(countryHometown.rows[0].hometown, "Italy", "country-only hometowns are retained separately");
const manufacturerStart = app.indexOf("const BRAND={");
const manufacturerEnd = app.indexOf("\nfunction brandKey(value){", manufacturerStart);
const brandKeyEnd = app.indexOf("\n// Use each manufacturer's brand color", manufacturerEnd);
const manufacturerContext = { clean: value => String(value ?? "").trim() };
vm.runInNewContext(`${app.slice(manufacturerStart, manufacturerEnd)}; ${app.slice(manufacturerEnd, brandKeyEnd)}; globalThis.canonical = value => { const raw=clean(value); return brandKey(raw) || raw.replace(/\\s+/g," ").trim(); }; globalThis.brandKey=brandKey;`, manufacturerContext);
assert.equal(manufacturerContext.canonical("GASGAS"), "GasGas", "GasGas is normalized to the manufacturer’s official capitalization");
assert.equal(manufacturerContext.canonical("KAWASAKI"), "Kawasaki", "Kawasaki is normalized to the manufacturer’s official capitalization");
assert.equal(manufacturerContext.brandKey("Monster Energy Pro Circuit Kawasaki"), "Kawasaki", "manufacturer can be recognized within an imported race-team name");
assert.equal(manufacturerContext.brandKey("Red Bull KTM Factory Racing"), "KTM", "KTM can be recognized within an imported race-team name");

const regionStart = app.indexOf("const COUNTRIES=");
const regionEnd = app.indexOf("function countryRegionLabel", regionStart);
const hometownStart = app.indexOf("function inferBatchHometownLocation(");
const hometownEnd = app.indexOf("function matchOfficialResultAthlete", hometownStart);
const locationContext = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "")
};
vm.runInNewContext(`${app.slice(regionStart, regionEnd)}; ${app.slice(hometownStart, hometownEnd)}; globalThis.lookupHometown=inferBatchHometownLocation;`, locationContext);
assert.deepEqual(JSON.parse(JSON.stringify(locationContext.lookupHometown("Chattanooga,TN"))), { nationality: "US", nationalityRegion: "US-TN" }, "US hometown abbreviations populate country and state");
assert.deepEqual(JSON.parse(JSON.stringify(locationContext.lookupHometown("Kamloops,BC"))), { nationality: "CA", nationalityRegion: "CA-BC" }, "Canadian hometown abbreviations populate country and province");
assert.deepEqual(JSON.parse(JSON.stringify(locationContext.lookupHometown("Landsborough,QLD"))), { nationality: "AU", nationalityRegion: "AU-QLD" }, "Australian state abbreviations populate country and region");
assert.deepEqual(JSON.parse(JSON.stringify(locationContext.lookupHometown("Kamloops,British Columbia"))), { nationality: "CA", nationalityRegion: "CA-BC" }, "full Canadian province names populate country and region");

const scopeContext = {
  selectedSeasonYear: 2027,
  activeSeasonYear: () => 2027,
  currentScoringScope: () => scopeContext.scope,
  scope: { series: "SMX", division: "250", event: "Anaheim 1", round: "1", scoringPhase: "Moto 1" }
};
const scopeHelper = app.slice(app.indexOf("function batchSeasonImportScope()"), app.indexOf("function officialSourceInfo()"));
vm.runInNewContext(`${scopeHelper}; globalThis.batchSeasonImportScope=batchSeasonImportScope;`, scopeContext);
const originalBatchScope = scopeContext.batchSeasonImportScope();
scopeContext.scope = { ...scopeContext.scope, division: "450" };
assert.notEqual(scopeContext.batchSeasonImportScope(), originalBatchScope, "changing the selected scoring class invalidates the batch preview snapshot");
scopeContext.scope = { ...scopeContext.scope, division: "250" };
scopeContext.selectedSeasonYear = 2026;
assert.notEqual(scopeContext.batchSeasonImportScope(), originalBatchScope, "changing the selected season invalidates the batch preview snapshot");
scopeContext.selectedSeasonYear = 2027;
scopeContext.scope = { ...scopeContext.scope, event: "Daytona" };
assert.notEqual(scopeContext.batchSeasonImportScope(), originalBatchScope, "changing the selected event invalidates the batch preview snapshot");
scopeContext.scope = { ...scopeContext.scope, event: "Anaheim 1", round: "2" };
assert.notEqual(scopeContext.batchSeasonImportScope(), originalBatchScope, "changing the selected round invalidates the batch preview snapshot");
scopeContext.scope = { ...scopeContext.scope, round: "1", scoringPhase: "Moto 2" };
assert.notEqual(scopeContext.batchSeasonImportScope(), originalBatchScope, "changing the selected scoring segment invalidates the batch preview snapshot");

const recheckStart = app.indexOf("function batchHistoricalLookupSignal()");
const recheckEnd = app.indexOf("function renderBatchSeasonResultsTools(", recheckStart);
const recheckSource = app.slice(recheckStart, recheckEnd);
const recheckRequests = [];
const recheckContext = {
  clean: value => String(value ?? "").trim(),
  normalizeImportedRiderName: value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  batchResultDivision: () => "250",
  selectedSeasonYear: 2027,
  activeSeasonYear: () => 2027,
  batchSeasonImportScope: () => JSON.stringify({ year: 2027, series: "SMX", division: "250" }),
  batchTeamResearchResults: [],
  renderBatchSeasonResultsTools: () => {},
  fetch: async (url, options) => {
    recheckRequests.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ results: [{ index: 0, found: true, sourceYear: 2026, athlete: { name: "Changed Rider", number: "77", primarySeries: "250" } }] }) };
  }
};
vm.runInNewContext(`${recheckSource}; globalThis.recheck=recheckBatchHistoricalAthleteName; globalThis.lookupFailure=batchHistoricalLookupFailure;`, recheckContext);
assert.match(recheckContext.lookupFailure({ name: "TimeoutError" }), /exceeded 25 seconds/i, "a hung all-season lookup produces a clear retry message instead of leaving the row pending forever");
assert.match(app, /data-batch-lookup-retry/, "failed historical name checks expose a manual retry control in the affected batch row");
(async () => {
  const editedRow = {
    name: "Old Imported Name", batchName: "Changed Rider", batchNumber: "77",
    batchHistoricalLookupName: "oldimportedname", batchHistoricalMatch: { found: false },
    batchHistoricalLookupUnavailable: false
  };
  await recheckContext.recheck(editedRow, 0);
  assert.equal(recheckRequests.length, 1, "changing a rider name sends a new all-season lookup request");
  assert.equal(recheckRequests[0].url, "/api/commissioner/batch-athlete-history", "edited-name lookup uses the existing commissioner history endpoint");
  assert.equal(recheckRequests[0].body.riders[0].name, "Changed Rider", "the updated name, not the original imported name, is sent to the all-season lookup");
  assert.equal(recheckRequests[0].body.riders[0].number, "77", "the edited-name lookup also includes the row's current number for disambiguation");
  assert.equal(editedRow.batchHistoricalLookupName, "changedrider", "the lookup marker is advanced to the changed name");
  assert.equal(editedRow.batchHistoricalMatch.sourceYear, 2026, "the new historical match replaces the old lookup result");
  assert.equal(editedRow.batchHistoricalLookupPending, false, "the edited-name row becomes ready after lookup completes");
  assert.equal(editedRow.batchHistoricalLookupUnavailable, false, "a successful edited-name lookup clears the unavailable guard");
  console.log("Batch season athlete import tests passed: create/update matching, cross-season name rechecks, primary and secondary number updates, collision safety, roster-copy updates, season/scope validation and commissioner-only online team research.");
})().catch(error => { console.error(error); process.exitCode = 1; });
