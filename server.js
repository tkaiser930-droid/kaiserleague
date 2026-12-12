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
const BUILD_ID = "kf-mxon-champion-history-snapshot-20261211c";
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
let githubOperationQueue = Promise.resolve();
let githubAutoLastError = "";
let githubIndexSaveFailed = false;
let githubAutoLastAt = "";
let githubLastSync = { source: "not checked", at: "", message: "" };
const publicHistoryCache = new Map();
const scoreSummaryCache = new Map();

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
function seasonPath(year) { return `${SEASON_DIRECTORY}/${Number(year)}.json.gz`; }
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
async function getSeasonRemote(year) {
  const compressedPath = seasonPath(year);
  const compressed = await githubBackup.getLatestLeagueData(compressedPath);
  if (compressed.found) return compressed;
  // One-time backward compatibility: existing LeagueSave repositories contain
  // plain `YYYY.json` files. Read them as-is; the next save writes `YYYY.json.gz`
  // and thereafter result saves update the compressed file only.
  const legacy = await githubBackup.getLatestLeagueData(legacySeasonPath(year));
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
}

async function loadSeasonDatabase(year) {
  const target = Number(year);
  if (!validYear(target)) throw new Error("Invalid season year.");
  await ensureIndexLoaded();
  if (seasonCache.has(target)) return seasonCache.get(target);
  if (seasonLoadPromises.has(target)) return seasonLoadPromises.get(target);
  const promise = (async () => {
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
          seasonCache.set(target, migrated);
          return migrated;
        }
      }
    }
    const database = remote.found ? normalizeDatabase(remote.data, target, remote.savedAt) : emptyDatabase(target);
    if (remote.found && !seasonIndex.seasons[String(target)]) {
      seasonIndex.seasons[String(target)] = { year: target, status: target < activeYear || database.archived ? "archived" : target === activeYear ? "current" : "workspace", archived: target < activeYear || !!database.archived, createdAt: new Date().toISOString() };
      await persistSeasonIndex(`Kaiser Family Fantasy SMX: register existing ${target} season file`);
    }
    seasonCache.set(target, database);
    return database;
  })();
  seasonLoadPromises.set(target, promise);
  try { return await promise; } finally { seasonLoadPromises.delete(target); }
}
async function saveSeasonDatabase(year, database, message = "Kaiser Family Fantasy SMX: season save") {
  const target = Number(year);
  if (!validYear(target)) throw new Error("Invalid season year.");
  const normalized = normalizeDatabase({ ...database, savedAt: Math.max(Date.now(), Number(database.savedAt || 0) + 1) }, target);
  const wasIndexed = !!seasonIndex.seasons[String(target)];
  let result;
  try {
    result = await queueGithubOperation(() => githubBackup.saveLeagueData(normalized, message, seasonPath(target), seasonRemoteVersions.get(target)));
    seasonRemoteVersions.set(target, { path: seasonPath(target), sha: result.sha || "", branch: result.branch || seasonRemoteVersions.get(target)?.branch || "", branchExists: true });
  } catch (error) {
    githubAutoLastError = `GitHub save for season ${target} failed: ${error.message || "Unknown GitHub error"}`;
    throw error;
  }
  seasonCache.set(target, normalized);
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
  const remote = await getSeasonRemote(target);
  if (!remote.found) throw new Error(`No saved GitHub season file exists for ${target}.`);
  rememberSeasonRemoteVersion(target, remote);
  const database = normalizeDatabase(remote.data, target, remote.savedAt);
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
function recordMatchesSmxProjectionType(record, selectedType) {
  return normalizedName(record?.eventType || "") === normalizedName(selectedType);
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
      event: record.event || scheduled?.name || "", eventDate: athleteHistoryEventDate(record, scheduledEvents), round: record.round ?? scheduled?.round ?? "", eventType: record.eventType || scheduled?.eventType || "", scoringPhase: athleteHistoryDisplayPhase(record),
      scheduledEventId: record.scheduledEventId || "", place: record.place || 0, basePoints: Number(record.basePoints || 0), bonusPoints: Number(record.bonusPoints || 0), pointMultiplier: Number(record.pointMultiplier || 1), points: Number(record.points || 0), bonuses: Array.isArray(record.bonuses) ? record.bonuses : [],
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
    const validSmxEventTypes = ["Supercross", "Motocross", "SMX"];
    if (room === "SMX" && !validSmxEventTypes.includes(smxEventType)) {
      return send(res, 400, { error: "Choose Supercross, Motocross, or SMX for the SMX projected average." });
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
      const rounds = new Set();
      let totalPoints = 0;

      for (const { year, database } of databases) {
        const summary = summarizeHistoricalRider(database, riderId, riderName, projectionClass, year);
        for (const record of summary.records) {
          const division = String(record.division || record.riderClass || "").trim();
          const recordRoom = draftProjectionRoomForSeries(record.series || record.riderClass || division);
          if (normalizedName(division) !== normalizedName(projectionClass) || recordRoom !== room) continue;
          if (room === "SMX" && !recordMatchesSmxProjectionType(record, smxEventType)) continue;
          totalPoints += Number(record.points || 0);
          rounds.add(scoreRoundKey({ ...record, seasonYear: year }));
        }
      }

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
        average: rounds.size ? totalPoints / rounds.size : 0,
        rounds: rounds.size,
        totalPoints,
        averageClass: projectionClass
      });
    }

    projections.sort((a, b) => Number(b.average) - Number(a.average)
      || Number(b.rounds) - Number(a.rounds)
      || Number(b.totalPoints) - Number(a.totalPoints)
      || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const includedYears = databases.map(({ year }) => year).sort((a, b) => b - a);
    return send(res, 200, {
      ok: true, room, activeYear, projectionYear, timeline,
      smxEventType: room === "SMX" ? smxEventType : null,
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
    const directory = await githubBackup.listDirectory(SEASON_DIRECTORY);
    const directoryYears = (directory.entries || []).filter(entry => entry.type === "file")
      .map(entry => String(entry.name || "").match(/^(\d{4})\.json(?:\.gz)?$/))
      .filter(Boolean).map(match => Number(match[1])).filter(validYear);
    const sourceYears = [...new Set([...indexedYears, ...directoryYears, activeYear])]
      .filter(sourceYear => validYear(sourceYear) && sourceYear !== year)
      .sort((a, b) => b - a);
    let nextYearIndex = 0;
    const worker = async () => {
      while (true) {
        const sourceYear = sourceYears[nextYearIndex++];
        if (!sourceYear) return;
        const database = await loadSeasonDatabase(sourceYear);
        const sourceAthletes = Array.isArray(database.state?.kaiserFantasyAthletes) ? database.state.kaiserFantasyAthletes : [];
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

  if (url.pathname === "/api/state" && req.method === "GET") {
    await ensureGithubReady();
    const year = selectedYear(url);
    requireYearAccess(req, year);
    const database = await loadSeasonDatabase(year);
    const deferScores = url.searchParams.get("excludeScores") === "1";
    const state = deferScores ? { ...database.state } : database.state;
    if (deferScores) delete state.kaiserFantasyScores;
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
    const stamp = Number(body.updatedAt) || Date.now();
    database.state = { ...emptyState(), ...incoming };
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
      ok: true, key, value: database.state[key], exists: Object.prototype.hasOwnProperty.call(database.state, key),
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
    const current = Number(database.keyUpdatedAt[key] || 0);
    if (stamp >= current) {
      database.state[key] = body.value;
      database.keyUpdatedAt[key] = stamp;
      const saved = await saveSeasonDatabase(year, database, `Kaiser Family Fantasy SMX: save ${key} for ${year} to GitHub`);
      return send(res, 200, { ok: true, applied: true, savedAt: database.savedAt, storage: "GitHub", seasonYear: year, commit: saved.commit || null });
    }
    return send(res, 200, { ok: true, applied: false, savedAt: database.savedAt, storage: "GitHub", seasonYear: year });
  }

  return send(res, 404, { error: "API endpoint not found." });
}

async function serve(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  if (url.pathname === "/healthz" && req.method === "GET") {
    return send(res, 200, { ok: true, service: "kaiser-family-fantasy-smx-node-api", build: BUILD_ID, storage: "github-only-season-files", activeYear, timestamp: new Date().toISOString() });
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
    const stat = await fs.promises.stat(file);
    if (!stat.isFile()) return send(res, 404, "Not found", "text/plain; charset=utf-8");
    const contents = await fs.promises.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
    res.end(contents);
  } catch { return send(res, 404, "Not found", "text/plain; charset=utf-8"); }
}

async function main() {
  if (githubBackup.configured()) {
    try {
      await ensureGithubReady();
      console.log(`Loaded active ${activeYear} season from GitHub (${seasonPath(activeYear)}).`);
    } catch (error) {
      console.error("Could not load GitHub season data. Shared saving is unavailable until GitHub is reachable:", error.message);
    }
  } else {
    console.warn("GITHUB_TOKEN is not configured. Shared data requires GitHub; local JSON download remains available in the browser.");
  }
  const server = http.createServer((req, res) => { serve(req, res); });
  server.on("error", error => {
    if (error.code === "EADDRINUSE") console.error(`Port ${PORT} is already in use. Stop the other server, then run npm start again.`);
    else console.error(error);
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    console.log(`Kaiser Family Fantasy SMX is listening on ${HOST}:${PORT}/\nLeague-data persistence: GitHub only (${githubBackup.configured() ? "configured" : "not configured"})\nSeason files: ${SEASON_DIRECTORY}/YYYY.json.gz (gzip-compressed JSON)\nNo Render persistent disk is used for league data.\nPress Ctrl+C to stop the server.`);
  });
}

main().catch(error => { console.error("Server startup failed:", error); process.exit(1); });
