"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const registryStart = app.indexOf("const RACE_TEAM_BRANDS={");
const registryEnd = app.indexOf("\n};\nfunction raceTeamBrand", registryStart) + 3;
assert(registryStart >= 0 && registryEnd > registryStart, "race-team logo registry exists");
const registrySource = app.slice(registryStart, registryEnd);
const raceTeamStart = app.indexOf("function raceTeamBrand(value){");
const raceTeamEnd = app.indexOf("\nfunction isTeamColorSeries", raceTeamStart);
const historicalStart = app.indexOf("function isHistoricalTeamColorSeries(record){");
const historicalBrandEnd = app.indexOf("\nfunction historicalSelectedAthleteHTML", historicalStart);
assert(raceTeamStart >= 0 && raceTeamEnd > raceTeamStart, "race-team resolver exists");
assert(historicalStart >= 0 && historicalBrandEnd > historicalStart, "historical selected-team renderer exists");
const context = {
  BRAND: { Mercedes: { image: "https://upload.wikimedia.org/wikipedia/commons/9/98/Mercedes-Benz_Star_%281969-1986%2C_2025-%29.svg", fit: "square" } },
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  esc: value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
};
vm.runInNewContext(`${registrySource}\n${app.slice(raceTeamStart, raceTeamEnd)}\n${app.slice(historicalStart, historicalBrandEnd)}\nglobalThis.__test={RACE_TEAM_BRANDS,raceTeamBrand,isHistoricalTeamColorSeries,historicalTeamBrandConfig,historicalSelectedBrandHTML};`, context);
const brands = context.__test.RACE_TEAM_BRANDS;
// These are the image sources the site used before the broken local-SVG replacement.
const expected = {
  "Ferrari": "https://cdn.simpleicons.org/ferrari/DC0000",
  "McLaren": "https://cdn.simpleicons.org/mclaren/D95B00",
  "Mercedes AMG Petronas": context.BRAND.Mercedes.image,
  "Red Bull Racing": "https://cdn.simpleicons.org/redbull/001E62",
  "Racing Bulls": "https://cdn.simpleicons.org/redbull/001E62",
  "Ducati Lenovo Team": "https://cdn.simpleicons.org/ducati/800020",
  "Honda HRC Castrol": "https://global.honda/en/wingmark/assets/img/2dlogo/7.webp",
  "Monster Energy Yamaha MotoGP": "https://3.bp.blogspot.com/-Y_Pw6SK7wM8/VtbvwDNlfwI/AAAAAAAAOhY/n99f-418EnE/s1600/logo-yamaha-tuning_forks.jpg",
  "Pertamina Enduro VR46 Racing Team": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Pertamina_Enduro_VR46_Racing_Team_-_logo_2024_updated.jpg",
  "Prima Pramac Yamaha MotoGP": "https://www.yamahamotogp.com/assets/img/team/ppym-logo.png",
  "Red Bull KTM Tech3": "https://www.teamtech3.fr/Tech3-team-logo-2025.jpg"
};
for (const [team, image] of Object.entries(expected)) {
  assert.ok(brands[team], `${team} mapping exists`);
  assert.equal(brands[team].image, image, `${team} uses its original logo image, not a replacement wordmark`);
}
assert.equal(context.__test.isHistoricalTeamColorSeries({series:"F1",division:"450"}), true, "F1 history uses race-team logos despite legacy division labels");
assert.equal(context.__test.isHistoricalTeamColorSeries({series:"MotoGP",division:"MotoGP Sprint"}), true, "MotoGP history uses race-team logos");
assert.equal(context.__test.isHistoricalTeamColorSeries({series:"SMX",division:"450"}), false, "SMX retains manufacturer-logo behavior");
const f1Config = context.__test.historicalTeamBrandConfig({series:"F1",division:"450",riderRaceTeam:"Mercedes"});
assert.equal(f1Config.image, expected["Mercedes AMG Petronas"], "short F1 team names resolve to the original real logo");
const motoConfig = context.__test.historicalTeamBrandConfig({series:"MotoGP",division:"MotoGP",riderRaceTeam:"Ducati"});
assert.equal(motoConfig.image, expected["Ducati Lenovo Team"], "short MotoGP team names resolve to the original real logo");
const f1Html = context.__test.historicalSelectedBrandHTML({series:"F1",division:"450",riderRaceTeam:"Mercedes"}, true);
assert.match(f1Html, /src="https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//, "F1 selected-athlete panel renders the original Mercedes star logo");
assert.doesNotMatch(f1Html, /MERCEDES|Mercedes AMG|historical-race-selected-brand-fallback/, "F1 panel does not substitute a wordmark or text fallback");
const motoHtml = context.__test.historicalSelectedBrandHTML({series:"MotoGP",division:"MotoGP",riderRaceTeam:"Ducati"}, true);
assert.match(motoHtml, /src="https:\/\/cdn\.simpleicons\.org\/ducati\/800020"/, "MotoGP selected-athlete panel renders the original Ducati emblem");
assert.doesNotMatch(motoHtml, /DUCATI|Ducati Lenovo|historical-race-selected-brand-fallback/, "MotoGP panel does not substitute a wordmark or text fallback");
assert.match(css, /historical-race-selected-brand-logo-wrap\{[^}]*background:#FFFFFF/i, "desktop selected-athlete logo tile always has a white background");
assert.match(css, /historical-race-selected-brand-logo-wrap\{[^}]*background:#FFFFFF[^}]*\}/i, "selected-athlete logo tile stays white in the responsive styles");
console.log("Historical F1/MotoGP logos passed: restored original emblem assets, short-name matching, no wordmark fallbacks and white selected-panel background.");
