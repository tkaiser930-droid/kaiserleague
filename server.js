"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { URL } = require("url");
const { createGithubBackup } = require("./github-backup");
const { fetchOfficialResults } = require("./race-results-import");
const { researchRaceTeam } = require("./race-team-research");
const { researchHometown } = require("./hometown-research");

const ROOT = __dirname;
const githubBackup = createGithubBackup(ROOT);
const PORT = Number(process.env.PORT || 10000);
const HOST = process.env.HOST || "0.0.0.0";
const MIN_SEASON_YEAR = 2010;
const MAX_SEASON_YEAR = 2099;
const DEFAULT_ACTIVE_YEAR = Number(process.env.KF_ACTIVE_SEASON || 2027);
const BUILD_ID = "kf-rider-profile-image-20261227f";
const RESULTS_ARCHIVE_URL = (() => {
  const configured = String(process.env.KF_RESULTS_ARCHIVE_URL || "").trim();
  if (!configured) return "";
  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Only HTTP(S) URLs are supported.");
    parsed.hash = "";
    return parsed.toString();
  } catch (error) {
    console.warn("KF_RESULTS_ARCHIVE_URL is invalid; athlete links will use the built-in default:", error.message);
    return "";
  }
})();
const SEASON_DIRECTORY = safeRelativePath(process.env.GITHUB_SEASON_DIRECTORY || "league-data/seasons");
const SEASON_INDEX_PATH = safeRelativePath(process.env.GITHUB_SEASON_INDEX_PATH || "league-data/season-index.json");
if (!SEASON_DIRECTORY || !SEASON_INDEX_PATH) throw new Error("GitHub season paths must be safe repository-relative paths.");
const LEGACY_DATA_PATH = process.env.GITHUB_DATA_PATH || "league-data/league-data.json";
const INDEXED_SEASON_KEYS = [
  "kaiserFantasyAthletes", "kaiserFantasyTeams", "kaiserFantasyScores",
  "kaiserFantasyTrades", "kaiserFantasyDraftState", "kaiserFantasyDraftSettings",
  "kaiserFantasySchedule"
];
const KEYS = new Set(INDEXED_SEASON_KEYS);
const COMMISSIONER_SESSION_COOKIE = "kf_commissioner_session";
const COMMISSIONER_SESSION_MS = 12 * 60 * 60 * 1000;
const COMMISSIONER_PASSWORD = process.env.COMMISSIONER_PASSWORD || process.env.GITHUB_BACKUP_PASSWORD || "TR3#$21a930T";
const SESSION_SECRET = process.env.COMMISSIONER_SESSION_SECRET || process.env.GITHUB_BACKUP_PASSWORD || process.env.GITHUB_TOKEN || "Kaiser-Family-Fantasy-Commissioner-Session";

let activeYear = validYear(DEFAULT_ACTIVE_YEAR) ? DEFAULT_ACTIVE_YEAR : 2027;
let seasonIndex = { version: 1, activeYear, seasons: {} };
let indexLoaded = false;
let indexLoadPromise = null;
const seasonCache = new Map();
const seasonLoadPromises = new Map();
const seasonRemoteVersions = new Map();
const seasonBaseSavedAt = new Map();
const seasonOverlayCache = new Map();
const seasonOverlayLoadPromises = new Map();
const seasonOverlayRemoteVersions = new Map();
let githubOperationQueue = Promise.resolve();
let githubAutoLastError = "";
let githubIndexSaveFailed = false;
let githubAutoLastAt = "";
let githubLastSync = { source: "not checked", at: "", message: "" };
const publicHistoryCache = new Map();
const scoreSummaryCache = new Map();
// Static files do not change during a running deployment. Keep their bytes and
// pre-compressed variants in memory so repeat page loads avoid disk reads and
// compression work.
const staticAssetCache = new Map();
// Cross-season batch matching only needs athlete profiles, not the large score
// ledger. Keep a small per-year profile cache and coalesce simultaneous lookups.
const batchAthleteProfileCache = new Map();
const batchAthleteProfilePromises = new Map();
const BATCH_ATHLETE_PROFILE_CACHE_MS = 5 * 60 * 1000;
let batchHistoryDirectoryCache = null;
let batchHistoryDirectoryPromise = null;
const BATCH_HISTORY_DIRECTORY_CACHE_MS = 2 * 60 * 1000;

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon"
};

