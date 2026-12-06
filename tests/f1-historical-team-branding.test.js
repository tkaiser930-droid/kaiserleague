"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const cases = [
  { label: "Renault", color: "#F6D500", asset: "renault.svg", aliases: ["renaultF1Team:\"Renault\"", "renaultSportF1Team:\"Renault\""] },
  { label: "Kick Sauber", color: "#39FF14", asset: "kick-sauber.svg", aliases: ["kickSauber:\"Kick Sauber\"", "stakeF1TeamKickSauber:\"Kick Sauber\""] },
  { label: "AlphaTauri", color: "#737B84", asset: "alphatauri.svg", aliases: ["scuderiaAlphaTauri:\"AlphaTauri\"", "alphaTauriF1Team:\"AlphaTauri\""] },
  { label: "Alfa Romeo", color: "#8A1538", asset: "alfa-romeo.svg", aliases: ["alfaRomeoRacing:\"Alfa Romeo\"", "alfaRomeoRacingOrlen:\"Alfa Romeo\""] },
  { label: "Racing Point", color: "#E5007D", asset: "bwt-racing-point.svg", aliases: ["bwtRacingPoint:\"Racing Point\"", "sportPesaRacingPoint:\"Racing Point\""] }
];
for (const item of cases) {
  const entry = app.match(new RegExp('"' + item.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"\s*:\s*\{([^}]+)\}', "m"));
  assert.ok(entry, `${item.label} race-team brand configuration exists`);
  assert.ok(entry[1].includes(item.color), `${item.label} uses its requested color`);
  assert.ok(entry[1].includes(item.asset), `${item.label} references its local logo`);
  for (const alias of item.aliases) assert.ok(app.includes(alias), `${item.label} recognizes alias ${alias}`);
  const assetPath = path.join(root, "assets", "logos", "race-teams", item.asset);
  assert.ok(fs.existsSync(assetPath), `${item.label} logo asset exists`);
  const svg = fs.readFileSync(assetPath, "utf8");
  assert.match(svg, /^<svg[\s>]/, `${item.label} logo is an SVG`);
  assert.match(svg, /aria-label=/, `${item.label} logo has an accessible label`);
}
const renaultSvg = fs.readFileSync(path.join(root, "assets", "logos", "race-teams", "renault.svg"), "utf8");
assert.doesNotMatch(renaultSvg, /<text\b/i, "Renault logo is symbol-only with no text");
assert.match(app, /"Renault"\s*:\s*\{[^}]*fit":"square"/, "Renault logo uses square symbol sizing");
assert.match(app, /kickSauber:"Kick Sauber"/, "Kick Sauber alias no longer resolves to Audi");
assert.match(app, /function raceTeamBrand\(value\)/, "race team brand lookup remains the shared branding path");
console.log("F1 historical team logo and color tests passed.");