function safeRelativePath(value) {
  const clean = String(value || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean || clean.includes("\0") || clean.split("/").some(part => !part || part === "." || part === "..")) return null;
  return clean;
}
function validYear(value) {
  const year = Number(value);
  return Number.isInteger(year) && year >= MIN_SEASON_YEAR && year <= MAX_SEASON_YEAR;
}
function savedSnapshotFlag(value) {
  if (value === true || value === 1) return true;
  return typeof value === "string" && ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
}
const ATHLETE_PROFILE_IMAGE_MAX_DATA_URL_LENGTH = 1400000;
const ATHLETE_PROFILE_IMAGE_MAX_BYTES = 1024 * 1024;
const ATHLETE_PROFILE_IMAGE_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;
function profileImageValidationError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}
function athleteProfileImageBytesMatchType(type, bytes) {
  if (!bytes.length) return false;
  if (type === "jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "png") return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (type === "gif") return bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"));
  if (type === "webp") return bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  return false;
}
function athleteProfileImageError(value, label = "Athlete") {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return `${label} profile image must be a base64 image data URL.`;
  const image = value.trim();
  if (image.length > ATHLETE_PROFILE_IMAGE_MAX_DATA_URL_LENGTH) return `${label} profile image is too large (maximum ${Math.floor(ATHLETE_PROFILE_IMAGE_MAX_BYTES / 1024)} KB).`;
  const match = image.match(ATHLETE_PROFILE_IMAGE_DATA_URL_PATTERN);
  if (!match || match[2].length % 4 !== 0) return `${label} profile image must be a JPG, PNG, WebP, or GIF data URL.`;
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > ATHLETE_PROFILE_IMAGE_MAX_BYTES) return `${label} profile image is too large (maximum ${Math.floor(ATHLETE_PROFILE_IMAGE_MAX_BYTES / 1024)} KB).`;
  if (!athleteProfileImageBytesMatchType(match[1], bytes)) return `${label} profile image does not match its declared image format.`;
  return "";
}
function validateAthleteProfileImageRecord(record, label = "Athlete") {
  if (!record || typeof record !== "object" || Array.isArray(record)) return;
  const identity = String(record.name || record.riderName || record.id || record.riderId || "").trim();
  const error = athleteProfileImageError(record.profileImage, identity ? `${label} ${identity}` : label);
  if (error) throw profileImageValidationError(error);
}
function assertValidProfileImagesInState(state, keys = ["kaiserFantasyAthletes", "kaiserFantasyTeams"]) {
  if (!state || typeof state !== "object") return;
  if (keys.includes("kaiserFantasyAthletes") && Array.isArray(state.kaiserFantasyAthletes)) {
    for (const athlete of state.kaiserFantasyAthletes) validateAthleteProfileImageRecord(athlete, "Athlete");
  }
  if (keys.includes("kaiserFantasyTeams") && Array.isArray(state.kaiserFantasyTeams)) {
    for (const team of state.kaiserFantasyTeams) {
      if (!team || typeof team !== "object" || !Array.isArray(team.roster)) continue;
      for (const athlete of team.roster) validateAthleteProfileImageRecord(athlete, "Roster athlete");
    }
  }
}
// Full profile images stay in the GitHub-backed season file, but ordinary
// page loads receive only a tiny availability marker. The browser requests a
// single image from /api/state/profile-image when that rider is opened.
function athleteProfileImageValue(record) {
  const image = typeof record?.profileImage === "string" ? record.profileImage.trim() : "";
  return image && !athleteProfileImageError(image) ? image : "";
}
function athleteProfileImageCandidate(record) {
  const image = typeof record?.profileImage === "string" ? record.profileImage.trim() : "";
  if (!image || image.length > ATHLETE_PROFILE_IMAGE_MAX_DATA_URL_LENGTH) return false;
  const match = image.match(ATHLETE_PROFILE_IMAGE_DATA_URL_PATTERN);
  if (!match || match[2].length % 4 !== 0) return false;
  const padding = match[2].endsWith("==") ? 2 : match[2].endsWith("=") ? 1 : 0;
  const bytes = match[2].length / 4 * 3 - padding;
  return bytes > 0 && bytes <= ATHLETE_PROFILE_IMAGE_MAX_BYTES;
}
function publicAthleteProfileRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return record;
  const copy = { ...record };
  const available = athleteProfileImageCandidate(record);
  delete copy.profileImage;
  delete copy.profileImageAvailable;
  if (available) copy.profileImageAvailable = true;
  return copy;
}
function publicTeamProfileRecord(team) {
  if (!team || typeof team !== "object" || Array.isArray(team)) return team;
  const copy = { ...team };
  delete copy.profileImage;
  delete copy.profileImageAvailable;
  if (Array.isArray(team.roster)) copy.roster = team.roster.map(publicAthleteProfileRecord);
  return copy;
}
function publicStateValueForClient(key, value) {
  if (key === "kaiserFantasyAthletes" && Array.isArray(value)) return value.map(publicAthleteProfileRecord);
  if (key === "kaiserFantasyTeams" && Array.isArray(value)) return value.map(publicTeamProfileRecord);
  return value;
}
function publicStateForClient(state, { includeProfileImages = false, excludeScores = false } = {}) {
  const source = state && typeof state === "object" && !Array.isArray(state) ? state : {};
  const out = includeProfileImages ? { ...source } : {
    ...source,
    ...(Array.isArray(source.kaiserFantasyAthletes) ? { kaiserFantasyAthletes: publicStateValueForClient("kaiserFantasyAthletes", source.kaiserFantasyAthletes) } : {}),
    ...(Array.isArray(source.kaiserFantasyTeams) ? { kaiserFantasyTeams: publicStateValueForClient("kaiserFantasyTeams", source.kaiserFantasyTeams) } : {})
  };
  if (excludeScores) delete out.kaiserFantasyScores;
  return out;
}
function athleteProfileImageKeys(record) {
  const keys = [];
  const rawId = String(record?.id ?? record?.riderId ?? "").trim();
  if (rawId) keys.push(`id:${rawId}`);
  const name = normalizedName(record?.name || record?.riderName);
  if (name) keys.push(`name:${name}|${normalizedName(record?.primarySeries || record?.class || record?.riderClass)}`);
  return keys;
}
function buildAthleteProfileImageLookup(records) {
  const lookup = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const image = athleteProfileImageValue(record);
    if (!image) continue;
    for (const key of athleteProfileImageKeys(record)) if (!lookup.has(key)) lookup.set(key, image);
  }
  return lookup;
}
function lookupAthleteProfileImage(lookup, record) {
  for (const key of athleteProfileImageKeys(record)) {
    if (lookup && lookup.has(key)) return lookup.get(key);
  }
  return "";
}
function hydrateAthleteProfileImageRecord(record, sources = []) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return record;
  const copy = { ...record };
  const keepExisting = copy.profileImageAvailable === true;
  delete copy.profileImageAvailable;
  if (typeof copy.profileImage === "string") {
    const image = copy.profileImage.trim();
    if (image) copy.profileImage = image;
    else delete copy.profileImage;
    return copy;
  }
  if (copy.profileImage !== null && copy.profileImage !== undefined) return copy;
  if (keepExisting) {
    for (const source of sources) {
      if (typeof source === "string" && source) { copy.profileImage = source; break; }
      const image = source && typeof source === "object" ? athleteProfileImageValue(source) : "";
      if (image) { copy.profileImage = image; break; }
    }
  }
  return copy;
}
function hydrateStateProfileImages(database, incomingState) {
  const incoming = incomingState && typeof incomingState === "object" && !Array.isArray(incomingState) ? incomingState : {};
  const result = { ...incoming };
  const oldState = database?.state && typeof database.state === "object" ? database.state : {};
  const oldAthletes = Array.isArray(oldState.kaiserFantasyAthletes) ? oldState.kaiserFantasyAthletes : [];
  const oldTeams = Array.isArray(oldState.kaiserFantasyTeams) ? oldState.kaiserFantasyTeams : [];
  const oldLookup = buildAthleteProfileImageLookup([...oldAthletes, ...oldTeams.flatMap(team => Array.isArray(team?.roster) ? team.roster : [])]);
  if (Array.isArray(incoming.kaiserFantasyAthletes)) {
    result.kaiserFantasyAthletes = incoming.kaiserFantasyAthletes.map(record => hydrateAthleteProfileImageRecord(record, [lookupAthleteProfileImage(oldLookup, record)]));
  }
  if (Array.isArray(incoming.kaiserFantasyTeams)) {
    const incomingMasterLookup = buildAthleteProfileImageLookup(Array.isArray(result.kaiserFantasyAthletes) ? result.kaiserFantasyAthletes : oldAthletes);
    const oldTeamLookup = new Map(oldTeams.map(team => [seasonEntityId("kaiserFantasyTeams", team), team]));
    result.kaiserFantasyTeams = incoming.kaiserFantasyTeams.map(team => {
      if (!team || typeof team !== "object" || Array.isArray(team)) return team;
      const copy = { ...team };
      delete copy.profileImage;
      delete copy.profileImageAvailable;
      if (!Array.isArray(team.roster)) return copy;
      const oldTeam = oldTeamLookup.get(seasonEntityId("kaiserFantasyTeams", team));
      const oldRosterLookup = buildAthleteProfileImageLookup(Array.isArray(oldTeam?.roster) ? oldTeam.roster : []);
      copy.roster = team.roster.map(rider => hydrateAthleteProfileImageRecord(rider, [
        lookupAthleteProfileImage(oldRosterLookup, rider),
        lookupAthleteProfileImage(incomingMasterLookup, rider),
        lookupAthleteProfileImage(oldLookup, rider)
      ]));
      return copy;
    });
  }
  return result;
}
function hydrateEntityPatchProfileImages(database, key, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const oldState = database?.state && typeof database.state === "object" ? database.state : {};
  const oldAthletes = Array.isArray(oldState.kaiserFantasyAthletes) ? oldState.kaiserFantasyAthletes : [];
  const oldTeams = Array.isArray(oldState.kaiserFantasyTeams) ? oldState.kaiserFantasyTeams : [];
  if (key === "kaiserFantasyAthletes") {
    const oldLookup = buildAthleteProfileImageLookup([...oldAthletes, ...oldTeams.flatMap(team => Array.isArray(team?.roster) ? team.roster : [])]);
    return hydrateAthleteProfileImageRecord(value, [lookupAthleteProfileImage(oldLookup, value)]);
  }
  if (key === "kaiserFantasyTeams") {
    const copy = { ...value };
    delete copy.profileImage;
    delete copy.profileImageAvailable;
    if (!Array.isArray(value.roster)) return copy;
    const oldLookup = buildAthleteProfileImageLookup([...oldAthletes, ...oldTeams.flatMap(team => Array.isArray(team?.roster) ? team.roster : [])]);
    const oldTeam = oldTeams.find(team => seasonEntityId("kaiserFantasyTeams", team) === seasonEntityId("kaiserFantasyTeams", value));
    const oldRosterLookup = buildAthleteProfileImageLookup(Array.isArray(oldTeam?.roster) ? oldTeam.roster : []);
    const oldMasterLookup = buildAthleteProfileImageLookup(oldAthletes);
    copy.roster = value.roster.map(rider => hydrateAthleteProfileImageRecord(rider, [
      lookupAthleteProfileImage(oldRosterLookup, rider),
      lookupAthleteProfileImage(oldMasterLookup, rider),
      lookupAthleteProfileImage(oldLookup, rider)
    ]));
    return copy;
  }
  return value;
}
function findAthleteProfileImageRecord(state, request = {}) {
  const wantedId = String(request.id ?? "").trim();
  const wantedName = normalizedName(request.name || "");
  const wantedClass = normalizedName(request.athleteClass || request.class || "");
  const matches = list => {
    if (wantedId) {
      const byId = list.find(athlete => String(athlete?.id ?? athlete?.riderId ?? "").trim() === wantedId);
      if (byId) return byId;
    }
    if (!wantedName) return null;
    const named = list.filter(athlete => normalizedName(athlete?.name || athlete?.riderName) === wantedName);
    if (!wantedClass) return named.length === 1 ? named[0] : (named[0] || null);
    const classMatches = named.filter(athlete => [athlete?.primarySeries, athlete?.class, athlete?.riderClass].some(value => normalizedName(value) === wantedClass));
    return classMatches.length ? classMatches[0] : null;
  };
  const roster = Array.isArray(state?.kaiserFantasyTeams) ? state.kaiserFantasyTeams.flatMap(team => Array.isArray(team?.roster) ? team.roster : []) : [];
  return matches(Array.isArray(state?.kaiserFantasyAthletes) ? state.kaiserFantasyAthletes : []) || matches(roster);
}
function seasonPath(year) { return `${SEASON_DIRECTORY}/${Number(year)}.json.gz`; }
function seasonOverlayPath(year, kind = "state") { return `${SEASON_DIRECTORY}/${Number(year)}-${kind}-overrides.json.gz`; }
function legacySeasonPath(year) { return `${SEASON_DIRECTORY}/${Number(year)}.json`; }
function emptyState() {
  return {
    kaiserFantasyAthletes: [], kaiserFantasyTeams: [], kaiserFantasyScores: [],
    kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] },
    kaiserFantasyDraftSettings: {}, kaiserFantasySchedule: []
  };
}
function emptyDatabase(year) {
  const target = Number(year);
  // Every non-current year is an archived season. There is no separate
  // historical-workspace lifecycle: a past year is the same editable archive
  // that the active season becomes when it is archived.
  return { version: 1, seasonYear: target, archived: target < activeYear, state: emptyState(), keyUpdatedAt: {}, savedAt: 0 };
}
function send(res, status, data, type = "application/json; charset=utf-8", extraHeaders = {}) {
  const headers = { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extraHeaders };
  let payload = type.startsWith("application/json") ? Buffer.from(JSON.stringify(data)) : (Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? "")));
  // Large JSON season files compress very well. Negotiate gzip transparently so
  // admin/history requests do not transfer the full multi-megabyte payload uncompressed.
  if (type.startsWith("application/json") && payload.length >= 1024 && /\bgzip\b/i.test(String(res.req?.headers?.["accept-encoding"] || ""))) {
    payload = zlib.gzipSync(payload, { level: 4 });
    headers["Content-Encoding"] = "gzip";
    headers["Vary"] = headers["Vary"] ? `${headers["Vary"]}, Accept-Encoding` : "Accept-Encoding";
  }
  headers["Content-Length"] = payload.length;
  res.writeHead(status, headers);
  res.end(payload);
}
function queueGithubOperation(operation) {
  const job = githubOperationQueue.then(operation);
  githubOperationQueue = job.catch(() => {});
  return job;
}
function onlyKnownState(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const key of KEYS) if (Object.prototype.hasOwnProperty.call(input, key)) out[key] = input[key];
  return out;
}
function timestampMs(value) {
  if (typeof value === "string") return Date.parse(value) || 0;
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? number : 0;
}
function maxKeyTimestamp(keyUpdatedAt) {
  return Math.max(0, ...Object.values(keyUpdatedAt || {}).map(value => Number(value) || 0));
}
function normalizeDatabase(input, year, fallbackTimestamp = 0) {
  const keyUpdatedAt = input?.keyUpdatedAt && typeof input.keyUpdatedAt === "object" && !Array.isArray(input.keyUpdatedAt) ? input.keyUpdatedAt : {};
  const savedAt = timestampMs(input?.savedAt) || maxKeyTimestamp(keyUpdatedAt) || Number(fallbackTimestamp) || 0;
  const state = { ...emptyState(), ...onlyKnownState(input?.state) };
  return {
    version: 1,
    seasonYear: Number(year),
    archived: Number(year) < Number(activeYear) || !!input?.archived,
    archivedAt: input?.archivedAt || "",
    state,
    keyUpdatedAt: { ...keyUpdatedAt },
    savedAt
  };
}
function stateSignature(value) {
  return JSON.stringify({ version: value.version, seasonYear: value.seasonYear, archived: value.archived, state: value.state, keyUpdatedAt: value.keyUpdatedAt });
}
function formatVancouverDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value ?? "");
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Vancouver", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
}
function parseCookies(req) {
  const result = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    try { result[name] = decodeURIComponent(part.slice(index + 1).trim()); } catch {}
  }
  return result;
}
function timingSafeEqualText(leftText, rightText) {
  const left = Buffer.from(String(leftText || ""));
  const right = Buffer.from(String(rightText || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function sessionSignature(issuedAt) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(String(issuedAt)).digest("hex");
}
function commissionerAuthenticated(req) {
  const token = parseCookies(req)[COMMISSIONER_SESSION_COOKIE] || "";
  const [issuedAtText, signature] = token.split(".");
  const issuedAt = Number(issuedAtText);
  if (!Number.isFinite(issuedAt) || !signature || Date.now() - issuedAt > COMMISSIONER_SESSION_MS || issuedAt > Date.now() + 60_000) return false;
  return timingSafeEqualText(sessionSignature(issuedAt), signature);
}
function commissionerCookie(req, clear = false) {
  const secure = req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production";
  return `${COMMISSIONER_SESSION_COOKIE}=${clear ? "" : encodeURIComponent(`${Date.now()}.${sessionSignature(Date.now())}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : Math.floor(COMMISSIONER_SESSION_MS / 1000)}${secure ? "; Secure" : ""}`;
}
function requireCommissioner(req) {
  if (commissionerAuthenticated(req)) return true;
  const error = new Error("Commissioner sign-in is required to access or edit previous seasons.");
  error.status = 401;
  throw error;
}
function requireYearAccess(req, year) {
  if (Number(year) !== Number(activeYear)) requireCommissioner(req);
}
function selectedYear(url) {
  const raw = url.searchParams.get("year");
  if (!raw) return Number(activeYear);
  if (!validYear(raw)) {
    const error = new Error(`Season year must be between ${MIN_SEASON_YEAR} and ${MAX_SEASON_YEAR}.`);
    error.status = 400;
    throw error;
  }
  return Number(raw);
}

async function ensureIndexLoaded() {
  if (indexLoaded) return;
  if (!indexLoadPromise) {
    indexLoadPromise = (async () => {
      const remote = await githubBackup.getJsonFile(SEASON_INDEX_PATH);
      if (remote.found) {
        const value = remote.data;
        const candidate = Number(value.activeYear);
        if (validYear(candidate)) activeYear = candidate;
        seasonIndex = {
          version: 1,
          activeYear,
          seasons: value.seasons && typeof value.seasons === "object" && !Array.isArray(value.seasons) ? value.seasons : {}
        };
      } else {
        seasonIndex = { version: 1, activeYear, seasons: {} };
      }
      indexLoaded = true;
    })();
  }
  try { await indexLoadPromise; } finally { indexLoadPromise = null; }
}
async function persistSeasonIndex(message = "Kaiser Family Fantasy SMX: update season index") {
  seasonIndex.activeYear = activeYear;
  try {
    await queueGithubOperation(() => githubBackup.saveJsonFile(seasonIndex, message, SEASON_INDEX_PATH));
    githubIndexSaveFailed = false;
    githubAutoLastError = "";
  } catch (error) {
    githubIndexSaveFailed = true;
    githubAutoLastError = `GitHub season-index save failed: ${error.message || "Unknown GitHub error"}`;
    throw error;
  }
}
async function getSeasonRemote(year, requestOptions = {}) {
  const compressedPath = seasonPath(year);
  const compressed = await githubBackup.getLatestLeagueData(compressedPath, requestOptions);
  if (compressed.found) return compressed;
  // One-time backward compatibility: existing LeagueSave repositories contain
  // plain `YYYY.json` files. Read them as-is; the next save writes `YYYY.json.gz`
  // and thereafter result saves update the compressed file only.
  const legacy = await githubBackup.getLatestLeagueData(legacySeasonPath(year), requestOptions);
  return legacy.found ? legacy : compressed;
}
function rememberSeasonRemoteVersion(year, remote) {
  if (!remote) return;
  const destinationPath = seasonPath(year);
  seasonRemoteVersions.set(Number(year), {
    path: destinationPath,
    sha: remote.path === destinationPath ? (remote.sha || "") : "",
    branch: remote.branch || "",
    branchExists: !!remote.branchExists
  });
  seasonBaseSavedAt.set(Number(year), Number(remote.savedAt || 0));
}

function seasonOverlayKindForKey(key) {
  return key === "kaiserFantasyScores" ? "scores" : "state";
}
function seasonOverlayCacheKey(year, kind) { return `${Number(year)}::${kind}`; }
async function loadSeasonOverlay(year, kind = "state", requestOptions = {}) {
  const target = Number(year), cacheKey = seasonOverlayCacheKey(target, kind);
  const force = requestOptions.force === true || requestOptions.refresh === true;
  if (!force && seasonOverlayCache.has(cacheKey)) return seasonOverlayCache.get(cacheKey);
  if (!force && seasonOverlayLoadPromises.has(cacheKey)) return seasonOverlayLoadPromises.get(cacheKey);
  const task = (async () => {
    const path = seasonOverlayPath(target, kind);
    const remote = await githubBackup.getLatestLeagueData(path, requestOptions);
    seasonOverlayRemoteVersions.set(path, {
      path, sha: remote.path === path ? (remote.sha || "") : "",
      branch: remote.branch || "", branchExists: !!remote.branchExists
    });
    const overlay = remote.found ? remote.data : {
      version: 1, seasonYear: target, baseSavedAt: Number(seasonBaseSavedAt.get(target) || 0),
      savedAt: 0, keyUpdatedAt: {}, state: {}, scoreUpserts: {}, scoreDeletes: []
    };
    if (!overlay.state || typeof overlay.state !== "object" || Array.isArray(overlay.state)) overlay.state = {};
    if (!overlay.keyUpdatedAt || typeof overlay.keyUpdatedAt !== "object" || Array.isArray(overlay.keyUpdatedAt)) overlay.keyUpdatedAt = {};
    if (!overlay.scoreUpserts || typeof overlay.scoreUpserts !== "object" || Array.isArray(overlay.scoreUpserts)) overlay.scoreUpserts = {};
    if (!Array.isArray(overlay.scoreDeletes)) overlay.scoreDeletes = [];
    if (!overlay.entityUpserts || typeof overlay.entityUpserts !== "object" || Array.isArray(overlay.entityUpserts)) overlay.entityUpserts = {};
    if (!Array.isArray(overlay.entityDeletes)) overlay.entityDeletes = [];
    // Do not let a slower pre-refresh read overwrite the fresh force-read result.
    if (seasonOverlayLoadPromises.get(cacheKey) === task) seasonOverlayCache.set(cacheKey, overlay);
    return overlay;
  })();
  seasonOverlayLoadPromises.set(cacheKey, task);
  try { return await task; } finally { if (seasonOverlayLoadPromises.get(cacheKey) === task) seasonOverlayLoadPromises.delete(cacheKey); }
}
async function applySeasonOverlays(year, database, requestOptions = {}) {
  const target = Number(year), baseSavedAt = Number(seasonBaseSavedAt.get(target) ?? database.savedAt ?? 0);
  const [stateOverlay, scoreOverlay] = await Promise.all([
    loadSeasonOverlay(target, "state", requestOptions), loadSeasonOverlay(target, "scores", requestOptions)
  ]);
  for (const [kind, overlay] of [["state", stateOverlay], ["scores", scoreOverlay]]) {
    // Overlays apply only to the exact base snapshot they were created against.
    // A full-season save advances baseSavedAt and makes old overlays inert without
    // requiring destructive deletes or a multi-file GitHub transaction.
    if (Number(overlay.baseSavedAt || 0) !== baseSavedAt) continue;
    for (const [key, value] of Object.entries(overlay.state || {})) {
      if (!KEYS.has(key)) continue;
      const overlayStamp = Number(overlay.keyUpdatedAt?.[key] || 0);
      if (overlayStamp > Number(database.keyUpdatedAt?.[key] || 0)) {
        database.state[key] = value;
        database.keyUpdatedAt[key] = overlayStamp;
        database.savedAt = Math.max(Number(database.savedAt || 0), overlayStamp, Number(overlay.savedAt || 0));
      }
    }
    if (kind === "state") {
      const entityPatches = [
        ...(Array.isArray(overlay.entityDeletes) ? overlay.entityDeletes.map(item => ({ ...item, deleted: true })) : []),
        ...Object.values(overlay.entityUpserts || {}).map(item => ({ ...item, deleted: false }))
      ];
      const eligibleCollections = new Set(["kaiserFantasyAthletes", "kaiserFantasyTeams"].filter(key => Number(overlay.keyUpdatedAt?.[key] || 0) > Number(database.keyUpdatedAt?.[key] || 0)));
      for (const patch of entityPatches) {
        const key = patch?.key, entityId = String(patch?.id ?? "");
        if (!eligibleCollections.has(key) || !entityId) continue;
        const rows = Array.isArray(database.state[key]) ? database.state[key] : [];
        const index = rows.findIndex(item => seasonEntityId(key, item) === entityId);
        if (patch.deleted) {
          if (index >= 0) rows.splice(index, 1);
        } else if (patch.value && typeof patch.value === "object" && !Array.isArray(patch.value)) {
          if (index >= 0) rows[index] = patch.value;
          else rows.push(patch.value);
        }
        database.state[key] = rows;
      }
      for (const key of eligibleCollections) {
        database.keyUpdatedAt[key] = Number(overlay.keyUpdatedAt[key] || 0);
        database.savedAt = Math.max(Number(database.savedAt || 0), Number(overlay.keyUpdatedAt[key] || 0), Number(overlay.savedAt || 0));
      }
    }
    if (kind === "scores" && Number(overlay.keyUpdatedAt?.kaiserFantasyScores || 0) > Number(database.keyUpdatedAt?.kaiserFantasyScores || 0)) {
      const records = Array.isArray(database.state.kaiserFantasyScores) ? database.state.kaiserFantasyScores : [];
      const byKey = new Map(records.map((record, index) => [scoreOverlayRecordKey(record, index), record]));
      for (const key of overlay.scoreDeletes || []) byKey.delete(String(key));
      for (const [key, record] of Object.entries(overlay.scoreUpserts || {})) byKey.set(key, record);
      database.state.kaiserFantasyScores = [...byKey.values()];
      database.keyUpdatedAt.kaiserFantasyScores = Number(overlay.keyUpdatedAt.kaiserFantasyScores || 0);
      database.savedAt = Math.max(Number(database.savedAt || 0), database.keyUpdatedAt.kaiserFantasyScores, Number(overlay.savedAt || 0));
    }
  }
  return database;
}
function scoreOverlayRecordKey(record, index = 0) {
  const id = String(record?.id || "").trim();
  if (id) return `id:${id}`;
  const parts = [record?.resultGroupId, record?.riderId || record?.riderName || record?.athleteName,
    record?.series, record?.division || record?.riderClass, record?.scoringPhase, record?.event, record?.round, record?.place];
  const identity = parts.map(value => String(value ?? "").trim()).join("|");
  return `legacy:${identity || `row-${index}`}`;
}
function updateScoreOverlay(currentRecords, incomingRecords, overlay) {
  const current = Array.isArray(currentRecords) ? currentRecords : [];
  const incoming = Array.isArray(incomingRecords) ? incomingRecords : [];
  const currentMap = new Map(current.map((record, index) => [scoreOverlayRecordKey(record, index), record]));
  const incomingMap = new Map(incoming.map((record, index) => [scoreOverlayRecordKey(record, index), record]));
  const upserts = { ...(overlay.scoreUpserts || {}) };
  const deletes = new Set((overlay.scoreDeletes || []).map(String));
  for (const [key] of currentMap) {
    if (!incomingMap.has(key)) {
      delete upserts[key];
      deletes.add(key);
    }
  }
  for (const [key, record] of incomingMap) {
    const before = currentMap.get(key);
    if (!before || JSON.stringify(before) !== JSON.stringify(record)) {
      upserts[key] = record;
      deletes.delete(key);
    }
  }
  return { scoreUpserts: upserts, scoreDeletes: [...deletes] };
}

async function saveSeasonKeyBatch(year, database, values, stamp, message = "Kaiser Family Fantasy SMX: update season data") {
  const target = Number(year);
  const incomingEntries = Object.entries(values || {}).filter(([key]) => KEYS.has(key));
  if (!incomingEntries.length) throw new Error("No valid season data keys were supplied.");
  assertValidProfileImagesInState(values, incomingEntries.map(([key]) => key));
  const preparedValues = hydrateStateProfileImages(database, values);
  const entries = Object.entries(preparedValues).filter(([key]) => KEYS.has(key));
  const applied = [], conflicts = [];
  const accepted = [];
  for (const [key, value] of entries) {
    const currentStamp = Number(database.keyUpdatedAt?.[key] || 0);
    if (Number(stamp) >= currentStamp) accepted.push([key, value, Math.max(Number(stamp) || Date.now(), currentStamp + 1)]);
    else conflicts.push(key);
  }
  const groups = new Map();
  for (const entry of accepted) {
    const kind = seasonOverlayKindForKey(entry[0]);
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(entry);
  }
  for (const [kind, group] of groups) {
    const path = seasonOverlayPath(target, kind), cacheKey = seasonOverlayCacheKey(target, kind);
    await queueGithubOperation(async () => {
      const current = await loadSeasonOverlay(target, kind);
      const baseSavedAt = Number(seasonBaseSavedAt.get(target) ?? database.savedAt ?? 0);
      const next = Number(current.baseSavedAt || 0) === baseSavedAt
        ? { ...current, state: { ...(current.state || {}) }, keyUpdatedAt: { ...(current.keyUpdatedAt || {}) }, scoreUpserts: { ...(current.scoreUpserts || {}) }, scoreDeletes: [...(current.scoreDeletes || [])], entityUpserts: { ...(current.entityUpserts || {}) }, entityDeletes: [...(current.entityDeletes || [])] }
        : { version: 1, seasonYear: target, baseSavedAt, savedAt: 0, state: {}, keyUpdatedAt: {}, scoreUpserts: {}, scoreDeletes: [], entityUpserts: {}, entityDeletes: [] };
      for (const [key, value, keyStamp] of group) {
        // A complete replacement of a category supersedes any older per-row patches for it.
        for (const [token, patch] of Object.entries(next.entityUpserts || {})) if (patch?.key === key) delete next.entityUpserts[token];
        next.entityDeletes = (next.entityDeletes || []).filter(patch => patch?.key !== key);
        if (key === "kaiserFantasyScores") {
          const delta = updateScoreOverlay(database.state[key], value, next);
          next.scoreUpserts = delta.scoreUpserts;
          next.scoreDeletes = delta.scoreDeletes;
        } else next.state[key] = value;
        next.keyUpdatedAt[key] = keyStamp;
      }
      next.baseSavedAt = baseSavedAt;
      next.savedAt = Math.max(Date.now(), Number(next.savedAt || 0) + 1, Number(stamp) || 0);
      const version = seasonOverlayRemoteVersions.get(path) || null;
      const saved = await githubBackup.saveLeagueData(next, message, path, version);
      seasonOverlayRemoteVersions.set(path, { path, sha: saved.sha || "", branch: saved.branch || version?.branch || "", branchExists: true });
      seasonOverlayCache.set(cacheKey, next);
      for (const [key, value, keyStamp] of group) {
        database.state[key] = value;
        database.keyUpdatedAt[key] = keyStamp;
        applied.push(key);
      }
      database.savedAt = Math.max(Number(database.savedAt || 0), next.savedAt);
    });
  }
  if (applied.length) {
    seasonCache.set(target, database);
    scoreSummaryCache.delete(target);
    githubAutoLastError = "";
    githubAutoLastAt = new Date().toISOString();
    githubLastSync = { source: "GitHub", at: githubAutoLastAt, message: `Saved ${applied.length} season data categor${applied.length === 1 ? "y" : "ies"} for ${target} using a compact update file.` };
  }
  return { appliedKeys: applied, conflicts, savedAt: database.savedAt };
}

function seasonEntityToken(key, id) { return `${key}::${String(id)}`; }
function seasonEntityId(key, value) {
  if (key !== "kaiserFantasyTeams") return String(value?.id ?? "");
  const raw = String(value?.key ?? value?.id ?? "");
  return raw || String(value?.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
async function saveSeasonEntityPatches(year, database, patches, stamp, message = "Kaiser Family Fantasy SMX: update individual season records") {
  const target = Number(year), accepted = [], conflicts = [];
  if (!Array.isArray(patches) || !patches.length || patches.length > 300) throw new Error("Choose between 1 and 300 individual athlete or team updates.");
  for (const patch of patches) {
    const key = String(patch?.key || ""), id = String(patch?.id ?? "");
    if (!["kaiserFantasyAthletes", "kaiserFantasyTeams"].includes(key) || !id) throw new Error("An individual update has an invalid collection or record ID.");
    const operation = patch.deleted === true ? "delete" : "upsert";
    if (operation === "upsert") {
      if (!patch.value || typeof patch.value !== "object" || Array.isArray(patch.value) || seasonEntityId(key, patch.value) !== id) {
        throw new Error(`The ${key === "kaiserFantasyAthletes" ? "athlete" : "team"} update does not match its record ID.`);
      }
      if (key === "kaiserFantasyAthletes") validateAthleteProfileImageRecord(patch.value, "Athlete");
      else if (Array.isArray(patch.value.roster)) {
        for (const rosterAthlete of patch.value.roster) validateAthleteProfileImageRecord(rosterAthlete, "Roster athlete");
      }
    }
    const currentStamp = Number(database.keyUpdatedAt?.[key] || 0);
    if (Number(stamp) < currentStamp) conflicts.push(key);
    else accepted.push({
      key, id, deleted: operation === "delete",
      value: operation === "delete" ? patch.value : hydrateEntityPatchProfileImages(database, key, patch.value)
    });
  }
  if (!accepted.length) return { appliedKeys: [], conflicts: [...new Set(conflicts)], savedAt: database.savedAt };
  const byKind = new Map();
  for (const patch of accepted) {
    if (!byKind.has("state")) byKind.set("state", []);
    byKind.get("state").push(patch);
  }
  for (const [kind, group] of byKind) {
    const path = seasonOverlayPath(target, kind), cacheKey = seasonOverlayCacheKey(target, kind);
    await queueGithubOperation(async () => {
      const current = await loadSeasonOverlay(target, kind);
      const baseSavedAt = Number(seasonBaseSavedAt.get(target) ?? database.savedAt ?? 0);
      const next = Number(current.baseSavedAt || 0) === baseSavedAt
        ? { ...current, state: { ...(current.state || {}) }, keyUpdatedAt: { ...(current.keyUpdatedAt || {}) }, scoreUpserts: { ...(current.scoreUpserts || {}) }, scoreDeletes: [...(current.scoreDeletes || [])], entityUpserts: { ...(current.entityUpserts || {}) }, entityDeletes: [...(current.entityDeletes || [])] }
        : { version: 1, seasonYear: target, baseSavedAt, savedAt: 0, state: {}, keyUpdatedAt: {}, scoreUpserts: {}, scoreDeletes: [], entityUpserts: {}, entityDeletes: [] };
      const deletes = new Map((next.entityDeletes || []).map(item => [seasonEntityToken(item.key, item.id), item]));
      for (const patch of group) {
        const token = seasonEntityToken(patch.key, patch.id);
        if (patch.deleted) {
          delete next.entityUpserts[token];
          deletes.set(token, { key: patch.key, id: patch.id });
        } else {
          next.entityUpserts[token] = { key: patch.key, id: patch.id, value: patch.value };
          deletes.delete(token);
        }
      }
      next.entityDeletes = [...deletes.values()];
      const keyStamp = Math.max(Number(stamp) || Date.now(), ...group.map(p => Number(database.keyUpdatedAt?.[p.key] || 0) + 1));
      for (const key of new Set(group.map(p => p.key))) next.keyUpdatedAt[key] = keyStamp;
      next.baseSavedAt = baseSavedAt;
      next.savedAt = Math.max(Date.now(), Number(next.savedAt || 0) + 1, keyStamp);
      const version = seasonOverlayRemoteVersions.get(path) || null;
      const saved = await githubBackup.saveLeagueData(next, message, path, version);
      seasonOverlayRemoteVersions.set(path, { path, sha: saved.sha || "", branch: saved.branch || version?.branch || "", branchExists: true });
      seasonOverlayCache.set(cacheKey, next);
      for (const patch of group) {
        const rows = Array.isArray(database.state[patch.key]) ? database.state[patch.key] : [];
        const index = rows.findIndex(item => seasonEntityId(patch.key, item) === patch.id);
        if (patch.deleted) { if (index >= 0) rows.splice(index, 1); }
        else if (index >= 0) rows[index] = patch.value;
        else rows.push(patch.value);
        database.state[patch.key] = rows;
        database.keyUpdatedAt[patch.key] = keyStamp;
      }
      database.savedAt = Math.max(Number(database.savedAt || 0), next.savedAt);
    });
  }
  seasonCache.set(target, database);
  scoreSummaryCache.delete(target);
  githubAutoLastError = "";
  githubAutoLastAt = new Date().toISOString();
  githubLastSync = { source: "GitHub", at: githubAutoLastAt, message: `Saved ${accepted.length} individual athlete/team record update${accepted.length === 1 ? "" : "s"} for ${target}.` };
  return { appliedKeys: [...new Set(accepted.map(p => p.key))], conflicts: [...new Set(conflicts)], savedAt: database.savedAt, updatedRecords: accepted.length };
}
function scoreGroupKeyForServer(record) {
  if (record?.resultGroupId) return `id:${record.resultGroupId}`;
  const canonicalSeries = value => String(value || "").trim() === "CAN" ? "Triple Crown Series" : String(value || "").trim();
  const norm = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  return `legacy:${norm(canonicalSeries(record?.series))}|${norm(record?.division || record?.riderClass || "")}|${norm(record?.eventType || "")}|${norm(record?.scoringPhase || "")}|${norm(record?.event || "")}|${String(record?.round ?? "").trim()}`;
}
async function saveSeasonScoreGroup(year, database, replaceGroupKey, records, stamp, message = "Kaiser Family Fantasy SMX: save one scored event group") {
  const target = Number(year), currentStamp = Number(database.keyUpdatedAt?.kaiserFantasyScores || 0);
  if (!Array.isArray(records) || records.length > 100 || records.some(record => !record || typeof record !== "object" || Array.isArray(record))) throw new Error("The scored event update must contain between zero and 100 valid rider records.");
  if (Number(stamp) < currentStamp) return { applied: false, conflicts: ["kaiserFantasyScores"], savedAt: database.savedAt };
  const incomingGroup = records[0]?.resultGroupId ? `id:${records[0].resultGroupId}` : "";
  const replaceKey = String(replaceGroupKey || "");
  if (records.length && (!incomingGroup || records.some(record => `id:${record.resultGroupId}` !== incomingGroup))) throw new Error("All submitted results must belong to the same result group.");
  if (replaceKey && typeof replaceGroupKey !== "string") throw new Error("The result group being replaced is invalid.");
  if (!records.length && !replaceKey) throw new Error("A result group must be selected before its scoring records can be deleted.");
  const currentRecords = Array.isArray(database.state.kaiserFantasyScores) ? database.state.kaiserFantasyScores : [];
  const removed = replaceKey ? currentRecords.map((record, index) => ({ record, index })).filter(item => scoreGroupKeyForServer(item.record) === replaceKey) : [];
  if (replaceKey && !removed.length && !records.length) throw new Error("The selected scored event was not found. Refresh the scoring page before trying again.");
  const path = seasonOverlayPath(target, "scores"), cacheKey = seasonOverlayCacheKey(target, "scores");
  await queueGithubOperation(async () => {
    const current = await loadSeasonOverlay(target, "scores");
    const baseSavedAt = Number(seasonBaseSavedAt.get(target) ?? database.savedAt ?? 0);
    const next = Number(current.baseSavedAt || 0) === baseSavedAt
      ? { ...current, state: { ...(current.state || {}) }, keyUpdatedAt: { ...(current.keyUpdatedAt || {}) }, scoreUpserts: { ...(current.scoreUpserts || {}) }, scoreDeletes: [...(current.scoreDeletes || [])], entityUpserts: { ...(current.entityUpserts || {}) }, entityDeletes: [...(current.entityDeletes || [])] }
      : { version: 1, seasonYear: target, baseSavedAt, savedAt: 0, state: {}, keyUpdatedAt: {}, scoreUpserts: {}, scoreDeletes: [], entityUpserts: {}, entityDeletes: [] };
    const deletes = new Set((next.scoreDeletes || []).map(String));
    for (const { record, index } of removed) {
      const key = scoreOverlayRecordKey(record, index);
      delete next.scoreUpserts[key];
      deletes.add(key);
    }
    for (let index = 0; index < records.length; index++) {
      const record = records[index], key = scoreOverlayRecordKey(record, index);
      next.scoreUpserts[key] = record;
      deletes.delete(key);
    }
    next.scoreDeletes = [...deletes];
    const keyStamp = Math.max(Number(stamp) || Date.now(), currentStamp + 1);
    next.keyUpdatedAt.kaiserFantasyScores = keyStamp;
    next.baseSavedAt = baseSavedAt;
    next.savedAt = Math.max(Date.now(), Number(next.savedAt || 0) + 1, keyStamp);
    const version = seasonOverlayRemoteVersions.get(path) || null;
    const saved = await githubBackup.saveLeagueData(next, message, path, version);
    seasonOverlayRemoteVersions.set(path, { path, sha: saved.sha || "", branch: saved.branch || version?.branch || "", branchExists: true });
    seasonOverlayCache.set(cacheKey, next);
    const retained = replaceKey ? currentRecords.filter(record => scoreGroupKeyForServer(record) !== replaceKey) : currentRecords.slice();
    database.state.kaiserFantasyScores = [...retained, ...records];
    database.keyUpdatedAt.kaiserFantasyScores = keyStamp;
    database.savedAt = Math.max(Number(database.savedAt || 0), next.savedAt);
  });
  seasonCache.set(target, database);
  scoreSummaryCache.delete(target);
  githubAutoLastError = "";
  githubAutoLastAt = new Date().toISOString();
  githubLastSync = { source: "GitHub", at: githubAutoLastAt, message: records.length
    ? `Saved ${records.length} scoring record${records.length === 1 ? "" : "s"} for one ${target} event group.`
    : `Deleted ${removed.length} scoring record${removed.length === 1 ? "" : "s"} from one ${target} event group.` };
  return { applied: true, savedAt: database.savedAt, updatedRecords: records.length, replacedRecords: removed.length, deletedRecords: records.length ? 0 : removed.length };
}

async function saveSeasonScoreRecords(year, database, records, stamp, message = "Kaiser Family Fantasy SMX: correct selected historical scoring records") {
  const target = Number(year), currentStamp = Number(database.keyUpdatedAt?.kaiserFantasyScores || 0);
  if (!Array.isArray(records) || !records.length || records.length > 5000 || records.some(record => !record || typeof record !== "object" || Array.isArray(record))) {
    throw new Error("The historical correction must contain between 1 and 5,000 scoring records.");
  }
  if (Number(stamp) < currentStamp) return { applied: false, conflicts: ["kaiserFantasyScores"], savedAt: database.savedAt };
  const currentRecords = Array.isArray(database.state.kaiserFantasyScores) ? database.state.kaiserFantasyScores : [];
  const currentIndexById = new Map(currentRecords.map((record, index) => [String(record?.id || ""), index]).filter(([id]) => id));
  const updates = new Map();
  for (const record of records) {
    const id = String(record.id || ""), index = id ? currentIndexById.get(id) : currentRecords.findIndex((candidate, candidateIndex) => scoreOverlayRecordKey(candidate, candidateIndex) === scoreOverlayRecordKey(record, candidateIndex));
    if (index === undefined || index < 0) throw new Error(`A historical scoring record could not be found (${id || record.riderName || "unknown rider"}). Refresh the archive before applying the correction.`);
    const original = currentRecords[index];
    if (id && String(original?.id || "") !== id) throw new Error("A historical scoring record changed while the correction was being prepared. Refresh and try again.");
    const token = scoreOverlayRecordKey(original, index);
    updates.set(token, { index, record });
  }
  const path = seasonOverlayPath(target, "scores"), cacheKey = seasonOverlayCacheKey(target, "scores");
  await queueGithubOperation(async () => {
    const current = await loadSeasonOverlay(target, "scores");
    const baseSavedAt = Number(seasonBaseSavedAt.get(target) ?? database.savedAt ?? 0);
    const next = Number(current.baseSavedAt || 0) === baseSavedAt
      ? { ...current, state: { ...(current.state || {}) }, keyUpdatedAt: { ...(current.keyUpdatedAt || {}) }, scoreUpserts: { ...(current.scoreUpserts || {}) }, scoreDeletes: [...(current.scoreDeletes || [])], entityUpserts: { ...(current.entityUpserts || {}) }, entityDeletes: [...(current.entityDeletes || [])] }
      : { version: 1, seasonYear: target, baseSavedAt, savedAt: 0, state: {}, keyUpdatedAt: {}, scoreUpserts: {}, scoreDeletes: [], entityUpserts: {}, entityDeletes: [] };
    const deletes = new Set((next.scoreDeletes || []).map(String));
    for (const [token, update] of updates) {
      next.scoreUpserts[token] = update.record;
      deletes.delete(token);
      currentRecords[update.index] = update.record;
    }
    next.scoreDeletes = [...deletes];
    const keyStamp = Math.max(Number(stamp) || Date.now(), currentStamp + 1);
    next.keyUpdatedAt.kaiserFantasyScores = keyStamp;
    next.baseSavedAt = baseSavedAt;
    next.savedAt = Math.max(Date.now(), Number(next.savedAt || 0) + 1, keyStamp);
    const version = seasonOverlayRemoteVersions.get(path) || null;
    const saved = await githubBackup.saveLeagueData(next, message, path, version);
    seasonOverlayRemoteVersions.set(path, { path, sha: saved.sha || "", branch: saved.branch || version?.branch || "", branchExists: true });
    seasonOverlayCache.set(cacheKey, next);
    database.state.kaiserFantasyScores = currentRecords;
    database.keyUpdatedAt.kaiserFantasyScores = keyStamp;
    database.savedAt = Math.max(Number(database.savedAt || 0), next.savedAt);
  });
  seasonCache.set(target, database);
  scoreSummaryCache.delete(target);
  githubAutoLastError = "";
  githubAutoLastAt = new Date().toISOString();
  githubLastSync = { source: "GitHub", at: githubAutoLastAt, message: `Saved ${updates.size} targeted historical scoring correction${updates.size === 1 ? "" : "s"} for ${target}.` };
  return { applied: true, savedAt: database.savedAt, updatedRecords: updates.size };
}

async function loadSeasonDatabase(year) {
  const target = Number(year);
  if (!validYear(target)) throw new Error("Invalid season year.");
  await ensureIndexLoaded();
  if (seasonCache.has(target)) return seasonCache.get(target);
  if (seasonLoadPromises.has(target)) return seasonLoadPromises.get(target);
  const promise = (async () => {
    // The base season and split overlay files live at independent GitHub paths.
    // Start the overlay reads alongside the base read so startup does not add a
    // second full GitHub round trip after the base file finishes downloading.
    const overlayWarmup = Promise.allSettled([
      loadSeasonOverlay(target, "state"),
      loadSeasonOverlay(target, "scores")
    ]);
    try {
      let remote = await getSeasonRemote(target);
      rememberSeasonRemoteVersion(target, remote);
      if (!remote.found && target === activeYear) {
        const legacyPath = githubBackup.getConfigSummary().dataPath || LEGACY_DATA_PATH;
        if (legacyPath !== seasonPath(target)) {
          const legacy = await githubBackup.getLatestLeagueData(legacyPath);
          if (legacy.found) {
            const migrated = normalizeDatabase(legacy.data, target, legacy.savedAt);
            const migratedSave = await queueGithubOperation(() => githubBackup.saveLeagueData(migrated, `Kaiser Family Fantasy SMX: migrate active league data into ${target} season file`, seasonPath(target), seasonRemoteVersions.get(target)));
            seasonRemoteVersions.set(target, { path: seasonPath(target), sha: migratedSave.sha || "", branch: migratedSave.branch || seasonRemoteVersions.get(target)?.branch || "", branchExists: true });
            seasonIndex.seasons[String(target)] = { year: target, status: "current", archived: false, migratedFrom: legacyPath, updatedAt: new Date().toISOString() };
            await persistSeasonIndex(`Kaiser Family Fantasy SMX: register ${target} season file`);
            seasonBaseSavedAt.set(target, Number(migrated.savedAt || 0));
            await applySeasonOverlays(target, migrated);
            seasonCache.set(target, migrated);
            return migrated;
          }
        }
      }
      const database = remote.found ? normalizeDatabase(remote.data, target, remote.savedAt) : emptyDatabase(target);
      if (!remote.found) seasonBaseSavedAt.set(target, Number(database.savedAt || 0));
      await applySeasonOverlays(target, database);
      if (remote.found && !seasonIndex.seasons[String(target)]) {
        seasonIndex.seasons[String(target)] = { year: target, status: target < activeYear || database.archived ? "archived" : target === activeYear ? "current" : "workspace", archived: target < activeYear || !!database.archived, createdAt: new Date().toISOString() };
        await persistSeasonIndex(`Kaiser Family Fantasy SMX: register existing ${target} season file`);
      }
      seasonCache.set(target, database);
      return database;
    } finally {
      await overlayWarmup;
    }
  })();
  seasonLoadPromises.set(target, promise);
  try { return await promise; } finally { seasonLoadPromises.delete(target); }
}
async function listBatchHistorySeasonDirectory() {
  if (batchHistoryDirectoryCache && batchHistoryDirectoryCache.expiresAt > Date.now()) return batchHistoryDirectoryCache.value;
  if (batchHistoryDirectoryPromise) return batchHistoryDirectoryPromise;
  const task = githubBackup.listDirectory(SEASON_DIRECTORY);
  batchHistoryDirectoryPromise = task;
  try {
    const value = await task;
    batchHistoryDirectoryCache = { value, expiresAt: Date.now() + BATCH_HISTORY_DIRECTORY_CACHE_MS };
    return value;
  } finally {
    if (batchHistoryDirectoryPromise === task) batchHistoryDirectoryPromise = null;
  }
}
function invalidateBatchHistoryDirectoryCache() {
  batchHistoryDirectoryCache = null;
  batchHistoryDirectoryPromise = null;
}

function applyAthleteProfileOverlay(year, database, overlay) {
  const target = Number(year);
  const baseSavedAt = Number(seasonBaseSavedAt.get(target) ?? database.savedAt ?? 0);
  if (!overlay || Number(overlay.baseSavedAt || 0) !== baseSavedAt) return database;
  const key = "kaiserFantasyAthletes";
  const currentStamp = Number(database.keyUpdatedAt?.[key] || 0);
  const overlayStamp = Number(overlay.keyUpdatedAt?.[key] || 0);
  if (overlayStamp <= currentStamp) return database;

  if (Array.isArray(overlay.state?.[key])) database.state[key] = overlay.state[key];
  const entityPatches = [
    ...(Array.isArray(overlay.entityDeletes) ? overlay.entityDeletes.map(item => ({ ...item, deleted: true })) : []),
    ...Object.values(overlay.entityUpserts || {}).map(item => ({ ...item, deleted: false }))
  ];
  const rows = Array.isArray(database.state[key]) ? database.state[key] : [];
  for (const patch of entityPatches) {
    if (patch?.key !== key) continue;
    const entityId = String(patch?.id ?? "");
    if (!entityId) continue;
    const index = rows.findIndex(item => seasonEntityId(key, item) === entityId);
    if (patch.deleted) {
      if (index >= 0) rows.splice(index, 1);
    } else if (patch.value && typeof patch.value === "object" && !Array.isArray(patch.value)) {
      if (index >= 0) rows[index] = patch.value;
      else rows.push(patch.value);
    }
  }
  database.state[key] = rows;
  database.keyUpdatedAt[key] = overlayStamp;
  database.savedAt = Math.max(Number(database.savedAt || 0), overlayStamp, Number(overlay.savedAt || 0));
  return database;
}

async function loadSeasonAthleteProfiles(year, availableFiles = null) {
  const target = Number(year);
  if (!validYear(target)) return [];
  const loadedDatabase = seasonCache.get(target);
  if (loadedDatabase) return Array.isArray(loadedDatabase.state?.kaiserFantasyAthletes) ? loadedDatabase.state.kaiserFantasyAthletes : [];

  const cached = batchAthleteProfileCache.get(target);
  if (cached && cached.expiresAt > Date.now()) return cached.athletes;
  if (batchAthleteProfilePromises.has(target)) return batchAthleteProfilePromises.get(target);

  const task = (async () => {
    let remote;
    if (availableFiles instanceof Set) {
      const compressedPath = seasonPath(target), legacyPath = legacySeasonPath(target);
      const existingPath = availableFiles.has(compressedPath) ? compressedPath : availableFiles.has(legacyPath) ? legacyPath : "";
      if (!existingPath) return [];
      remote = await githubBackup.getLatestLeagueData(existingPath, { timeoutMs: 15000, maxAttempts: 2 });
    } else {
      remote = await getSeasonRemote(target);
    }
    if (!remote?.found) return [];
    rememberSeasonRemoteVersion(target, remote);
    const database = normalizeDatabase(remote.data, target, remote.savedAt);
    seasonBaseSavedAt.set(target, Number(remote.savedAt || database.savedAt || 0));

    // Only the athlete portion of the state overlay is relevant here. In
    // particular, do not fetch/apply the score overlay: it can contain the
    // entire 9.6 MB scoring ledger and has no bearing on name matching.
    const statePath = seasonOverlayPath(target, "state");
    const shouldReadStateOverlay = !(availableFiles instanceof Set) || availableFiles.has(statePath);
    if (shouldReadStateOverlay) {
      const overlay = await loadSeasonOverlay(target, "state", { timeoutMs: 10000, maxAttempts: 2 });
      applyAthleteProfileOverlay(target, database, overlay);
    }
    const athletes = Array.isArray(database.state?.kaiserFantasyAthletes) ? database.state.kaiserFantasyAthletes : [];
    batchAthleteProfileCache.set(target, { athletes, expiresAt: Date.now() + BATCH_ATHLETE_PROFILE_CACHE_MS });
    return athletes;
  })();
  batchAthleteProfilePromises.set(target, task);
  try { return await task; }
  finally { if (batchAthleteProfilePromises.get(target) === task) batchAthleteProfilePromises.delete(target); }
}

async function saveSeasonDatabase(year, database, message = "Kaiser Family Fantasy SMX: season save") {
  const target = Number(year);
  if (!validYear(target)) throw new Error("Invalid season year.");
  const snapshotStamp = Math.max(Date.now(), Number(database.savedAt || 0) + 1, maxKeyTimestamp(database.keyUpdatedAt) + 1);
  const normalized = normalizeDatabase({ ...database, savedAt: snapshotStamp }, target);
  assertValidProfileImagesInState(normalized.state);
  // A full-season snapshot contains every current key, including any previously
  // applied overlays. Advancing its base timestamp retires those overlays safely.
  const wasIndexed = !!seasonIndex.seasons[String(target)];
  let result;
  try {
    result = await queueGithubOperation(() => githubBackup.saveLeagueData(normalized, message, seasonPath(target), seasonRemoteVersions.get(target)));
    seasonRemoteVersions.set(target, { path: seasonPath(target), sha: result.sha || "", branch: result.branch || seasonRemoteVersions.get(target)?.branch || "", branchExists: true });
  } catch (error) {
    githubAutoLastError = `GitHub save for season ${target} failed: ${error.message || "Unknown GitHub error"}`;
    throw error;
  }
  seasonBaseSavedAt.set(target, snapshotStamp);
  seasonCache.set(target, normalized);
  batchAthleteProfileCache.delete(target);
  invalidateBatchHistoryDirectoryCache();
  scoreSummaryCache.delete(target);
  const entry = seasonIndex.seasons[String(target)] || { year: target, createdAt: new Date().toISOString() };
  const historical = target < activeYear || normalized.archived;
  seasonIndex.seasons[String(target)] = {
    ...entry,
    year: target,
    status: historical ? "archived" : target === activeYear ? "current" : (entry.status || "workspace"),
    archived: historical,
    archivedAt: normalized.archivedAt || entry.archivedAt || "",
    savedAt: normalized.savedAt,
    updatedAt: new Date().toISOString()
  };
  if (target === activeYear) seasonIndex.activeYear = activeYear;
  // Register a newly-created year file as soon as its first successful save commits.
  // Existing index entries are not rewritten for every ordinary score edit.
  if (!wasIndexed || githubIndexSaveFailed) await persistSeasonIndex(`Kaiser Family Fantasy SMX: register ${target} season file`);
  else githubAutoLastError = "";
  githubAutoLastAt = new Date().toISOString();
  githubLastSync = { source: "GitHub", at: githubAutoLastAt, message: `Saved season ${target} directly to GitHub (${result.path}).` };
  return { ...result, seasonYear: target };
}
async function ensureGithubReady() {
  if (!githubBackup.configured()) throw new Error("GitHub-only saving is not configured. Set GITHUB_TOKEN and GITHUB_REPOSITORY in the server environment.");
  await ensureIndexLoaded();
  const current = await loadSeasonDatabase(activeYear);
  // Recover an archive whose season file and next-year file were committed but whose
  // index update was interrupted. The next-year JSON is the durable recovery marker.
  if (current.archived && activeYear < MAX_SEASON_YEAR) {
    const nextYear = activeYear + 1;
    const nextRemote = await getSeasonRemote(nextYear);
    rememberSeasonRemoteVersion(nextYear, nextRemote);
    if (nextRemote.found) {
      activeYear = nextYear;
      seasonIndex.activeYear = nextYear;
      seasonIndex.seasons[String(activeYear - 1)] = {
        ...(seasonIndex.seasons[String(activeYear - 1)] || {}), year: activeYear - 1,
        status: "archived", archived: true, archivedAt: current.archivedAt || ""
      };
      seasonIndex.seasons[String(nextYear)] = {
        ...(seasonIndex.seasons[String(nextYear)] || {}), year: nextYear, status: "current", archived: false
      };
      await persistSeasonIndex(`Kaiser Family Fantasy SMX: recover ${nextYear} active-season index after archive`);
      await loadSeasonDatabase(nextYear);
    }
  }
}
async function reloadSeasonFromGithub(year) {
  const target = Number(year);
  await ensureIndexLoaded();
  const requestOptions = { force: true };
  seasonCache.delete(target);
  seasonLoadPromises.delete(target);
  seasonBaseSavedAt.delete(target);
  seasonRemoteVersions.delete(target);
  for (const kind of ["state", "scores"]) {
    const cacheKey = seasonOverlayCacheKey(target, kind);
    const overlayPath = seasonOverlayPath(target, kind);
    seasonOverlayCache.delete(cacheKey);
    seasonOverlayLoadPromises.delete(cacheKey);
    seasonOverlayRemoteVersions.delete(overlayPath);
  }
  let remote = await getSeasonRemote(target, requestOptions);
  if (!remote.found && target === activeYear) {
    const legacyPath = githubBackup.getConfigSummary().dataPath || LEGACY_DATA_PATH;
    if (legacyPath !== seasonPath(target)) {
      const legacy = await githubBackup.getLatestLeagueData(legacyPath, requestOptions);
      if (legacy.found) remote = { ...legacy, path: legacyPath };
    }
  }
  if (!remote.found) throw new Error(`No saved GitHub season file exists for ${target}.`);
  rememberSeasonRemoteVersion(target, remote);
  const database = normalizeDatabase(remote.data, target, remote.savedAt);
  seasonBaseSavedAt.set(target, Number(remote.savedAt || database.savedAt || 0));
  await applySeasonOverlays(target, database, requestOptions);
  seasonCache.set(target, database);
  scoreSummaryCache.delete(target);
  githubLastSync = { source: "GitHub", at: new Date().toISOString(), message: `Loaded season ${target} from GitHub.` };
  return database;
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32 * 1024 * 1024) throw new Error("Request is too large (32 MB compressed limit).");
    chunks.push(chunk);
  }
  let bytes = Buffer.concat(chunks);
  if (String(req.headers["content-encoding"] || "").toLowerCase() === "gzip") {
    try { bytes = zlib.gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }); }
    catch (error) { throw new Error(`Compressed request body could not be decompressed: ${error.message}`); }
  }
  if (bytes.length > 64 * 1024 * 1024) throw new Error("Request is too large (64 MB decompressed limit).");
  try { return JSON.parse(bytes.toString("utf8") || "{}"); }
  catch { throw new Error("Request body is not valid JSON."); }
}
function cleanSeasonDate(value, year) {
  if (typeof value !== "string" || !value) return value;
  return value.replace(/(^|\D)(19|20)\d{2}(?=-)/, (match, prefix) => `${prefix}${year}`);
}
function cloneJson(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
function normalizedName(value) { return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }
function summaryScoreSeriesBucket(record) {
  const value = String(record?.series || record?.division || record?.riderClass || "").trim();
  const key = normalizedName(value);
  const primary = normalizedName(record?.riderClass || record?.athleteClass || record?.division || "");
  if (key === "mxon") {
    const affiliations = [primary, ...(Array.isArray(record?.riderSecondarySeries) ? record.riderSecondarySeries.map(normalizedName) : [])];
    if (affiliations.some(item => ["can250", "can450", "canwmx"].includes(item))) return "TCS";
    if (affiliations.some(item => ["mxonmxgp", "mxonmx2", "mxgp", "mx2", "wmx"].includes(item))) return "MXGP";
    if (affiliations.some(item => ["mxonopen", "250", "450", "smxnext", "usawmx"].includes(item))) return "SMX";
    return "SMX";
  }
  if (["triplecrownseries", "can", "can250", "can450"].includes(key)) return "TCS";
  if (["smx", "250", "450", "smxnext", "usawmx"].includes(key)) return "SMX";
  if (["mxgp", "mx2", "wmx"].includes(key)) return "MXGP";
  if (["motogp", "moto2", "moto3"].includes(key)) return "MotoGP";
  if (["f1", "f2", "f3", "f1academy"].includes(key)) return "F1";
  return value;
}
function buildPublicScoreSummary(database) {
  const scores = Array.isArray(database?.state?.kaiserFantasyScores) ? database.state.kaiserFantasyScores : [];
  const updatedAt = Number(database?.keyUpdatedAt?.kaiserFantasyScores || database?.savedAt || 0);
  const cached = scoreSummaryCache.get(Number(database?.seasonYear));
  if (cached && cached.updatedAt === updatedAt && cached.scoreCount === scores.length) return cached.value;
  const teams = Object.create(null);
  const athletesByName = Object.create(null);
  const athletesById = Object.create(null);
  for (const record of scores) {
    const points = Number(record?.points || 0);
    const teamKey = String(record?.teamKey ?? "");
    if (teamKey) {
      const team = teams[teamKey] || (teams[teamKey] = { total: 0, bySeries: Object.create(null) });
      team.total += points;
      const bucket = summaryScoreSeriesBucket(record);
      team.bySeries[bucket] = Number(team.bySeries[bucket] || 0) + points;
    }
    const recordName = normalizedName(record?.riderName || record?.athleteName || "");
    if (recordName) {
      const item = athletesByName[recordName] || (athletesByName[recordName] = { points: 0, count: 0 });
      item.points += points;
      item.count++;
    } else {
      const riderId = String(record?.riderId || "");
      if (riderId) {
        const item = athletesById[riderId] || (athletesById[riderId] = { points: 0, count: 0 });
        item.points += points;
        item.count++;
      }
    }
  }
  const value = { updatedAt, scoreCount: scores.length, teams, athletesByName, athletesById };
  scoreSummaryCache.set(Number(database?.seasonYear), { updatedAt, scoreCount: scores.length, value });
  return value;
}
const COPY_SERIES = new Set(["all", "SMX", "Triple Crown Series", "MXGP", "MXON", "MotoGP", "F1"]);
const COPY_RIDER_CLASS_GROUPS = {
  SMX: ["250", "450"],
  "Triple Crown Series": ["CAN", "CAN 250", "CAN 450"],
  MXGP: ["MXGP", "MX2"],
  MXON: ["MXON", "MXON MXGP", "MXON MX2", "MXON Open"],
  MotoGP: ["MotoGP"],
  F1: ["F1"]
};
function athleteMatchesCopySeries(athlete, selectedSeries) {
  if (!selectedSeries || selectedSeries === "all") return true;
  const allowed = new Set((COPY_RIDER_CLASS_GROUPS[selectedSeries] || []).map(normalizedName));
  const affiliations = [
    athlete?.primarySeries, athlete?.class, athlete?.riderClass, athlete?.category,
    ...(Array.isArray(athlete?.secondarySeries) ? athlete.secondarySeries : []),
    ...(Array.isArray(athlete?.additionalSeries) ? athlete.additionalSeries : [])
  ].map(normalizedName).filter(Boolean);
  return affiliations.some(value => allowed.has(value));
}
function canonicalCopyScheduleSeries(value) {
  const series = String(value || "").trim();
  if (["CAN", "CAN 250", "CAN 450", "CAN WMX"].includes(series)) return "Triple Crown Series";
  if (["250", "450"].includes(series)) return "SMX";
  if (["MXGP", "MX2"].includes(series)) return "MXGP";
  return series;
}
function eventMatchesCopySeries(event, selectedSeries) {
  return !selectedSeries || selectedSeries === "all" || canonicalCopyScheduleSeries(event?.series) === selectedSeries;
}
function sameRiderIdentity(left, right) {
  const leftId = String(left?.id || left?.riderId || "");
  const rightId = String(right?.id || right?.riderId || "");
  if (leftId && rightId && leftId === rightId) return true;
  const leftName = normalizedName(left?.name || left?.riderName);
  const rightName = normalizedName(right?.name || right?.riderName);
  const leftClass = normalizedName(left?.primarySeries || left?.class || left?.riderClass);
  const rightClass = normalizedName(right?.primarySeries || right?.class || right?.riderClass);
  return !!leftName && leftName === rightName && leftClass === rightClass;
}
function scoreMatchesRider(record, riderId, riderName, riderClass) {
  const recordName = normalizedName(record.riderName || record.athleteName);
  const requestedName = normalizedName(riderName);
  // Never trust an ID match when the record explicitly names a different driver.
  // This protects archived seasons where imported IDs may have collided or been reused.
  if (recordName && requestedName && recordName !== requestedName) return false;
  if (riderId && String(record.riderId || "") === String(riderId)) return true;
  // Fall back to the exact rider name for legacy records with regenerated IDs.
  // Class is intentionally not a hard filter: career results follow class changes.
  return !!requestedName && recordName === requestedName;
}
function scoreRoundKey(record) {
  const series = normalizedName(record.series || record.riderClass || record.division || "unknown");
  const year = Number(record.seasonYear || (record.recordedAt ? new Date(record.recordedAt).getUTCFullYear() : activeYear));
  if (record.scheduledEventId) return `${year}|${series}|event:${record.scheduledEventId}`;
  return `${year}|${series}|event:${normalizedName(record.event || "")}|round:${record.round ?? ""}`;
}
function athleteHistorySeriesKey(record) {
  const series = normalizedName(record.series || record.riderClass || record.division || "unknown");
  return ["can", "can250", "can450", "triplecrown", "tcs"].includes(series) ? "triplecrownseries" : series;
}
function athleteHistoryEventKey(record) {
  const year = String(record.seasonYear || "");
  const series = athleteHistorySeriesKey(record);
  const division = normalizedName(record.division || record.riderClass || "");
  const scheduledId = String(record.scheduledEventId || "").trim();
  if (scheduledId) return `${year}|${series}|${division}|schedule:${scheduledId}`;
  const event = normalizedName(record.event || "");
  const round = String(record.round ?? "").trim();
  if (event || round) return `${year}|${series}|${division}|event:${event}|round:${round}`;
  return `${year}|${series}|${division}|segment:${String(record.resultGroupId || record.id || record.recordedAt || "")}`;
}
function athleteHistoryDisplayPhase(record) {
  const series = athleteHistorySeriesKey(record);
  const raw = String(record?.scoringPhase || record?.phase || "").trim();
  const phase = normalizedName(raw);
  if (series === "triplecrownseries") {
    if (phase === "race1" || phase === "moto1" || phase.endsWith("moto1")) return "Moto 1";
    if (phase === "race2" || phase === "moto2" || phase.endsWith("moto2")) return "Moto 2";
  }
  return raw;
}
function athleteHistorySessionOrder(record) {
  const series = athleteHistorySeriesKey(record);
  const phase = normalizedName(athleteHistoryDisplayPhase(record));
  // Newest-session-first rank: later sessions within an event appear above earlier sessions.
  if (series === "f1" || series === "motogp") {
    if (phase.includes("grandprix") || phase === "gp") return 0;
    if (phase.includes("sprint")) return 1;
  }
  if (series === "mxgp") {
    if (phase === "moto2") return 0;
    if (phase === "moto1") return 1;
    if (phase.includes("qualifyingrace") || phase === "qualifying") return 2;
  }
  if (series === "mxon") {
    if (phase === "moto3") return 0;
    if (phase === "moto2") return 1;
    if (phase === "moto1") return 2;
    if (phase.includes("openqualifyingrace")) return 3;
    if (phase.includes("mxgpqualifyingrace")) return 4;
    if (phase.includes("mx2qualifyingrace")) return 5;
  }
  if (series === "triplecrownseries") {
    if (phase === "moto2" || phase === "race2" || phase.endsWith("moto2")) return 0;
    if (phase === "moto1" || phase === "race1" || phase.endsWith("moto1")) return 1;
  }
  const moto = phase.match(/^moto([1-3])$/);
  if (moto) return 3 - Number(moto[1]);
  const race = phase.match(/^race([1-3])$/);
  if (race) return 3 - Number(race[1]);
  return 50;
}
function athleteHistoryScheduledSeriesKey(value) {
  return athleteHistorySeriesKey({ series: value || "" });
}
function resolveAthleteHistoryScheduledEvent(record, scheduledEvents) {
  const events = Array.isArray(scheduledEvents) ? scheduledEvents : [];
  const id = String(record?.scheduledEventId || "").trim();
  if (id) {
    const exact = events.find(event => String(event?.id || "") === id);
    if (exact) return exact;
  }
  const series = athleteHistorySeriesKey(record || {});
  const candidates = events.filter(event => athleteHistoryScheduledSeriesKey(event?.series) === series);
  if (!candidates.length) return null;
  const recordRound = String(record?.round ?? "").trim();
  const recordEvent = normalizedName(record?.event || "");
  const sameRound = recordRound ? candidates.filter(event => String(event?.round ?? "").trim() === recordRound) : candidates;
  const roundAndName = recordEvent ? sameRound.filter(event => normalizedName(event?.name || "") === recordEvent) : [];
  if (roundAndName.length === 1) return roundAndName[0];
  if (sameRound.length === 1) return sameRound[0];
  const sameName = recordEvent ? candidates.filter(event => normalizedName(event?.name || "") === recordEvent) : [];
  if (sameName.length === 1) return sameName[0];
  // If an older result has neither a reliable event name nor round, never
  // guess among multiple same-series scheduled events.
  return null;
}
function athleteHistoryEventDate(record, scheduledEvents) {
  const scheduled = resolveAthleteHistoryScheduledEvent(record, scheduledEvents);
  // The season schedule is authoritative for chronological placement. Older
  // records may have been entered later or may carry a stale/incorrect date.
  return String(scheduled?.date || record?.eventDate || "");
}
function sortAthleteHistoryRecords(records) {
  const groups = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const key = athleteHistoryEventKey(record);
    const seriesKey = athleteHistorySeriesKey(record);
    if (!groups.has(key)) groups.set(key, { key, records: [], dateValue: 0, recordedValue: 0, year: Number(record.seasonYear || 0), round: Number(record.round || 0), seriesKey, event: String(record.event || "") });
    const group = groups.get(key);
    group.records.push(record);
    // eventDate is the event's scheduled/held date. recordedAt is only a
    // fallback for events with no recoverable date; it must not outrank a
    // later scheduled event merely because that result was entered later.
    group.dateValue = Math.max(group.dateValue, Date.parse(record.eventDate || "") || 0);
    group.recordedValue = Math.max(group.recordedValue, Date.parse(record.recordedAt || "") || 0);
    group.year = Math.max(group.year, Number(record.seasonYear || 0));
    group.round = Math.max(group.round, Number(record.round || 0));
  }
  const orderedGroups = [...groups.values()].sort((a, b) => {
    if (a.dateValue && b.dateValue && a.dateValue !== b.dateValue) return b.dateValue - a.dateValue;
    if (a.year === b.year && a.seriesKey === b.seriesKey && a.round && b.round && a.round !== b.round) return b.round - a.round;
    if (a.dateValue !== b.dateValue) return b.dateValue - a.dateValue;
    return b.year - a.year || b.recordedValue - a.recordedValue || b.round - a.round || a.event.localeCompare(b.event, undefined, { sensitivity: "base" });
  });
  return orderedGroups.flatMap(group => group.records.slice().sort((a, b) => athleteHistorySessionOrder(a) - athleteHistorySessionOrder(b)
    || (Date.parse(a.recordedAt || "") || 0) - (Date.parse(b.recordedAt || "") || 0)
    || Number(a.place || 999) - Number(b.place || 999)));
}
const DRAFT_PROJECTION_ROOMS = {
  SMX: ["250", "450"],
  "Triple Crown Series": ["CAN 250", "CAN 450"],
  MXGP: ["MXGP", "MX2"],
  MotoGP: ["MotoGP"],
  F1: ["F1"]
};
function draftProjectionRoomForSeries(value) {
  const key = normalizedName(value);
  if (["smx", "supercross", "motocross", "250", "450", "smxnext", "usawmx"].includes(key)) return "SMX";
  if (["triplecrownseries", "tcs", "can", "can250", "can450"].includes(key)) return "Triple Crown Series";
  if (["mxgp", "mx2", "wmx"].includes(key)) return "MXGP";
  if (["motogp", "moto2", "moto3"].includes(key)) return "MotoGP";
  if (["f1", "f2", "f3", "f1academy"].includes(key)) return "F1";
  return "";
}
function draftProjectionEventType(value, detail = "") {
  const type = normalizedName(value || "");
  if (type === "eastwest") return "supercross";
  if (!type && normalizedName(detail) === "eastwest") return "supercross";
  return type;
}
function recordMatchesSmxProjectionType(record, selectedType) {
  return draftProjectionEventType(record?.eventType, record?.eventTypeDetail) === draftProjectionEventType(selectedType);
}
function draftProjectionEventKey(record, year, scheduled = null) {
  const eventId = String(scheduled?.id || record?.scheduledEventId || "").trim();
  if (eventId) return `${Number(year)}|event:${eventId}`;
  const eventName = normalizedName(scheduled?.name || record?.event || "");
  const round = String(scheduled?.round ?? record?.round ?? "").trim();
  return `${Number(year)}|event:${eventName}|round:${round}`;
}
function draftProjectionRegion(value) {
  const region = normalizedName(value || "");
  if (["east", "eastern", "250east"].includes(region)) return "East";
  if (["west", "western", "250west"].includes(region)) return "West";
  if (["eastwest", "showdown", "eastwestshowdown", "250eastwest"].includes(region)) return "East/West";
  return "";
}
function buildDraftProjectionRoundIndex(database, room, smxEventType, year, cutoffDate) {
  const state = database?.state || {};
  const schedule = Array.isArray(state.kaiserFantasySchedule) ? state.kaiserFantasySchedule : [];
  const scores = Array.isArray(state.kaiserFantasyScores) ? state.kaiserFantasyScores : [];
  const rounds = new Map();
  for (const event of schedule) {
    if (draftProjectionRoomForSeries(event?.series) !== room) continue;
    if (room === "SMX" && draftProjectionEventType(event?.eventType, event?.eventTypeDetail) !== draftProjectionEventType(smxEventType)) continue;
    const eventDate = String(event?.date || "").slice(0, 10);
    if (eventDate && cutoffDate && eventDate > cutoffDate) continue;
    const key = draftProjectionEventKey({}, year, event);
    rounds.set(key, { key, region: draftProjectionRegion(event?.eventTypeDetail), source: "schedule" });
  }
  // Include scored rounds that are missing from an incomplete legacy schedule.
  // A saved result is proof that the event was run, even if its date metadata is absent.
  const eventById = new Map(schedule.map(event => [String(event?.id || ""), event]));
  for (const record of scores) {
    if (draftProjectionRoomForSeries(record?.series || record?.riderClass || record?.division) !== room) continue;
    const scheduled = resolveAthleteHistoryScheduledEvent(record, schedule) || eventById.get(String(record?.scheduledEventId || "")) || null;
    if (room === "SMX" && draftProjectionEventType(record?.eventType || scheduled?.eventType, record?.eventTypeDetail || scheduled?.eventTypeDetail) !== draftProjectionEventType(smxEventType)) continue;
    const key = draftProjectionEventKey(record, year, scheduled);
    const region = draftProjectionRegion(record?.eventTypeDetail || scheduled?.eventTypeDetail);
    const existing = rounds.get(key);
    if (!existing) rounds.set(key, { key, region, source: "score" });
    else if (!existing.region && region) existing.region = region;
  }
  return rounds;
}

function calculateDraftProjectionComponent(yearlyParticipation, roundIndexesByYear, is250Supercross = false) {
  const enteredEventKeys = new Set();
  const known250RegionsAcrossTimeline = new Set();
  for (const season of yearlyParticipation) {
    for (const key of season.rounds || []) enteredEventKeys.add(key);
    for (const region of season.regions || []) known250RegionsAcrossTimeline.add(region);
  }

  let totalPoints = 0;
  let totalRoundsRun = 0;
  for (const season of yearlyParticipation) {
    totalPoints += Number(season.points || 0);
    const enteredThisSeason = season.rounds?.size || 0;
    // A year with no starts for this athlete/class is not part of this
    // athlete's projection window and must not dilute attendance.
    if (!enteredThisSeason) continue;

    const runRounds = [...(roundIndexesByYear.get(Number(season.year))?.values() || [])];
    let eligibleRunRounds = runRounds;
    if (is250Supercross) {
      // 250SX eligibility is regional: West riders count West + East/West,
      // East riders count East + East/West. Keep this identical for the
      // individual Supercross projection and the Overall SMX projection.
      let eligibleRegions = season.regions || new Set();
      if (!eligibleRegions.size && known250RegionsAcrossTimeline.size === 1) {
        eligibleRegions = known250RegionsAcrossTimeline;
      }
      eligibleRunRounds = runRounds.filter(round => !round.region
        || round.region === "East/West"
        || !eligibleRegions.size
        || eligibleRegions.has(round.region));
    }
    // Scored records are a safety floor when a legacy schedule is incomplete.
    totalRoundsRun += Math.max(eligibleRunRounds.length, enteredThisSeason);
  }

  const rounds = enteredEventKeys.size;
  const average = rounds ? totalPoints / rounds : 0;
  const participationRate = totalRoundsRun ? Math.min(1, rounds / totalRoundsRun) : 0;
  return {
    average,
    rounds,
    totalRoundsRun,
    participationRate,
    projectedScore: average * participationRate,
    totalPoints
  };
}

function calculateOverallSmxWeightedProjection(projectionBreakdown) {
  const supercross = Number(projectionBreakdown?.Supercross?.projectedScore || 0);
  const smx = Number(projectionBreakdown?.SMX?.projectedScore || 0);
  const motocross = Number(projectionBreakdown?.Motocross?.projectedScore || 0);
  // Normalize by the total weight so the overall projection remains on the
  // same points-per-round scale as the component projections.
  return (supercross * 2 + smx * 2 + motocross) / 5;
}

function summarizeHistoricalRider(database, riderId, riderName, riderClass, year) {
  const state = database.state || {};
  const athletes = Array.isArray(state.kaiserFantasyAthletes) ? state.kaiserFantasyAthletes : [];
  const requestedName = normalizedName(riderName);
  const athlete = athletes.find(item => (riderId && String(item.id || item.riderId) === String(riderId)
    && (!requestedName || normalizedName(item.name || item.riderName) === requestedName))
    || (normalizedName(item.name || item.riderName) === requestedName && (!riderClass || normalizedName(item.primarySeries || item.class || item.riderClass) === normalizedName(riderClass)))) || null;
  const scores = Array.isArray(state.kaiserFantasyScores) ? state.kaiserFantasyScores : [];
  const scheduledEvents = Array.isArray(state.kaiserFantasySchedule) ? state.kaiserFantasySchedule : [];
  const eventById = new Map(scheduledEvents.map(event => [String(event.id || ""), event]));
  const records = scores.filter(record => scoreMatchesRider(record, riderId, riderName, riderClass)).map(record => {
    const scheduled = resolveAthleteHistoryScheduledEvent(record, scheduledEvents) || eventById.get(String(record.scheduledEventId || ""));
    return {
      id: record.id || "", resultGroupId: record.resultGroupId || "", riderId: record.riderId || riderId || "", riderName: record.riderName || record.athleteName || athlete?.name || riderName || "",
      riderClass: record.riderClass || record.athleteClass || athlete?.primarySeries || athlete?.class || riderClass || "",
      riderSecondarySeries: Array.isArray(record.riderSecondarySeries) ? record.riderSecondarySeries : (Array.isArray(athlete?.secondarySeries) ? athlete.secondarySeries : []),
      riderNumber: record.riderNumber || athlete?.number || "", riderRaceTeam: record.riderRaceTeam || record.raceTeam || athlete?.raceTeam || "",
      manufacturer: record.manufacturer || athlete?.manufacturer || "", nationality: record.nationality || athlete?.nationality || "", series: record.series || "", division: record.division || record.riderClass || "",
      event: record.event || scheduled?.name || "", eventDate: athleteHistoryEventDate(record, scheduledEvents), round: record.round ?? scheduled?.round ?? "", eventType: record.eventType || scheduled?.eventType || "", eventTypeDetail: record.eventTypeDetail || scheduled?.eventTypeDetail || "", scoringPhase: athleteHistoryDisplayPhase(record),
      scheduledEventId: scheduled?.id || record.scheduledEventId || "", place: record.place || 0, basePoints: Number(record.basePoints || 0), bonusPoints: Number(record.bonusPoints || 0), pointMultiplier: Number(record.pointMultiplier || 1), points: Number(record.points || 0), bonuses: Array.isArray(record.bonuses) ? record.bonuses : [],
      raceSize: Number(record.raceSize || 0) || 0,
      riderTeamColorAtScoring: record.riderTeamColorAtScoring || "", riderTeamAccentAtScoring: record.riderTeamAccentAtScoring || "", riderManufacturerColorAtScoring: record.riderManufacturerColorAtScoring || "",
      riderNumberPlateBackgroundAtScoring: record.riderNumberPlateBackgroundAtScoring || "", riderNumberPlateInkAtScoring: record.riderNumberPlateInkAtScoring || "",
      riderPointsLeaderAtScoring: record.riderPointsLeaderAtScoring === true,
      riderSMXChampionAtScoring: record.riderSMXChampionAtScoring === true,
      riderTripleCrownChampionAtScoring: record.riderTripleCrownChampionAtScoring === true,
      riderWorldChampionAtScoring: record.riderWorldChampionAtScoring === true,
      riderMXONChampionAtScoring: savedSnapshotFlag(record.riderMXONChampionAtScoring ?? record.reigningMXONChampionAtScoring ?? record.reigningMXONChampion ?? record.mxonChampionAtScoring),
      teamName: record.teamName || "Unrostered / Free Agent", recordedAt: record.recordedAt || "", seasonYear: Number(year)
    };
  });
  const groups = new Map();
  for (const record of records) {
    const series = String(record.series || record.riderClass || "Unknown");
    const division = String(record.division || record.riderClass || "Unknown");
    const key = `${normalizedName(series)}|${normalizedName(division)}`;
    if (!groups.has(key)) groups.set(key, { series, division, total: 0, rounds: new Set() });
    const group = groups.get(key);
    group.total += record.points;
    group.rounds.add(scoreRoundKey({ ...record, seasonYear: Number(year) }));
  }
  const averages = [...groups.values()].map(group => ({
    series: group.series, division: group.division, total: group.total, rounds: group.rounds.size,
    average: group.rounds.size ? group.total / group.rounds.size : 0
  }));
  return {
    year: Number(year), archived: !!database.archived,
    athlete: athlete ? {
      id: athlete.id || athlete.riderId || riderId || "", name: athlete.name || athlete.riderName || riderName || "",
      number: athlete.number || "", class: athlete.primarySeries || athlete.class || athlete.riderClass || riderClass || "",
      secondarySeries: athlete.secondarySeries || [], raceTeam: athlete.raceTeam || "", manufacturer: athlete.manufacturer || "",
      nationality: athlete.nationality || "", nationalityRegion: athlete.nationalityRegion || ""
    } : null,
    records, averages
  };
}

function buildPublicRaceResults(database, recordId, resultGroupId, year) {
  const state = database?.state || {};
  const scores = Array.isArray(state.kaiserFantasyScores) ? state.kaiserFantasyScores : [];
  const athletes = Array.isArray(state.kaiserFantasyAthletes) ? state.kaiserFantasyAthletes : [];
  const scheduledEvents = Array.isArray(state.kaiserFantasySchedule) ? state.kaiserFantasySchedule : [];
  const eventById = new Map(scheduledEvents.map(event => [String(event.id || ""), event]));
  const anchor = (recordId && scores.find(record => String(record.id || "") === String(recordId)))
    || (resultGroupId && scores.find(record => String(record.resultGroupId || "") === String(resultGroupId)))
    || null;
  if (!anchor) return null;

  let group;
  if (anchor.resultGroupId) {
    group = scores.filter(record => String(record.resultGroupId || "") === String(anchor.resultGroupId));
  } else {
    const same = (left, right) => normalizedName(left || "") === normalizedName(right || "");
    group = scores.filter(record => same(record.series, anchor.series)
      && same(record.division || record.riderClass, anchor.division || anchor.riderClass)
      && same(record.eventType, anchor.eventType)
      && same(record.scoringPhase, anchor.scoringPhase)
      && same(record.event, anchor.event)
      && String(record.round ?? "") === String(anchor.round ?? "")
      && (!anchor.scheduledEventId || String(record.scheduledEventId || "") === String(anchor.scheduledEventId)));
  }

  const results = group.map(record => {
    const scheduled = resolveAthleteHistoryScheduledEvent(record, scheduledEvents) || eventById.get(String(record.scheduledEventId || ""));
    const riderName = record.riderName || record.athleteName || "Unknown athlete";
    const riderClass = record.riderClass || record.athleteClass || record.division || "";
    // Older saved score records may predate the race-team snapshot fields. In
    // that case use the matching master athlete record so F1/MotoGP historical
    // profiles can still resolve their race-team logo rather than showing a
    // missing brand image. Prefer a name-verified ID match to avoid ID clashes.
    const athlete = athletes.find(item => {
      const itemName = item.name || item.riderName || "";
      const sameName = normalizedName(itemName) === normalizedName(riderName);
      const sameClass = !riderClass || normalizedName(item.primarySeries || item.class || item.riderClass || "") === normalizedName(riderClass);
      const idMatch = record.riderId && String(item.id || item.riderId || "") === String(record.riderId) && sameName;
      return idMatch || (sameName && sameClass);
    }) || null;
    const points = Number(record.points || 0);
    const storedBonusPoints = Number(record.bonusPoints);
    const bonusPoints = Number.isFinite(storedBonusPoints) ? storedBonusPoints : 0;
    const storedBasePoints = Number(record.basePoints);
    const basePoints = Number.isFinite(storedBasePoints) ? storedBasePoints : points - bonusPoints;
    return {
      id: record.id || "", resultGroupId: record.resultGroupId || "", riderId: record.riderId || "",
      riderName,
      riderClass,
      riderSecondarySeries: Array.isArray(record.riderSecondarySeries) ? record.riderSecondarySeries : (Array.isArray(athlete?.secondarySeries) ? athlete.secondarySeries : []),
      riderNumber: record.riderNumber || athlete?.number || "", riderRaceTeam: record.riderRaceTeam || record.raceTeam || athlete?.raceTeam || "",
      manufacturer: record.manufacturer || athlete?.manufacturer || "", nationality: record.nationality || athlete?.nationality || "", series: record.series || "", division: record.division || record.riderClass || athlete?.primarySeries || athlete?.class || "",
      event: record.event || scheduled?.name || anchor.event || "", eventDate: athleteHistoryEventDate(record, scheduledEvents) || anchor.eventDate || "",
      round: record.round ?? scheduled?.round ?? anchor.round ?? "", eventType: record.eventType || scheduled?.eventType || anchor.eventType || "",
      scoringPhase: athleteHistoryDisplayPhase(record), place: Number(record.place || 0), basePoints, bonusPoints,
      bonuses: Array.isArray(record.bonuses) ? record.bonuses : [], points,
      riderTeamColorAtScoring: record.riderTeamColorAtScoring || "", riderTeamAccentAtScoring: record.riderTeamAccentAtScoring || "", riderManufacturerColorAtScoring: record.riderManufacturerColorAtScoring || "",
      riderNumberPlateBackgroundAtScoring: record.riderNumberPlateBackgroundAtScoring || "", riderNumberPlateInkAtScoring: record.riderNumberPlateInkAtScoring || "",
      riderPointsLeaderAtScoring: record.riderPointsLeaderAtScoring === true,
      riderSMXChampionAtScoring: record.riderSMXChampionAtScoring === true,
      riderTripleCrownChampionAtScoring: record.riderTripleCrownChampionAtScoring === true,
      riderWorldChampionAtScoring: record.riderWorldChampionAtScoring === true,
      riderMXONChampionAtScoring: savedSnapshotFlag(record.riderMXONChampionAtScoring ?? record.reigningMXONChampionAtScoring ?? record.reigningMXONChampion ?? record.mxonChampionAtScoring)
    };
  }).sort((a, b) => Number(a.place || 999) - Number(b.place || 999)
    || a.riderName.localeCompare(b.riderName, undefined, { sensitivity: "base" }));

  const anchorScheduled = resolveAthleteHistoryScheduledEvent(anchor, scheduledEvents) || eventById.get(String(anchor.scheduledEventId || ""));
  return {
    seasonYear: Number(year), resultGroupId: anchor.resultGroupId || "",
    series: anchor.series || "", division: anchor.division || anchor.riderClass || "",
    event: anchor.event || anchorScheduled?.name || "",
    eventDate: athleteHistoryEventDate(anchor, scheduledEvents) || "",
    round: anchor.round ?? anchorScheduled?.round ?? "",
    eventType: anchor.eventType || anchorScheduled?.eventType || "",
    scoringPhase: athleteHistoryDisplayPhase(anchor), results
  };
}

function normalizeBatchHistoryName(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function normalizeBatchHistoryNumber(value) {
  return String(value ?? "").replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "");
}
function batchHistoryAthleteSeries(athlete) {
  const primary = String(athlete?.primarySeries || athlete?.class || "").trim();
  return [...new Set([primary, ...(Array.isArray(athlete?.secondarySeries) ? athlete.secondarySeries : [])].map(value => String(value || "").trim()).filter(Boolean))];
}
function batchHistoryNumberForSeries(athlete, division) {
  const primary = String(athlete?.primarySeries || athlete?.class || "").trim();
  if (primary === division) return String(athlete?.number ?? "");
  return String(athlete?.secondaryNumbers?.[division] ?? "");
}
function serializeBatchHistoryAthlete(athlete) {
  const primary = String(athlete?.primarySeries || athlete?.class || "").trim();
  const secondarySeries = Array.isArray(athlete?.secondarySeries) ? athlete.secondarySeries.map(value => String(value || "").trim()).filter(Boolean) : [];
  const secondaryNumbers = athlete?.secondaryNumbers && typeof athlete.secondaryNumbers === "object" && !Array.isArray(athlete.secondaryNumbers) ? { ...athlete.secondaryNumbers } : {};
  return {
    name: String(athlete?.name || ""), number: String(athlete?.number ?? ""), primarySeries: primary, class: primary,
    secondarySeries, secondaryNumbers, raceTeam: String(athlete?.raceTeam || ""), manufacturer: String(athlete?.manufacturer || ""),
    hometown: String(athlete?.hometown || ""), nationality: String(athlete?.nationality || ""),
    nationalityRegion: String(athlete?.nationalityRegion || "")
  };
}
function resolveBatchHistoryCandidate(candidates, request = {}) {
  const nameKey = normalizeBatchHistoryName(request.name);
  const matches = (Array.isArray(candidates) ? candidates : []).filter(item => normalizeBatchHistoryName(item?.athlete?.name) === nameKey);
  if (!matches.length) return { found: false };
  const newestYear = Math.max(...matches.map(item => Number(item.sourceYear) || 0));
  let newest = matches.filter(item => Number(item.sourceYear) === newestYear);
  // Use class and current plate only to disambiguate duplicate names within
  // the newest season; an old plate match must never override a newer profile.
  const division = String(request.division || "").trim();
  if (newest.length > 1 && division) {
    const sameDivision = newest.filter(item => batchHistoryAthleteSeries(item.athlete).includes(division));
    if (sameDivision.length) newest = sameDivision;
  }
  if (newest.length > 1) {
    const number = normalizeBatchHistoryNumber(request.number);
    if (number) {
      const exactNumber = newest.filter(item => normalizeBatchHistoryNumber(batchHistoryNumberForSeries(item.athlete, division)) === number);
      if (exactNumber.length) newest = exactNumber;
    }
  }
  if (newest.length === 1) return { found: true, sourceYear: newest[0].sourceYear, athlete: newest[0].athlete };
  const ids = new Set(newest.map(item => String(item.sourceId || "")).filter(Boolean));
  if (ids.size === 1 && newest[0]) return { found: true, sourceYear: newest[0].sourceYear, athlete: newest[0].athlete };
  return { found: false, conflict: true, sourceYear: newestYear, message: `Multiple historical profiles named ${String(request.name || "this athlete")} exist in ${newestYear}; resolve the matching profile before creating a new one.` };
}

async function handleApi(req, res, url) {
  if (url.pathname === "/api/commissioner/login" && req.method === "POST") {
    const body = await readBody(req);
    if (!timingSafeEqualText(body.password, COMMISSIONER_PASSWORD)) return send(res, 401, { error: "Incorrect commissioner password." });
    const issuedAt = Date.now();
    const cookie = `${COMMISSIONER_SESSION_COOKIE}=${encodeURIComponent(`${issuedAt}.${sessionSignature(issuedAt)}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(COMMISSIONER_SESSION_MS / 1000)}${req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
    return send(res, 200, { ok: true, expiresAt: issuedAt + COMMISSIONER_SESSION_MS }, "application/json; charset=utf-8", { "Set-Cookie": cookie });
  }
  if (url.pathname === "/api/commissioner/session" && req.method === "GET") {
    return send(res, 200, { authenticated: commissionerAuthenticated(req), expiresInMs: commissionerAuthenticated(req) ? COMMISSIONER_SESSION_MS : 0 });
  }
  if (url.pathname === "/api/commissioner/logout" && req.method === "POST") {
    return send(res, 200, { ok: true }, "application/json; charset=utf-8", { "Set-Cookie": `${COMMISSIONER_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production" ? "; Secure" : ""}` });
  }

  if (url.pathname === "/api/seasons/meta" && req.method === "GET") {
    await ensureGithubReady();
    const years = {};
    let indexNeedsNormalization = false;
    for (const [yearText, metadata] of Object.entries(seasonIndex.seasons || {})) {
      if (!validYear(yearText)) continue;
      const year = Number(yearText);
      const historical = year < activeYear;
      const status = historical ? "archived" : year === activeYear ? "current" : (metadata.status || "workspace");
      const archived = historical;
      years[yearText] = { status, archived, archivedAt: metadata.archivedAt || "" };
      // Normalize older entries written by versions that called these years
      // "workspaces". Persist the same archive status used by the API/UI.
      if (metadata.status !== status || !!metadata.archived !== archived) {
        seasonIndex.seasons[yearText] = { ...metadata, year, status, archived };
        indexNeedsNormalization = true;
      }
    }
    // Every prior year is selectable and behaves as an archived season even
    // before its first save file is created.
    for (let year = MIN_SEASON_YEAR; year <= activeYear; year++) {
      if (!years[String(year)]) years[String(year)] = { status: year === activeYear ? "current" : "archived", archived: year < activeYear, archivedAt: "" };
    }
    years[String(activeYear)] = { ...(years[String(activeYear)] || {}), status: "current", archived: false, archivedAt: "" };
    if (indexNeedsNormalization) await persistSeasonIndex("Kaiser Family Fantasy SMX: normalize historical seasons as archived");
    return send(res, 200, { activeYear, minYear: MIN_SEASON_YEAR, maxYear: MAX_SEASON_YEAR, seasons: years });
  }

  if (url.pathname === "/api/seasons/archive" && req.method === "POST") {
    requireCommissioner(req);
    await ensureGithubReady();
    const body = await readBody(req);
    const year = Number(body.year);
    if (!validYear(year) || year !== activeYear) {
      const error = new Error(`Only the active season (${activeYear}) can be archived.`); error.status = 409; throw error;
    }
    if (year >= MAX_SEASON_YEAR) throw new Error("The next season would exceed the supported year range.");
    const current = await loadSeasonDatabase(year);
    current.archived = true;
    current.archivedAt = current.archivedAt || new Date().toISOString();
    await saveSeasonDatabase(year, current, `Kaiser Family Fantasy SMX: archive ${year} season`);

    const nextYear = year + 1;
    let nextRemote = await getSeasonRemote(nextYear);
    rememberSeasonRemoteVersion(nextYear, nextRemote);
    let next;
    let nextSave;
    if (nextRemote.found) {
      // Preserve a next-year file from a previous partial archive attempt or an
      // intentionally prepared workspace; never overwrite an existing year's work.
      next = normalizeDatabase(nextRemote.data, nextYear, nextRemote.savedAt);
      nextSave = { path: seasonPath(nextYear), commit: nextRemote.commit || null };
    } else {
      next = emptyDatabase(nextYear);
      // Carry the rider directory and team identities forward as independent copies.
      // Riders, teams' ownership/passwords persist, but no points, rosters, trades,
      // draft data/settings or schedule are carried into the new season.
      next.state.kaiserFantasyAthletes = cloneJson(Array.isArray(current.state.kaiserFantasyAthletes) ? current.state.kaiserFantasyAthletes : []);
      const currentTeams = Array.isArray(current.state.kaiserFantasyTeams) ? current.state.kaiserFantasyTeams : [];
      next.state.kaiserFantasyTeams = currentTeams.map(team => ({ ...cloneJson(team), roster: [] }));
      const initializedAt = Date.now();
      next.savedAt = initializedAt;
      for (const key of KEYS) next.keyUpdatedAt[key] = initializedAt;
      nextSave = await queueGithubOperation(() => githubBackup.saveLeagueData(next, `Kaiser Family Fantasy SMX: start ${nextYear} season`, seasonPath(nextYear), seasonRemoteVersions.get(nextYear)));
      seasonRemoteVersions.set(nextYear, { path: seasonPath(nextYear), sha: nextSave.sha || "", branch: nextSave.branch || seasonRemoteVersions.get(nextYear)?.branch || "", branchExists: true });
    }
    seasonCache.set(nextYear, next);
    seasonIndex.seasons[String(year)] = { ...(seasonIndex.seasons[String(year)] || {}), year, status: "archived", archived: true, archivedAt: current.archivedAt, savedAt: current.savedAt };
    seasonIndex.seasons[String(nextYear)] = { year: nextYear, status: "current", archived: false, savedAt: next.savedAt, createdAt: new Date().toISOString() };
    activeYear = nextYear;
    seasonIndex.activeYear = activeYear;
    await persistSeasonIndex(`Kaiser Family Fantasy SMX: activate ${nextYear} after archiving ${year}`);
    publicHistoryCache.clear();
    return send(res, 200, { ok: true, archivedYear: year, currentYear: nextYear, path: seasonPath(nextYear), commit: nextSave.commit || null });
  }

  if (url.pathname === "/api/seasons/athletes" && req.method === "GET") {
    requireCommissioner(req);
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const database = await loadSeasonDatabase(year);
    const athletes = Array.isArray(database.state.kaiserFantasyAthletes) ? database.state.kaiserFantasyAthletes : [];
    return send(res, 200, {
      year,
      athletes: athletes.map((athlete, index) => ({
        index,
        id: String(athlete?.id || athlete?.riderId || ""),
        name: String(athlete?.name || athlete?.riderName || ""),
        number: String(athlete?.number || athlete?.racingNumber || ""),
        primarySeries: String(athlete?.primarySeries || athlete?.class || athlete?.riderClass || ""),
        secondarySeries: Array.isArray(athlete?.secondarySeries) ? athlete.secondarySeries.map(String) : [],
        raceTeam: String(athlete?.raceTeam || ""),
        manufacturer: String(athlete?.manufacturer || "")
      }))
    });
  }

  if (url.pathname === "/api/seasons/copy-athlete" && req.method === "POST") {
    requireCommissioner(req);
    await ensureGithubReady();
    const body = await readBody(req);
    const sourceYear = Number(body.sourceYear), destinationYear = Number(body.destinationYear);
    const sourceAthleteIndex = Number(body.sourceAthleteIndex);
    if (!validYear(sourceYear) || !validYear(destinationYear) || sourceYear === destinationYear) {
      throw new Error("Choose two different valid seasons for the athlete copy.");
    }
    if (!Number.isInteger(sourceAthleteIndex) || sourceAthleteIndex < 0) throw new Error("Choose one athlete from the source season.");
    const source = await loadSeasonDatabase(sourceYear);
    const sourceAthletes = Array.isArray(source.state.kaiserFantasyAthletes) ? source.state.kaiserFantasyAthletes : [];
    const sourceAthlete = sourceAthletes[sourceAthleteIndex];
    if (!sourceAthlete) return send(res, 409, { error: "That source athlete is no longer available. Reload the source athlete list and try again." });
    const expectedId = String(body.expectedId || "").trim();
    const expectedName = String(body.expectedName || "").trim();
    const expectedClass = String(body.expectedPrimarySeries || "").trim();
    if ((expectedId && expectedId !== String(sourceAthlete.id || sourceAthlete.riderId || ""))
      || (expectedName && normalizedName(expectedName) !== normalizedName(sourceAthlete.name || sourceAthlete.riderName || ""))
      || (expectedClass && normalizedName(expectedClass) !== normalizedName(sourceAthlete.primarySeries || sourceAthlete.class || sourceAthlete.riderClass || ""))) {
      return send(res, 409, { error: "The source athlete changed after the list was loaded. Reload the athlete list before copying." });
    }
    const destination = await loadSeasonDatabase(destinationYear);
    const destinationAthletes = Array.isArray(destination.state.kaiserFantasyAthletes)
      ? cloneJson(destination.state.kaiserFantasyAthletes) : [];
    const existingIndex = destinationAthletes.findIndex(existing => sameRiderIdentity(existing, sourceAthlete));
    const copiedAthlete = cloneJson(sourceAthlete);
    const replacedExisting = existingIndex >= 0;
    if (replacedExisting) destinationAthletes[existingIndex] = copiedAthlete;
    else destinationAthletes.push(copiedAthlete);
    destination.state.kaiserFantasyAthletes = destinationAthletes;

    let updatedRosterCopies = 0;
    const destinationTeams = Array.isArray(destination.state.kaiserFantasyTeams) ? destination.state.kaiserFantasyTeams : [];
    destination.state.kaiserFantasyTeams = destinationTeams.map(team => ({
      ...team,
      roster: (Array.isArray(team.roster) ? team.roster : []).map(rosterAthlete => {
        if (!sameRiderIdentity(rosterAthlete, sourceAthlete)) return rosterAthlete;
        updatedRosterCopies++;
        return cloneJson(copiedAthlete);
      })
    }));
    // Give the browser season cache an explicit per-key update marker so an
    // already-open destination season refreshes its athlete/roster copies.
    const updatedAt = Math.max(Date.now(), ...Object.values(destination.keyUpdatedAt || {}).map(value => Number(value) || 0)) + 1;
    destination.keyUpdatedAt = {
      ...(destination.keyUpdatedAt || {}),
      kaiserFantasyAthletes: updatedAt,
      ...(updatedRosterCopies ? { kaiserFantasyTeams: updatedAt } : {})
    };

    const saved = await saveSeasonDatabase(
      destinationYear,
      destination,
      `Kaiser Family Fantasy SMX: copy ${copiedAthlete.name || "athlete"} from ${sourceYear} to ${destinationYear}`
    );
    publicHistoryCache.delete(destinationYear);
    return send(res, 200, {
      ok: true,
      sourceYear,
      destinationYear,
      athlete: { id: String(copiedAthlete.id || copiedAthlete.riderId || ""), name: String(copiedAthlete.name || copiedAthlete.riderName || ""), primarySeries: String(copiedAthlete.primarySeries || copiedAthlete.class || copiedAthlete.riderClass || ""), number: String(copiedAthlete.number || "") },
      copiedCount: 1,
      replacedExisting,
      updatedRosterCopies,
      destinationAthleteCount: destination.state.kaiserFantasyAthletes.length,
      path: saved.path
    });
  }

  if (url.pathname === "/api/seasons/copy" && req.method === "POST") {
    requireCommissioner(req);
    await ensureGithubReady();
    const body = await readBody(req);
    const sourceYear = Number(body.sourceYear), destinationYear = Number(body.destinationYear);
    const parts = Array.isArray(body.parts) ? [...new Set(body.parts.filter(part => ["riders", "schedule"].includes(part)))] : [];
    const riderSeries = String(body.riderSeries || "all");
    const scheduleSeries = String(body.scheduleSeries || "all");
    if (!validYear(sourceYear) || !validYear(destinationYear) || sourceYear === destinationYear || !parts.length) throw new Error("Choose two different valid seasons and at least one copy type.");
    if (parts.includes("riders") && !COPY_SERIES.has(riderSeries)) throw new Error("Choose a valid athlete series to copy.");
    if (parts.includes("schedule") && !COPY_SERIES.has(scheduleSeries)) throw new Error("Choose a valid schedule series to copy.");
    const source = await loadSeasonDatabase(sourceYear);
    const destination = await loadSeasonDatabase(destinationYear);
    let copiedRiderCount = 0, copiedScheduleCount = 0;
    if (parts.includes("riders")) {
      const sourceRiders = Array.isArray(source.state.kaiserFantasyAthletes) ? cloneJson(source.state.kaiserFantasyAthletes) : [];
      const riders = sourceRiders.filter(rider => athleteMatchesCopySeries(rider, riderSeries));
      copiedRiderCount = riders.length;
      if (riderSeries === "all") {
        // Preserve the original all-series operation: replace the full directory.
        destination.state.kaiserFantasyAthletes = riders;
      } else {
        // A series-scoped operation upserts only that series' athletes. Other
        // destination series remain untouched, and multi-series athletes remain
        // one record because the model stores a single shared athlete profile.
        const merged = Array.isArray(destination.state.kaiserFantasyAthletes) ? cloneJson(destination.state.kaiserFantasyAthletes) : [];
        for (const rider of riders) {
          const existingIndex = merged.findIndex(existing => sameRiderIdentity(existing, rider));
          if (existingIndex >= 0) merged[existingIndex] = cloneJson(rider);
          else merged.push(cloneJson(rider));
        }
        destination.state.kaiserFantasyAthletes = merged;
      }
      const byId = new Map(riders.map(rider => [String(rider.id || rider.riderId || ""), rider]).filter(([key]) => key));
      const byNameClass = new Map(riders.map(rider => [`${normalizedName(rider.name || rider.riderName)}|${normalizedName(rider.primarySeries || rider.class || rider.riderClass)}`, rider]));
      destination.state.kaiserFantasyTeams = (Array.isArray(destination.state.kaiserFantasyTeams) ? destination.state.kaiserFantasyTeams : []).map(team => ({
        ...team,
        roster: (Array.isArray(team.roster) ? team.roster : []).map(rosterRider => {
          const replacement = byId.get(String(rosterRider.id || rosterRider.riderId || "")) || byNameClass.get(`${normalizedName(rosterRider.name || rosterRider.riderName)}|${normalizedName(rosterRider.primarySeries || rosterRider.class || rosterRider.riderClass)}`);
          return replacement ? cloneJson(replacement) : rosterRider;
        })
      }));
    }
    if (parts.includes("schedule")) {
      const sourceEvents = Array.isArray(source.state.kaiserFantasySchedule) ? source.state.kaiserFantasySchedule : [];
      const events = sourceEvents.filter(event => eventMatchesCopySeries(event, scheduleSeries));
      copiedScheduleCount = events.length;
      const copiedEvents = events.map(event => ({
        ...cloneJson(event), id: crypto.randomUUID(), date: cleanSeasonDate(event.date, destinationYear), endDate: cleanSeasonDate(event.endDate, destinationYear)
      }));
      if (scheduleSeries === "all") {
        // Preserve the original all-series operation: replace the full calendar.
        destination.state.kaiserFantasySchedule = copiedEvents;
      } else {
        // Replace only the selected destination series, retaining every other
        // series' events and giving copied events fresh IDs in the new season.
        const existingEvents = Array.isArray(destination.state.kaiserFantasySchedule) ? destination.state.kaiserFantasySchedule : [];
        destination.state.kaiserFantasySchedule = existingEvents.filter(event => !eventMatchesCopySeries(event, scheduleSeries)).concat(copiedEvents);
      }
    }
    const copyDescription = [
      parts.includes("riders") ? `athletes (${riderSeries})` : "",
      parts.includes("schedule") ? `schedule (${scheduleSeries})` : ""
    ].filter(Boolean).join(" and ");
    const saved = await saveSeasonDatabase(destinationYear, destination, `Kaiser Family Fantasy SMX: copy ${copyDescription} from ${sourceYear} to ${destinationYear}`);
    publicHistoryCache.delete(sourceYear);
    publicHistoryCache.delete(destinationYear);
    return send(res, 200, {
      ok: true, sourceYear, destinationYear, copied: parts,
      riderSeries: parts.includes("riders") ? riderSeries : null,
      scheduleSeries: parts.includes("schedule") ? scheduleSeries : null,
      copiedRiderCount, copiedScheduleCount,
      riderCount: destination.state.kaiserFantasyAthletes.length,
      scheduleCount: destination.state.kaiserFantasySchedule.length,
      path: saved.path
    });
  }

  if (url.pathname === "/api/public/draft-projections" && req.method === "GET") {
    await ensureGithubReady();
    const room = url.searchParams.get("room") || "SMX";
    const roomClasses = DRAFT_PROJECTION_ROOMS[room];
    if (!roomClasses) return send(res, 400, { error: "Choose a valid draft room." });
    // Projection history must never jump ahead into a future league workspace.
    // Use the current calendar year (or an explicit test override), capped at
    // the configured active season so a league cannot project from a future year.
    const currentVancouverYear = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver", year: "numeric" }).format(new Date()));
    const requestedProjectionYear = Number(process.env.KF_PROJECTION_REFERENCE_YEAR || currentVancouverYear);
    const projectionYear = Math.min(validYear(requestedProjectionYear) ? requestedProjectionYear : currentVancouverYear, activeYear);
    // Timeline values are calendar-season windows ending in projectionYear.
    // Keep the API default at all-time for compatibility with existing clients.
    const timeline = String(url.searchParams.get("timeline") || "all").toLowerCase();
    if (!["1", "2", "5", "all"].includes(timeline)) {
      return send(res, 400, { error: "Choose a valid projection timeline: 1, 2, 5, or all." });
    }
    const smxEventType = String(url.searchParams.get("smxEventType") || "Supercross").trim();
    const validSmxEventTypes = ["Supercross", "Motocross", "SMX", "Overall SMX"];
    if (room === "SMX" && !validSmxEventTypes.includes(smxEventType)) {
      return send(res, 400, { error: "Choose Supercross, Motocross, SMX, or Overall SMX for the SMX projected picks." });
    }

    const activeDatabase = await loadSeasonDatabase(activeYear);
    const currentAthletes = Array.isArray(activeDatabase.state.kaiserFantasyAthletes)
      ? activeDatabase.state.kaiserFantasyAthletes : [];
    const years = [...new Set([
      projectionYear,
      ...Object.keys(seasonIndex.seasons || {}).map(Number).filter(year => validYear(year) && year <= projectionYear)
    ])].sort((a, b) => b - a);
    const timelineYears = timeline === "all"
      ? years
      : years.filter(year => year >= projectionYear - Number(timeline) + 1 && year <= projectionYear);
    const databases = [];
    for (const year of timelineYears) {
      try { databases.push({ year, database: year === activeYear ? activeDatabase : await loadSeasonDatabase(year) }); }
      catch (error) { console.warn(`Could not read ${year} for public draft projections: ${error.message}`); }
    }

    const projectionToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const isOverallSmx = room === "SMX" && smxEventType === "Overall SMX";
    const projectionTypes = isOverallSmx ? ["Supercross", "SMX", "Motocross"] : [smxEventType];
    const roundIndexesByType = new Map(projectionTypes.map(type => [
      type,
      new Map(databases.map(({ year, database }) => [
        year, buildDraftProjectionRoundIndex(database, room, type, year, projectionToday)
      ]))
    ]));
    const projections = [];
    for (const athlete of currentAthletes) {
      if (!athlete || athlete.seriesArchived) continue;
      const primaryClass = String(athlete.primarySeries || athlete.class || athlete.riderClass || athlete.category || "").trim();
      const secondaryClasses = Array.isArray(athlete.secondarySeries) ? athlete.secondarySeries.map(value => String(value || "").trim()) : [];
      const athleteClasses = [primaryClass, ...secondaryClasses].filter(Boolean);
      if (!athleteClasses.some(value => roomClasses.includes(value))) continue;
      // Use the primary class whenever it belongs to this room. If the rider is
      // draft-eligible only through a secondary class, use that class for the
      // room-specific historical average. This matches roster scoring rules.
      const projectionClass = roomClasses.includes(primaryClass) ? primaryClass : roomClasses.find(value => athleteClasses.includes(value));
      const riderId = athlete.id || athlete.riderId || "";
      const riderName = athlete.name || athlete.riderName || "Unnamed athlete";
      const projectionBreakdown = {};

      for (const projectionType of projectionTypes) {
        const yearlyParticipation = [];
        for (const { year, database } of databases) {
          const summary = summarizeHistoricalRider(database, riderId, riderName, projectionClass, year);
          const seasonRounds = new Set();
          const seasonRegions = new Set();
          let seasonPoints = 0;
          for (const record of summary.records) {
            const division = String(record.division || record.riderClass || "").trim();
            const recordRoom = draftProjectionRoomForSeries(record.series || record.riderClass || division);
            if (normalizedName(division) !== normalizedName(projectionClass) || recordRoom !== room) continue;
            if (room === "SMX" && !recordMatchesSmxProjectionType(record, projectionType)) continue;
            const eventKey = draftProjectionEventKey(record, year);
            seasonRounds.add(eventKey);
            seasonPoints += Number(record.points || 0);
            if (room === "SMX" && normalizedName(projectionClass) === "250" && normalizedName(projectionType) === "supercross") {
              const region = draftProjectionRegion(record.eventTypeDetail);
              if (region === "East" || region === "West") seasonRegions.add(region);
            }
          }
          yearlyParticipation.push({ year, rounds: seasonRounds, regions: seasonRegions, points: seasonPoints });
        }

        const is250Supercross = room === "SMX"
          && normalizedName(projectionClass) === "250"
          && normalizedName(projectionType) === "supercross";
        projectionBreakdown[projectionType] = calculateDraftProjectionComponent(
          yearlyParticipation,
          roundIndexesByType.get(projectionType),
          is250Supercross
        );
      }

      const primaryProjection = projectionBreakdown[smxEventType] || projectionBreakdown.Supercross;
      const average = isOverallSmx
        ? (Number(projectionBreakdown.Supercross.average || 0) * 2
          + Number(projectionBreakdown.SMX.average || 0) * 2
          + Number(projectionBreakdown.Motocross.average || 0)) / 5
        : primaryProjection.average;
      const enteredRounds = isOverallSmx
        ? projectionTypes.reduce((sum, type) => sum + Number(projectionBreakdown[type].rounds || 0), 0)
        : primaryProjection.rounds;
      const totalRoundsRun = isOverallSmx
        ? projectionTypes.reduce((sum, type) => sum + Number(projectionBreakdown[type].totalRoundsRun || 0), 0)
        : primaryProjection.totalRoundsRun;
      const totalPoints = isOverallSmx
        ? (Number(projectionBreakdown.Supercross.totalPoints || 0) * 2
          + Number(projectionBreakdown.SMX.totalPoints || 0) * 2
          + Number(projectionBreakdown.Motocross.totalPoints || 0)) / 5
        : primaryProjection.totalPoints;
      const projectedScore = isOverallSmx
        ? calculateOverallSmxWeightedProjection(projectionBreakdown)
        : primaryProjection.projectedScore;

      projections.push({
        id: String(riderId || normalizedName(riderName) + "-" + normalizedName(primaryClass)),
        name: riderName,
        number: String(athlete.number || ""),
        primarySeries: primaryClass,
        class: primaryClass,
        secondarySeries: secondaryClasses,
        pointsLeader: athlete.pointsLeader === true,
        reigningSMXChampion: athlete.reigningSMXChampion === true,
        reigningTripleCrownChampion: athlete.reigningTripleCrownChampion === true,
        reigningWorldChampion: athlete.reigningWorldChampion === true,
        reigningMXONChampion: athlete.reigningMXONChampion === true,
        secondaryNumbers: athlete.secondaryNumbers && typeof athlete.secondaryNumbers === "object" && !Array.isArray(athlete.secondaryNumbers)
          ? Object.fromEntries(Object.entries(athlete.secondaryNumbers).filter(([series]) => secondaryClasses.includes(String(series)) && roomClasses.includes(String(series))))
          : {},
        nationality: String(athlete.nationality || ""),
        nationalityRegion: String(athlete.nationalityRegion || ""),
        manufacturer: String(athlete.manufacturer || ""),
        raceTeam: String(athlete.raceTeam || athlete.riderRaceTeam || ""),
        average,
        rounds: enteredRounds,
        totalRoundsRun,
        participationRate: totalRoundsRun ? Math.min(1, enteredRounds / totalRoundsRun) : 0,
        projectedScore,
        totalPoints,
        averageClass: projectionClass,
        ...(isOverallSmx ? { projectionBreakdown } : {})
      });
    }

    projections.sort((a, b) => Number(b.projectedScore) - Number(a.projectedScore)
      || Number(b.average) - Number(a.average)
      || Number(b.rounds) - Number(a.rounds)
      || Number(b.totalPoints) - Number(a.totalPoints)
      || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const includedYears = databases.map(({ year }) => year).sort((a, b) => b - a);
    return send(res, 200, {
      ok: true, room, activeYear, projectionYear, timeline,
      smxEventType: room === "SMX" ? smxEventType : null,
      projectionWeights: isOverallSmx ? { Supercross: 2, SMX: 2, Motocross: 1 } : null,
      timelineLabel: timeline === "all" ? "All Time" : `Last ${timeline} ${timeline === "1" ? "Year" : "Years"}`,
      includedYears,
      athletes: projections
    });
  }

  if (url.pathname === "/api/public/race-results" && req.method === "GET") {
    await ensureGithubReady();
    const year = Number(url.searchParams.get("year") || activeYear);
    const recordId = url.searchParams.get("recordId") || "";
    const resultGroupId = url.searchParams.get("resultGroupId") || "";
    if (!validYear(year)) return send(res, 400, { error: "Choose a valid season year." });
    if (!recordId && !resultGroupId) return send(res, 400, { error: "A scored result ID is required." });
    if (recordId.length > 160 || resultGroupId.length > 160) return send(res, 400, { error: "The scored result ID is invalid." });
    const database = await loadSeasonDatabase(year);
    const race = buildPublicRaceResults(database, recordId, resultGroupId, year);
    if (!race) return send(res, 404, { error: "That scored race result could not be found in the selected season." });
    return send(res, 200, { ok: true, race });
  }

  if (url.pathname === "/api/public/athlete-history" && req.method === "GET") {
    await ensureGithubReady();
    const riderId = url.searchParams.get("riderId") || "";
    const riderName = url.searchParams.get("name") || "";
    const riderClass = url.searchParams.get("class") || "";
    if (!riderId && !riderName) return send(res, 400, { error: "A rider ID or name is required." });

    // Every non-current season is an archive, including years that older
    // versions called historical workspaces. Public profiles receive only the
    // sanitized scored-rider history, never the archived season workspace.
    const historicalYears = Object.keys(seasonIndex.seasons || {})
      .map(Number).filter(year => validYear(year) && year < activeYear);
    const years = [...new Set([activeYear, ...historicalYears])].sort((a, b) => b - a);
    const seasons = [];
    for (const year of years) {
      try {
        const database = await loadSeasonDatabase(year);
        const result = summarizeHistoricalRider(database, riderId, riderName, riderClass, year);
        if (result.records.length) seasons.push(result);
      } catch (error) {
        console.warn(`Could not read public athlete history for ${year}: ${error.message}`);
      }
    }

    const records = sortAthleteHistoryRecords(seasons.flatMap(season => season.records || []));
    const groups = new Map(), allRounds = new Set();
    for (const record of records) {
      const series = String(record.series || record.riderClass || "Unknown");
      const division = String(record.division || record.riderClass || "Unknown");
      const key = `${normalizedName(series)}|${normalizedName(division)}`;
      if (!groups.has(key)) groups.set(key, { series, division, total: 0, rounds: new Set() });
      const group = groups.get(key);
      group.total += Number(record.points || 0);
      const roundKey = scoreRoundKey(record);
      group.rounds.add(roundKey);
      allRounds.add(roundKey);
    }
    const averages = [...groups.values()].map(group => ({
      series: group.series, division: group.division, total: group.total, rounds: group.rounds.size,
      average: group.rounds.size ? group.total / group.rounds.size : 0
    })).sort((a, b) => a.series.localeCompare(b.series) || a.division.localeCompare(b.division));
    const totalPoints = records.reduce((sum, record) => sum + Number(record.points || 0), 0);
    const currentSeasonPoints = records.filter(record => Number(record.seasonYear) === activeYear)
      .reduce((sum, record) => sum + Number(record.points || 0), 0);
    const rounds = allRounds.size;
    return send(res, 200, {
      activeYear, seasons, records,
      career: { totalPoints, rounds, average: rounds ? totalPoints / rounds : 0, segmentCount: records.length, currentSeasonPoints, averages }
    });
  }

  if (url.pathname === "/api/commissioner/batch-athlete-history" && req.method === "POST") {
    requireCommissioner(req);
    await ensureGithubReady();
    const body = await readBody(req);
    const year = Number(body.year || activeYear);
    if (!validYear(year)) throw new Error("Choose a valid destination season before searching other seasons.");
    requireYearAccess(req, year);
    const riders = Array.isArray(body.riders) ? body.riders.slice(0, 100) : [];
    if (!riders.length) throw new Error("No result riders were supplied for cross-season lookup.");
    const requests = riders.map((rider, index) => ({
      index, name: String(rider?.name || "").trim().slice(0, 100),
      number: String(rider?.number || "").trim().slice(0, 16), division: String(rider?.division || "").trim().slice(0, 40)
    }));
    const wantedNames = new Set(requests.map(row => normalizeBatchHistoryName(row.name)).filter(Boolean));
    const byName = new Map();
    // Search every season file that exists in the configured GitHub season
    // directory, not only years earlier than the selected destination. This
    // allows current-season imports to reuse a rider profile from a later
    // workspace or a newer season. The selected destination itself is omitted
    // because its athletes were already checked by the normal client-side match.
    const indexedYears = Object.keys(seasonIndex.seasons || {}).map(Number).filter(validYear);
    const directory = await listBatchHistorySeasonDirectory();
    const sourceFiles = new Set((directory.entries || []).filter(entry => entry.type === "file").map(entry => String(entry.path || "")).filter(Boolean));
    const directoryYears = (directory.entries || []).filter(entry => entry.type === "file")
      .map(entry => String(entry.name || "").match(/^(\d{4})\.json(?:\.gz)?$/))
      .filter(Boolean).map(match => Number(match[1])).filter(validYear);
    const candidateYears = [...new Set([...indexedYears, ...directoryYears, activeYear])]
      .filter(sourceYear => validYear(sourceYear) && sourceYear !== year);
    // When GitHub provided the folder listing, only scan years with an actual
    // season file. This avoids probing stale index entries one-by-one.
    const sourceYears = candidateYears.filter(sourceYear => !directory.found || sourceFiles.has(seasonPath(sourceYear)) || sourceFiles.has(legacySeasonPath(sourceYear)))
      .sort((a, b) => b - a);
    let nextYearIndex = 0;
    const worker = async () => {
      while (true) {
        const sourceYear = sourceYears[nextYearIndex++];
        if (!sourceYear) return;
        const sourceAthletes = await loadSeasonAthleteProfiles(sourceYear, directory.found ? sourceFiles : null);
        for (const athlete of sourceAthletes) {
          if (!athlete || athlete.seriesArchived) continue;
          const key = normalizeBatchHistoryName(athlete.name);
          if (!key || !wantedNames.has(key)) continue;
          if (!byName.has(key)) byName.set(key, []);
          byName.get(key).push({ sourceYear, sourceId: String(athlete.id || ""), athlete: serializeBatchHistoryAthlete(athlete) });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, sourceYears.length || 1) }, () => worker()));
    const results = requests.map(request => {
      const resolved = resolveBatchHistoryCandidate(byName.get(normalizeBatchHistoryName(request.name)) || [], request);
      return { index: request.index, name: request.name, division: request.division, ...resolved };
    });
    return send(res, 200, { ok: true, year, sourceYearsScanned: sourceYears.length, sourceYears, results });
  }

  if (url.pathname === "/api/commissioner/team-research" && req.method === "POST") {
    requireCommissioner(req);
    const body = await readBody(req);
    const year = Number(body.year || activeYear);
    if (!validYear(year)) throw new Error("Choose a valid season year for team research.");
    requireYearAccess(req, year);
    const series = String(body.series || "").trim();
    const allowedSeries = new Set(["SMX", "Triple Crown Series", "MXGP", "MXON", "F1", "MotoGP"]);
    if (!allowedSeries.has(series)) throw new Error("Choose a valid series before researching race teams.");
    const riders = Array.isArray(body.riders) ? body.riders.slice(0, 40) : [];
    if (!riders.length) throw new Error("No riders were supplied for team research.");
    const results = new Array(riders.length);
    const knownTeams = Array.isArray(body.knownTeams) ? body.knownTeams.map(value => String(value || "").trim()).filter(Boolean).slice(0, 120) : [];
    // Keep public search traffic modest while avoiding a slow sequential
    // request chain for a full 250/450 entry list.
    let nextIndex = 0;
    const worker = async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= riders.length) return;
        const rider = riders[index] || {};
        const name = String(rider.name || "").trim().slice(0, 100);
        const number = String(rider.number || "").trim().slice(0, 12);
        const division = String(rider.division || body.division || "").trim().slice(0, 40);
        if (!name && !number) { results[index] = { index, error: "A rider name or number is required." }; continue; }
        try {
          const found = await researchRaceTeam({ name, number, series, division, year, knownTeams });
          results[index] = { index, name, number, ...found };
        } catch (error) {
          results[index] = { index, name, number, error: error.message || "Team research failed." };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, riders.length) }, () => worker()));
    return send(res, 200, { ok: true, year, series, results });
  }

  if (url.pathname === "/api/commissioner/hometown-research" && req.method === "POST") {
    requireCommissioner(req);
    const body = await readBody(req);
    const year = Number(body.year || activeYear);
    if (!validYear(year)) throw new Error("Choose a valid season year for hometown research.");
    requireYearAccess(req, year);
    const hometowns = Array.isArray(body.hometowns)
      ? [...new Set(body.hometowns.map(value => String(value || "").trim()).filter(Boolean))].slice(0, 40)
      : [];
    if (!hometowns.length) throw new Error("No rider hometowns were supplied for lookup.");
    const results = [];
    // OpenStreetMap's public Nominatim service asks clients to keep requests
    // at or below one request per second; researchHometown enforces that limit.
    for (let index = 0; index < hometowns.length; index++) {
      const hometown = hometowns[index];
      try {
        results.push({ index, ...await researchHometown(hometown) });
      } catch (error) {
        results.push({ index, hometown, found: false, provider: "OpenStreetMap Nominatim", error: error.message || "Hometown lookup failed." });
      }
    }
    return send(res, 200, { ok: true, year, results });
  }

  if (url.pathname === "/api/results/preview" && req.method === "POST") {
    const body = await readBody(req);
    const result = await fetchOfficialResults({
      url: body.url, series: body.series, division: body.division, csv: body.csv, csvName: body.csvName,
      event: body.event, round: body.round, eventDate: body.eventDate, eventLocation: body.eventLocation, eventType: body.eventType, eventTypeDetail: body.eventTypeDetail,
      phase: body.phase, supercrossFormat: body.supercrossFormat
    });
    return send(res, 200, result);
  }

  if (url.pathname === "/api/github/status" && req.method === "GET") {
    // This endpoint is a live GitHub API probe, not a report of the server's
    // in-memory season cache. Resolve the active year, then read the selected
    // season file from GitHub before allowing the UI to display Connected.
    await ensureIndexLoaded();
    const statusYear = url.searchParams.has("year") ? selectedYear(url) : activeYear;
    requireYearAccess(req, statusYear);
    const status = await githubBackup.getStatus({
      dataPath: seasonPath(statusYear), fallbackDataPath: legacySeasonPath(statusYear),
      storageMode: "github-only", storageLabel: `GitHub season files in ${githubBackup.getConfigSummary().repository}`,
      activeSavedAt: seasonCache.get(statusYear)?.savedAt || 0,
      activeYear,
      statusYear,
      autoSaveLastAt: githubAutoLastAt,
      autoSaveLastError: githubAutoLastError,
      lastSync: githubLastSync
    });
    status.verified = !!status.configured && !status.error;
    status.verifiedAt = status.verified ? new Date().toISOString() : "";
    status.build = BUILD_ID;
    return send(res, 200, status);
  }

  if (url.pathname === "/api/github/save" && req.method === "POST") {
    const body = await readBody(req);
    if (!githubBackup.authorize(req.headers["x-kf-github-backup-password"])) return send(res, 401, { error: "GitHub backup password is incorrect or not configured." });
    const year = Number(body.year || activeYear);
    if (!validYear(year)) throw new Error("Choose a valid season year to save.");
    requireYearAccess(req, year);
    const database = await loadSeasonDatabase(year);
    const saved = await saveSeasonDatabase(year, database, `Kaiser Family Fantasy SMX: manual save of ${year} season`);
    await persistSeasonIndex(`Kaiser Family Fantasy SMX: confirm ${year} season save`);
    return send(res, 200, saved);
  }

  if (url.pathname === "/api/github/reload" && req.method === "POST") {
    const body = await readBody(req);
    if (!githubBackup.authorize(req.headers["x-kf-github-backup-password"])) return send(res, 401, { error: "GitHub backup password is incorrect or not configured." });
    const year = Number(body.year || activeYear);
    requireYearAccess(req, year);
    const database = await reloadSeasonFromGithub(year);
    return send(res, 200, { ok: true, source: "GitHub", seasonYear: year, savedAt: database.savedAt, message: `Loaded season ${year} from GitHub.` });
  }

  if (url.pathname === "/api/state/batch" && req.method === "PUT") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const body = await readBody(req);
    if (!body.values || typeof body.values !== "object" || Array.isArray(body.values)) return send(res, 400, { error: "The submitted season updates must be an object keyed by data category." });
    const values = onlyKnownState(body.values);
    if (!Object.keys(values).length || Object.keys(values).length !== Object.keys(body.values).length) return send(res, 400, { error: "The submitted season updates contain no valid categories or include an unknown category." });
    const database = await loadSeasonDatabase(year);
    const stamp = Number(body.updatedAt) || Date.now();
    const result = await saveSeasonKeyBatch(year, database, values, stamp, `Kaiser Family Fantasy SMX: batch update ${year} season data`);
    return send(res, 200, { ok: true, ...result, storage: "GitHub", seasonYear: year });
  }

  if (url.pathname === "/api/state/entities" && req.method === "PUT") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const body = await readBody(req);
    const database = await loadSeasonDatabase(year);
    const stamp = Number(body.updatedAt) || Date.now();
    const result = await saveSeasonEntityPatches(year, database, body.patches, stamp, `Kaiser Family Fantasy SMX: update individual ${year} athlete/team records`);
    return send(res, 200, { ok: true, ...result, storage: "GitHub", seasonYear: year });
  }

  if (url.pathname === "/api/scoring/records" && req.method === "PUT") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const body = await readBody(req);
    const database = await loadSeasonDatabase(year);
    const stamp = Number(body.updatedAt) || Date.now();
    const result = await saveSeasonScoreRecords(year, database, body.records, stamp, `Kaiser Family Fantasy SMX: correct selected ${year} historical scoring records`);
    return send(res, 200, { ok: true, ...result, storage: "GitHub", seasonYear: year });
  }

  if (url.pathname === "/api/scoring/result-group" && req.method === "PUT") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const body = await readBody(req);
    const database = await loadSeasonDatabase(year);
    const stamp = Number(body.updatedAt) || Date.now();
    const result = await saveSeasonScoreGroup(year, database, body.replaceGroupKey || "", body.records, stamp, `Kaiser Family Fantasy SMX: save one scored ${year} event group`);
    return send(res, 200, { ok: true, ...result, storage: "GitHub", seasonYear: year });
  }

  if (url.pathname === "/api/state/profile-image" && req.method === "GET") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const athleteId = String(url.searchParams.get("id") || "").trim();
    const athleteName = String(url.searchParams.get("name") || "").trim();
    if (!athleteId && !athleteName) return send(res, 400, { error: "An athlete ID or name is required." });
    const database = await loadSeasonDatabase(year);
    const record = findAthleteProfileImageRecord(database.state, {
      id: athleteId, name: athleteName, athleteClass: url.searchParams.get("class") || ""
    });
    return send(res, 200, {
      ok: true, seasonYear: year, found: !!record,
      athleteId: String(record?.id ?? record?.riderId ?? athleteId),
      profileImage: record ? athleteProfileImageValue(record) : "",
      updatedAt: Number(database.keyUpdatedAt?.kaiserFantasyAthletes || database.savedAt || 0)
    });
  }

  if (url.pathname === "/api/state" && req.method === "GET") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const database = await loadSeasonDatabase(year);
    const deferScores = url.searchParams.get("excludeScores") === "1";
    const includeProfileImages = ["1", "true"].includes(String(url.searchParams.get("includeProfileImages") || "").toLowerCase());
    const state = publicStateForClient(database.state, { includeProfileImages, excludeScores: deferScores });
    return send(res, 200, {
      version: database.version, state, keyUpdatedAt: database.keyUpdatedAt, savedAt: database.savedAt,
      ...(deferScores ? { deferredKeys: ["kaiserFantasyScores"], scoreSummary: buildPublicScoreSummary(database) } : {}),
      storageMode: "github", storageLabel: `GitHub season file ${seasonPath(year)}`,
      seasonYear: year, activeYear, archived: year < activeYear, status: year < activeYear ? "archived" : "current"
    });
  }

  if (url.pathname === "/api/state" && req.method === "PUT") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const body = await readBody(req);
    if (!body.state || typeof body.state !== "object" || Array.isArray(body.state)) return send(res, 400, { error: "The submitted league state must be a JSON object." });
    const database = await loadSeasonDatabase(year);
    const incoming = onlyKnownState(body.state);
    assertValidProfileImagesInState(incoming);
    const prepared = hydrateStateProfileImages(database, incoming);
    const stamp = Number(body.updatedAt) || Date.now();
    database.state = { ...emptyState(), ...prepared };
    for (const key of KEYS) database.keyUpdatedAt[key] = stamp;
    const saved = await saveSeasonDatabase(year, database, `Kaiser Family Fantasy SMX: restore ${year} season to GitHub`);
    await persistSeasonIndex(`Kaiser Family Fantasy SMX: register ${year} season`);
    return send(res, 200, { ok: true, keysSaved: Object.keys(incoming).length, savedAt: database.savedAt, storage: "GitHub", seasonYear: year, commit: saved.commit || null });
  }

  if (url.pathname === "/api/state" && req.method === "DELETE") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const database = emptyDatabase(year);
    const clearedAt = Date.now();
    for (const key of KEYS) database.keyUpdatedAt[key] = clearedAt;
    await saveSeasonDatabase(year, database, `Kaiser Family Fantasy SMX: clear ${year} season in GitHub`);
    await persistSeasonIndex(`Kaiser Family Fantasy SMX: register cleared ${year} season`);
    return send(res, 200, { ok: true, savedAt: database.savedAt, storage: "GitHub", seasonYear: year });
  }

  const match = url.pathname.match(/^\/api\/state\/([^/]+)$/);
  if (match && req.method === "GET") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const key = decodeURIComponent(match[1]);
    if (!KEYS.has(key)) return send(res, 400, { error: "Unknown data category." });
    const database = await loadSeasonDatabase(year);
    return send(res, 200, {
      ok: true, key, value: publicStateValueForClient(key, database.state[key]), exists: Object.prototype.hasOwnProperty.call(database.state, key),
      updatedAt: Number(database.keyUpdatedAt[key] || database.savedAt || 0), savedAt: database.savedAt, seasonYear: year
    });
  }
  if (match && req.method === "PUT") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const key = decodeURIComponent(match[1]);
    if (!KEYS.has(key)) return send(res, 400, { error: "Unknown data category." });
    const body = await readBody(req);
    if (!Object.prototype.hasOwnProperty.call(body, "value")) return send(res, 400, { error: "The data category value is missing." });
    const database = await loadSeasonDatabase(year);
    const stamp = Number(body.updatedAt) || Date.now();
    const result = await saveSeasonKeyBatch(year, database, { [key]: body.value }, stamp, `Kaiser Family Fantasy SMX: save ${key} for ${year} to GitHub`);
    return send(res, 200, { ok: true, applied: result.appliedKeys.includes(key), appliedKeys: result.appliedKeys, conflicts: result.conflicts, savedAt: database.savedAt, storage: "GitHub", seasonYear: year });
  }

  return send(res, 404, { error: "API endpoint not found." });
}

async function serve(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  if (url.pathname === "/healthz" && req.method === "GET") {
    return send(res, 200, { ok: true, service: "kaiser-family-fantasy-smx-node-api", build: BUILD_ID, storage: "github-only-season-files", activeYear, resultsArchiveConfigured: Boolean(RESULTS_ARCHIVE_URL), timestamp: new Date().toISOString() });
  }
  // Expose the Render-configured archive URL to every browser page from the
  // server, rather than relying on an undefined browser global or a hardcoded
  // host. The URL is public by design because it is used for outbound links.
  if (url.pathname === "/runtime-config.js" && req.method === "GET") {
    const source = `window.KF_RESULTS_ARCHIVE_URL = ${JSON.stringify(RESULTS_ARCHIVE_URL)};\nwindow.KF_RESULTS_ARCHIVE_CONFIGURED = ${RESULTS_ARCHIVE_URL ? "true" : "false"};\n`;
    return send(res, 200, source, "application/javascript; charset=utf-8", { "Cache-Control": "no-store, max-age=0" });
  }
  if (url.pathname.startsWith("/api/")) {
    try { return await handleApi(req, res, url); }
    catch (error) {
      if (error.status !== 401) console.error("API error:", error);
      const status = error.status === 401 ? 401 : (error.status === 400 ? 400 : error.status === 409 ? 409 : (error.status === 403 || error.status === 404 ? 502 : 503));
      return send(res, status, { error: error.message || "GitHub request failed." });
    }
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return send(res, 400, "Bad URL", "text/plain; charset=utf-8"); }
  if (pathname === "/") pathname = "/index.html";
  const pathParts = pathname.split("/").filter(Boolean);
  if (pathParts.some(part => part === "data" || part === ".git" || part === "node_modules" || part === ".env" || (part.startsWith(".env.") && part !== ".env.example"))) {
    return send(res, 404, "Not found", "text/plain; charset=utf-8");
  }
  const file = path.resolve(ROOT, "." + pathname);
  if (!file.startsWith(ROOT + path.sep)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
  try {
    let asset = staticAssetCache.get(file);
    if (!asset) {
      const stat = await fs.promises.stat(file);
      if (!stat.isFile()) return send(res, 404, "Not found", "text/plain; charset=utf-8");
      const contents = await fs.promises.readFile(file);
      const extension = path.extname(file).toLowerCase();
      const compressible = new Set([".html", ".css", ".js", ".json", ".svg", ".txt"]).has(extension);
      asset = {
        body: contents,
        brotli: compressible && contents.length >= 512
          ? zlib.brotliCompressSync(contents, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
          : null,
        gzip: compressible && contents.length >= 512 ? zlib.gzipSync(contents, { level: 6 }) : null,
        contentType: MIME[extension] || "application/octet-stream",
        etag: `W/"${crypto.createHash("sha1").update(contents).digest("hex")}"`,
        lastModified: stat.mtime.toUTCString()
      };
      staticAssetCache.set(file, asset);
    }

    const extension = path.extname(file).toLowerCase();
    const versionedScriptOrStyle = [".js", ".css"].includes(extension) && url.searchParams.has("v");
    const isAsset = url.pathname.startsWith("/assets/");
    const cacheControl = versionedScriptOrStyle
      ? "public, max-age=31536000, immutable"
      : isAsset
        ? "public, max-age=3600, stale-while-revalidate=86400"
        : "no-cache";
    const headers = {
      "Content-Type": asset.contentType,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
      "ETag": asset.etag,
      "Last-Modified": asset.lastModified
    };

    const ifNoneMatch = String(req.headers["if-none-match"] || "").trim();
    const ifModifiedSince = String(req.headers["if-modified-since"] || "").trim();
    const notModified = ifNoneMatch
      ? ifNoneMatch === "*" || ifNoneMatch.split(",").some(value => value.trim() === asset.etag)
      : Boolean(ifModifiedSince && Date.parse(ifModifiedSince) >= Date.parse(asset.lastModified));
    if (notModified) {
      res.writeHead(304, headers);
      return res.end();
    }

    const encodings = String(req.headers["accept-encoding"] || "").toLowerCase().split(",").map(value => {
      const [name, ...parameters] = value.trim().split(";");
      const quality = parameters.map(part => part.trim()).find(part => part.startsWith("q="));
      return { name, quality: quality ? Number(quality.slice(2)) : 1 };
    });
    const accepts = name => encodings.some(item => (item.name === name || item.name === "*") && item.quality > 0);
    let contents = asset.body;
    if (asset.brotli && accepts("br")) {
      contents = asset.brotli;
      headers["Content-Encoding"] = "br";
      headers.Vary = "Accept-Encoding";
    } else if (asset.gzip && accepts("gzip")) {
      contents = asset.gzip;
      headers["Content-Encoding"] = "gzip";
      headers.Vary = "Accept-Encoding";
    }
    headers["Content-Length"] = contents.length;
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    res.end(contents);
  } catch { return send(res, 404, "Not found", "text/plain; charset=utf-8"); }
}

async function main() {
  const server = http.createServer((req, res) => { serve(req, res); });
  server.on("error", error => {
    if (error.code === "EADDRINUSE") console.error(`Port ${PORT} is already in use. Stop the other server, then run npm start again.`);
    else console.error(error);
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    console.log(`Kaiser Family Fantasy SMX is listening on ${HOST}:${PORT}/\nLeague-data persistence: GitHub only (${githubBackup.configured() ? "configured" : "not configured"})\nSeason files: ${SEASON_DIRECTORY}/YYYY.json.gz (gzip-compressed JSON)\nNo Render persistent disk is used for league data.\nPress Ctrl+C to stop the server.`);
    // Bind the port first so hosting health checks and static assets load
    // immediately. The active season (which may contain many profile images) is
    // warmed in the background and shared with the first API requests instead
    // of delaying server startup and Render's port detection.
    if (githubBackup.configured()) {
      ensureGithubReady().then(
        () => console.log(`Loaded active ${activeYear} season from GitHub (${seasonPath(activeYear)}).`),
        error => console.error("Could not load GitHub season data. Shared saving is unavailable until GitHub is reachable:", error.message)
      );
    } else {
      console.warn("GITHUB_TOKEN is not configured. Shared data requires GitHub; local JSON download remains available in the browser.");
    }
  });
}

if (require.main === module) main().catch(error => { console.error("Server startup failed:", error); process.exit(1); });

module.exports = {
  loadSeasonDatabase, reloadSeasonFromGithub, saveSeasonDatabase, saveSeasonKeyBatch, saveSeasonEntityPatches, saveSeasonScoreGroup, saveSeasonScoreRecords,
  applySeasonOverlays, seasonPath, seasonOverlayPath, seasonOverlayKindForKey,
  normalizeDatabase, emptyDatabase, getSeasonRemote, loadSeasonAthleteProfiles, main,
  athleteProfileImageError, validateAthleteProfileImageRecord, assertValidProfileImagesInState,
  athleteProfileImageValue, publicAthleteProfileRecord, publicStateValueForClient, publicStateForClient,
  hydrateStateProfileImages, hydrateEntityPatchProfileImages, findAthleteProfileImageRecord
};
