(() => {
  "use strict";
  const KEYS = [
    "kaiserFantasyAthletes", "kaiserFantasyTeams", "kaiserFantasyScores",
    "kaiserFantasyTrades", "kaiserFantasyDraftState", "kaiserFantasyDraftSettings",
    "kaiserFantasySchedule"
  ];
  const TS_PREFIX = "__kf_saved_at__";
  const UNSYNCED_PREFIX = "__kf_unsynced__";
  const SEASON_LOCAL_PREFIX = "__kf_season_local__";
  const MIRROR_OWNER_PREFIX = "__kf_mirror_year__";
  const LEGACY_LOCAL_BACKUP_KEY = "__kf_unassigned_legacy_browser_copy__";
  const CONNECTION_LEASE_KEY = "__kf_github_connection_lease__";
  const CONNECTION_LEASE_TTL_MS = 5 * 60 * 1000;
  const STORAGE_BUILD_ID = "kf-rider-profile-image-20261227f";
  let mode = "browser";
  let pending = Promise.resolve();
  let lastError = null;
  let lastExportUsedBrowserCopy = false;
  // A pending write belongs to one exact season and key. A key-only Set let a
  // delayed 2026 response clear or overwrite the pending state for 2027.
  const dirtyKeys = new Set();
  // Scoring history can exceed the browser's per-origin localStorage quota.
  // Keep this one large collection in memory and persist it directly through
  // the Node/GitHub API instead of serializing it into one or two localStorage
  // entries before the server write begins.
  const LARGE_MEMORY_KEYS = new Set(["kaiserFantasyScores"]);
  const memoryValues = new Map();
  const memoryUpdatedAt = new Map();
  const memoryUnsynced = new Set();
  const loadedKeys = new Set();
  const keyLoadPromises = new Map();
  let scoreSummary = null;
  let statusNode = null;
  let statusRevision = 0;
  let storageLabel = "GitHub season files";
  let activeYear = 2027;
  let seasonYear = 2027;
  let seasonSwitchQueue = Promise.resolve();
  const seasonToken = (year, key) => `${Number(year)}::${key}`;
  const splitSeasonToken = token => {
    const separator = String(token).indexOf("::");
    return { year: Number(String(token).slice(0, separator)), key: String(token).slice(separator + 2) };
  };
  const seasonLocalKey = (year, key, suffix = "value") => `${SEASON_LOCAL_PREFIX}${Number(year)}__${suffix}__${key}`;
  const parseStored = storageKey => {
    try { const value = localStorage.getItem(storageKey); return value === null ? null : JSON.parse(value); }
    catch { return null; }
  };
  const parseScopedLocal = (key, year) => {
    const token = seasonToken(year, key);
    return memoryValues.has(token) ? memoryValues.get(token) : parseStored(seasonLocalKey(year, key));
  };
  const localTimeForYear = (key, year) => {
    const token = seasonToken(year, key);
    return Number(memoryUpdatedAt.get(token) || localStorage.getItem(seasonLocalKey(year, key, "saved_at")) || 0) || 0;
  };
  const isUnsyncedForYear = (key, year) => memoryUnsynced.has(seasonToken(year, key)) || localStorage.getItem(seasonLocalKey(year, key, "unsynced")) === "1";
  const parseLocal = (key, year = seasonYear) => {
    const scoped = parseScopedLocal(key, year);
    if (scoped !== null) return scoped;
    const mirrorYear = Number(localStorage.getItem(MIRROR_OWNER_PREFIX + key) || 0);
    if (mirrorYear === Number(year)) return parseStored(key);
    // Retain access to old browser-only copies while offline, but never treat
    // untagged pre-season-cache data as safe to upload into the active year.
    if (mode !== "server" && Number(year) === Number(seasonYear) && !mirrorYear) return parseStored(key);
    return null;
  };
  const localTime = (key, year = seasonYear) => localTimeForYear(key, year) || (Number(localStorage.getItem(MIRROR_OWNER_PREFIX + key) || 0) === Number(year) || (mode !== "server" && Number(year) === Number(seasonYear) && !localStorage.getItem(MIRROR_OWNER_PREFIX + key)) ? Number(localStorage.getItem(TS_PREFIX + key) || 0) || 0 : 0);
  function preserveUnassignedLegacyCopy() {
    if (localStorage.getItem(LEGACY_LOCAL_BACKUP_KEY)) return;
    const state = {}, timestamps = {}, unsynced = {};
    for (const key of KEYS) {
      const value = parseStored(key);
      if (value !== null) state[key] = value;
      timestamps[key] = Number(localStorage.getItem(TS_PREFIX + key) || 0) || 0;
      if (localStorage.getItem(UNSYNCED_PREFIX + key) === "1") unsynced[key] = true;
    }
    if (Object.keys(state).length) {
      try { localStorage.setItem(LEGACY_LOCAL_BACKUP_KEY, JSON.stringify({ savedAt: Date.now(), note: "Pre-season-isolation browser copy; season could not be determined safely, so it was not auto-imported.", state, timestamps, unsynced })); } catch {}
    }
  }
  function mirrorSeasonLocal(key, value, updatedAt, pendingSync, year) {
    localStorage.setItem(key, JSON.stringify(value));
    localStorage.setItem(TS_PREFIX + key, String(updatedAt || 0));
    localStorage.setItem(MIRROR_OWNER_PREFIX + key, String(Number(year)));
    if (pendingSync) localStorage.setItem(UNSYNCED_PREFIX + key, "1");
    else localStorage.removeItem(UNSYNCED_PREFIX + key);
  }
  function beginStatusCheck() { return ++statusRevision; }
  function isCurrentStatusCheck(ticket) { return ticket === statusRevision; }
  // Top-level navigation uses separate HTML pages. Keep a short-lived, tab-
  // scoped proof of the last successful GitHub verification so moving between
  // Home, Teams, Athletes, Draft, and other pages does not repeat the GitHub
  // round trip on every navigation. Each page still reloads its live season
  // state from the Node API; the normal 30-second heartbeat re-verifies GitHub.
  function readConnectionLease() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(CONNECTION_LEASE_KEY) || "null");
      const verifiedAt = Number(saved?.verifiedAt || 0);
      const age = Date.now() - verifiedAt;
      const cachedYear = Number(saved?.activeYear || 0);
      if (saved?.build !== STORAGE_BUILD_ID || !Number.isFinite(verifiedAt) || age < 0 || age > CONNECTION_LEASE_TTL_MS || !Number.isInteger(cachedYear) || cachedYear < 2000) return null;
      return { build: saved.build, verifiedAt, activeYear: cachedYear };
    } catch { return null; }
  }
  function writeConnectionLease(activeYear, verifiedAt = Date.now()) {
    try {
      sessionStorage.setItem(CONNECTION_LEASE_KEY, JSON.stringify({ build: STORAGE_BUILD_ID, verifiedAt: Number(verifiedAt) || Date.now(), activeYear: Number(activeYear) || Number(seasonYear) || 2027 }));
    } catch { /* Session storage can be unavailable in restricted browsers. */ }
  }
  function clearConnectionLease() {
    try { sessionStorage.removeItem(CONNECTION_LEASE_KEY); } catch {}
  }
  function setStatus(text, state, ticket) {
    if (ticket !== undefined) {
      if (!isCurrentStatusCheck(ticket)) return false;
    } else statusRevision++;
    if (statusNode) {
      statusNode.textContent = text;
      statusNode.className = "storage-banner " + (state || "info");
    }
    // One authoritative status is reflected everywhere. This also prevents
    // the header, Data & Backup panel, and draft status from disagreeing.
    const detailClass = state === "good" ? "good" : "warn";
    const backupStatus = typeof document.getElementById === "function" ? document.getElementById("githubBackupStatus") : null;
    if (backupStatus) {
      backupStatus.textContent = text;
      backupStatus.className = "storage-detail " + detailClass;
    }
    const dataMode = typeof document.getElementById === "function" ? document.getElementById("dataModeDetail") : null;
    if (dataMode) {
      dataMode.textContent = text;
      dataMode.className = "storage-detail " + detailClass;
    }
    return true;
  }
  function ensureBanner() {
    if (statusNode || !document.body) return;
    statusNode = document.createElement("div");
    statusNode.id = "kfStorageBanner";
    statusNode.className = "storage-banner info";
    const header = document.querySelector(".top");
    if (header) header.insertAdjacentElement("afterend", statusNode);
    else document.body.prepend(statusNode);
  }
  function yearUrl(path, year = seasonYear) {
    const url = new URL(path, location.origin);
    url.searchParams.set("year", String(year));
    return url.pathname + url.search;
  }
  async function readJson(response, fallbackMessage) {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `${fallbackMessage} (HTTP ${response.status}).`);
    return body;
  }
  const retryWait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function retryableStatus(status) { return [408, 429, 500, 502, 503, 504].includes(Number(status)); }
  function absoluteApiUrl(url) {
    try { return new URL(url, location.origin).href; } catch { return String(url); }
  }
  function browserApiFailure(error, url) {
    const endpoint = absoluteApiUrl(url);
    const pageOrigin = String(location.origin || "unknown origin");
    const protocol = String(location.protocol || "");
    if (protocol === "file:") {
      return `This page is opened directly from a file. Open the deployed Render service URL or run the Node.js server with npm start; the browser cannot reach its /api/state endpoint. (${error?.message || "network failure"})`;
    }
    return `The browser could not reach this site's Node.js API at ${endpoint} (page origin: ${pageOrigin}). This fails before GitHub is contacted. Open ${pageOrigin}/healthz: it must return JSON with \"ok\":true and build \"kf-rider-profile-image-20261227f\". If /healthz does not load, verify the Render web service is live and that you are using its service URL, not a static/GitHub Pages URL. Browser error: ${error?.message || "Network request failed"}.`;
  }
  async function fetchJson(url, options = {}, fallbackMessage = "GitHub season storage is unavailable", attempts = 4) {
    let lastError = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const response = await fetch(url, { ...options, cache: "no-store", credentials: options.credentials || "same-origin" });
        const contentType = response.headers?.get?.("content-type") || "";
        let body = {};
        let responseText = "";
        try {
          if (/application\/json/i.test(contentType) || typeof response.text !== "function") body = await response.json();
          else {
            responseText = await response.text();
            try { body = responseText ? JSON.parse(responseText) : {}; } catch { body = {}; }
          }
        } catch { body = {}; }
        if (response.ok) {
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new Error(`The Node.js API at ${absoluteApiUrl(url)} returned an invalid JSON response.`);
          }
          return body;
        }
        const serverDetail = body.error || body.message || (responseText ? responseText.slice(0, 240) : "");
        let message = serverDetail || `${fallbackMessage} (HTTP ${response.status}).`;
        if (response.status === 404 && !/application\/json/i.test(contentType)) {
          message = `The Node.js API endpoint ${absoluteApiUrl(url)} returned HTTP 404 or an HTML page. This usually means the site is being served by a static host or an older deployment without the GitHub API routes.`;
        } else if (response.status === 401) {
          message = `The Node.js API returned HTTP 401 for ${absoluteApiUrl(url)}. The commissioner session or API authorization must be checked. ${serverDetail}`;
        }
        const error = new Error(message);
        error.status = response.status;
        if (!retryableStatus(response.status) || attempt === attempts) throw error;
        lastError = error;
      } catch (error) {
        if (error.status && !retryableStatus(error.status)) throw error;
        if (!error.status && (error.name === "TypeError" || /Failed to fetch|NetworkError|fetch failed/i.test(error.message || ""))) {
          lastError = new Error(browserApiFailure(error, url));
        } else lastError = error;
        if (attempt === attempts) break;
      }
      await retryWait(Math.min(3000, 300 * (2 ** (attempt - 1))));
    }
    const detail = lastError?.message || "Network request failed";
    throw new Error(`${fallbackMessage} after ${attempts} attempts: ${detail}`);
  }
  async function apiState(year, { excludeScores = false, includeProfileImages = false } = {}) {
    const url = new URL(year == null ? "/api/state" : yearUrl("/api/state", year), location.origin);
    if (excludeScores) url.searchParams.set("excludeScores", "1");
    if (includeProfileImages) url.searchParams.set("includeProfileImages", "1");
    const body = await fetchJson(url.pathname + url.search, { credentials: "same-origin" }, "GitHub season storage is unavailable");
    if (!body || typeof body.state !== "object" || !body.keyUpdatedAt) throw new Error("Invalid GitHub season response.");
    return body;
  }
  async function apiKey(year, key) {
    const body = await fetchJson(yearUrl("/api/state/" + encodeURIComponent(key), year), { credentials: "same-origin" }, "GitHub season data is unavailable");
    if (!body || body.key !== key) throw new Error("Invalid GitHub data-category response.");
    return body;
  }
  async function verifyGithubStatus(year) {
    const url = year == null ? "/api/github/status" : yearUrl("/api/github/status", year);
    const status = await fetchJson(url, { credentials: "same-origin" }, "Could not verify live GitHub storage");
    if (status.build !== STORAGE_BUILD_ID) {
      throw new Error("The deployed server is running an older storage-status build. Deploy the latest GitHub live-status project ZIP and reopen the site.");
    }
    if (!status.configured) throw new Error(status.error || "GitHub token or repository configuration is missing on the server.");
    if (status.error || status.verified !== true) throw new Error(status.error || "The server could not verify the selected season file in GitHub.");
    return status;
  }
  async function apiPut(key, value, updatedAt, targetYear = seasonYear) {
    const year = Number(targetYear);
    const requestJson = JSON.stringify({ value, updatedAt });
    let requestBody = requestJson;
    const requestHeaders = { "Content-Type": "application/json" };
    // Large scoring saves are gzip-compressed in the browser before they cross
    // the network to Render. The API transparently expands them before parsing.
    // Browsers without CompressionStream retain the compatible plain-JSON path.
    if (requestJson.length >= 128 * 1024 && typeof CompressionStream !== "undefined" && typeof Blob !== "undefined" && typeof Response !== "undefined") {
      try {
        const compressed = await new Response(new Blob([requestJson]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
        if (compressed.byteLength < requestJson.length) {
          requestBody = compressed;
          requestHeaders["Content-Encoding"] = "gzip";
        }
      } catch { /* Keep the valid uncompressed JSON body if browser compression fails. */ }
    }
    const result = await fetchJson(yearUrl("/api/state/" + encodeURIComponent(key), year), {
      method: "PUT", headers: requestHeaders,
      // Do not use fetch keepalive for league saves. Browsers cap the aggregate
      // body size of keepalive requests (typically 64 KiB); historical scoring arrays
      // can exceed that limit and reject with TypeError: Failed to fetch before the
      // Node API receives the request. Normal saves are awaited and retried instead.
      body: requestBody, cache: "no-store", credentials: "same-origin"
    }, "GitHub save failed for " + key, 4);
    const latestLocalTs = localTimeForYear(key, year);
    const hasNewerLocalWrite = latestLocalTs > Number(updatedAt || 0);
    if (result.applied === false) {
      const remote = await apiKey(year, key);
      // A newer browser write may have arrived while this request or the
      // conflict read was in flight. Check again after the awaited read.
      if (localTimeForYear(key, year) <= Number(updatedAt || 0)) {
        if (remote.exists) loadLocal(key, remote.value, Number(remote.updatedAt || 0), false, year);
        else clearLocal(key, year);
      }
    } else if (!hasNewerLocalWrite && latestLocalTs === Number(updatedAt || 0) && JSON.stringify(parseScopedLocal(key, year)) === JSON.stringify(value)) {
      memoryUnsynced.delete(seasonToken(year, key));
      localStorage.removeItem(seasonLocalKey(year, key));
      localStorage.removeItem(seasonLocalKey(year, key, "saved_at"));
      localStorage.removeItem(seasonLocalKey(year, key, "unsynced"));
      // A response for a non-selected year must never clear the selected year's
      // compatibility mirror or unsynced marker.
      if (year === Number(seasonYear)) localStorage.removeItem(UNSYNCED_PREFIX + key);
    }
    return result;
  }
  async function apiPutEntities(patches, updatedAt, targetYear = seasonYear) {
    const year = Number(targetYear);
    return fetchJson(yearUrl("/api/state/entities", year), {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patches, updatedAt }), cache: "no-store", credentials: "same-origin"
    }, "GitHub individual-record save failed", 4);
  }
  async function apiPutScoreGroup(replaceGroupKey, records, updatedAt, targetYear = seasonYear) {
    const year = Number(targetYear);
    return fetchJson(yearUrl("/api/scoring/result-group", year), {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ replaceGroupKey: String(replaceGroupKey || ""), records, updatedAt }), cache: "no-store", credentials: "same-origin"
    }, "GitHub scoring-group save failed", 4);
  }
  async function apiPutScoreRecords(records, updatedAt, targetYear = seasonYear) {
    const year = Number(targetYear);
    return fetchJson(yearUrl("/api/scoring/records", year), {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ records, updatedAt }), cache: "no-store", credentials: "same-origin"
    }, "GitHub historical-record correction failed", 4);
  }

  async function apiPutMany(values, updatedAt, targetYear = seasonYear) {
    const year = Number(targetYear);
    const requestJson = JSON.stringify({ values, updatedAt });
    let requestBody = requestJson;
    const requestHeaders = { "Content-Type": "application/json" };
    if (requestJson.length >= 128 * 1024 && typeof CompressionStream !== "undefined" && typeof Blob !== "undefined" && typeof Response !== "undefined") {
      try {
        const compressed = await new Response(new Blob([requestJson]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
        if (compressed.byteLength < requestJson.length) {
          requestBody = compressed;
          requestHeaders["Content-Encoding"] = "gzip";
        }
      } catch { /* Keep the valid uncompressed JSON body if browser compression fails. */ }
    }
    return fetchJson(yearUrl("/api/state/batch", year), {
      method: "PUT", headers: requestHeaders, body: requestBody, cache: "no-store", credentials: "same-origin"
    }, "GitHub batch save failed", 4);
  }

  function clearLocal(key, targetYear = seasonYear) {
    const year = Number(targetYear);
    const token = seasonToken(year, key);
    loadedKeys.add(token);
    memoryValues.delete(token);
    memoryUpdatedAt.delete(token);
    memoryUnsynced.delete(token);
    localStorage.removeItem(seasonLocalKey(year, key));
    localStorage.removeItem(seasonLocalKey(year, key, "saved_at"));
    localStorage.removeItem(seasonLocalKey(year, key, "unsynced"));
    dirtyKeys.delete(seasonToken(year, key));
    if (year === Number(seasonYear)) {
      localStorage.removeItem(key);
      localStorage.removeItem(TS_PREFIX + key);
      localStorage.removeItem(UNSYNCED_PREFIX + key);
      localStorage.removeItem(MIRROR_OWNER_PREFIX + key);
    }
  }
  function shouldKeepInMemoryOnly(key, value) {
    if (LARGE_MEMORY_KEYS.has(key)) return true;
    // Rider profile images live inside athlete records. Keep any athlete
    // collection that includes one out of the small localStorage mirror so a
    // few photos cannot exhaust the browser quota; GitHub remains canonical.
    const hasImage = item => item && ((typeof item.profileImage === "string" && item.profileImage.trim()) || item.profileImageAvailable === true);
    if (key === "kaiserFantasyAthletes") return Array.isArray(value) && value.some(hasImage);
    if (key === "kaiserFantasyTeams") return Array.isArray(value)
      && value.some(team => Array.isArray(team?.roster) && team.roster.some(hasImage));
    return false;
  }
  function loadLocal(key, value, updatedAt, pendingSync = false, targetYear = seasonYear) {
    const year = Number(targetYear);
    const token = seasonToken(year, key);
    loadedKeys.add(token);
    if (shouldKeepInMemoryOnly(key, value)) {
      memoryValues.set(token, value);
      memoryUpdatedAt.set(token, Number(updatedAt || 0));
      if (pendingSync) memoryUnsynced.add(token);
      else memoryUnsynced.delete(token);
      // Remove oversized caches left by older builds. The authoritative copy
      // is now held in memory for this page and in GitHub for persistence.
      localStorage.removeItem(seasonLocalKey(year, key));
      localStorage.removeItem(seasonLocalKey(year, key, "saved_at"));
      localStorage.removeItem(seasonLocalKey(year, key, "unsynced"));
      if (year === Number(seasonYear)) {
        localStorage.removeItem(key);
        localStorage.removeItem(TS_PREFIX + key);
        localStorage.removeItem(UNSYNCED_PREFIX + key);
        localStorage.removeItem(MIRROR_OWNER_PREFIX + key);
      }
      return;
    }
    if (pendingSync) {
      // Keep a per-season copy only while a save is pending or awaiting recovery.
      // Once GitHub confirms it, the large cached array is removed to conserve the
      // browser's limited localStorage quota.
      localStorage.setItem(seasonLocalKey(year, key), JSON.stringify(value));
      localStorage.setItem(seasonLocalKey(year, key, "saved_at"), String(updatedAt || 0));
      localStorage.setItem(seasonLocalKey(year, key, "unsynced"), "1");
    } else {
      localStorage.removeItem(seasonLocalKey(year, key));
      localStorage.removeItem(seasonLocalKey(year, key, "saved_at"));
      localStorage.removeItem(seasonLocalKey(year, key, "unsynced"));
    }
    if (year === Number(seasonYear)) mirrorSeasonLocal(key, value, updatedAt, pendingSync, year);
  }
  function clearDirtyYear(year) {
    for (const token of [...dirtyKeys]) if (splitSeasonToken(token).year === Number(year)) dirtyKeys.delete(token);
  }
  function applyRemoteState(remote, targetYear = seasonYear) {
    const year = Number(targetYear);
    const deferred = new Set(Array.isArray(remote.deferredKeys) ? remote.deferredKeys : []);
    for (const key of KEYS) {
      if (deferred.has(key)) continue;
      if (Object.prototype.hasOwnProperty.call(remote.state, key)) {
        loadLocal(key, remote.state[key], Number(remote.keyUpdatedAt[key] || remote.savedAt || 0), false, year);
      } else clearLocal(key, year);
    }
    if (remote.scoreSummary) scoreSummary = remote.scoreSummary;
    clearDirtyYear(year);
    if (year === Number(seasonYear)) lastError = null;
  }
  async function recoverPendingSeasonWrites(year, remote) {
    const target = Number(year);
    let savedAny = false;
    const deferred = new Set(Array.isArray(remote.deferredKeys) ? remote.deferredKeys : []);
    for (const key of KEYS) {
      if (deferred.has(key)) {
        if (isUnsyncedForYear(key, target)) await loadKey(key, target);
        continue;
      }
      const localValue = parseScopedLocal(key, target);
      if (localValue === null || !isUnsyncedForYear(key, target)) continue;
      const localTs = localTimeForYear(key, target);
      const remoteTs = Number(remote.keyUpdatedAt[key] || 0);
      const hasRemote = Object.prototype.hasOwnProperty.call(remote.state, key);
      if (!hasRemote || localTs >= remoteTs) {
        await apiPut(key, localValue, localTs || Date.now(), target);
        savedAny = true;
      } else {
        // GitHub already has a newer version for this exact season; discard only
        // that season's stale offline copy and leave every other year untouched.
        localStorage.removeItem(seasonLocalKey(target, key));
        localStorage.removeItem(seasonLocalKey(target, key, "saved_at"));
        localStorage.removeItem(seasonLocalKey(target, key, "unsynced"));
      }
    }
    return savedAny ? await apiState(target, { excludeScores: true }) : remote;
  }
  function storageRead(key) {
    const token = seasonToken(seasonYear, key);
    if (memoryValues.has(token)) return memoryValues.get(token);
    // On the server-backed site, the complete scoring ledger is deliberately
    // deferred until the Commissioner or a team owner opens a score-detail view.
    // Return an empty collection rather than reviving a stale multi-megabyte browser mirror.
    if (key === "kaiserFantasyScores" && mode === "server" && !loadedKeys.has(token)) return [];
    return parseLocal(key, seasonYear);
  }
  async function loadKey(key, targetYear = seasonYear) {
    if (!KEYS.includes(key)) throw new Error("Unknown league data category.");
    const year = Number(targetYear), token = seasonToken(year, key);
    if (loadedKeys.has(token)) return parseScopedLocal(key, year);
    if (keyLoadPromises.has(token)) return keyLoadPromises.get(token);
    const task = (async () => {
      if (mode !== "server") {
        const local = parseLocal(key, year);
        if (local !== null) loadLocal(key, local, localTime(key, year), isUnsyncedForYear(key, year), year);
        else clearLocal(key, year);
        return parseScopedLocal(key, year) ?? (key === "kaiserFantasyScores" ? [] : null);
      }
      const remote = await apiKey(year, key);
      const localValue = parseScopedLocal(key, year);
      const localTs = localTimeForYear(key, year);
      if (localValue !== null && isUnsyncedForYear(key, year) && localTs >= Number(remote.updatedAt || 0)) {
        loadLocal(key, localValue, localTs || Date.now(), true, year);
        await apiPut(key, localValue, localTs || Date.now(), year);
      } else if (remote.exists) {
        loadLocal(key, remote.value, Number(remote.updatedAt || 0), false, year);
      } else clearLocal(key, year);
      return parseScopedLocal(key, year) ?? (key === "kaiserFantasyScores" ? [] : null);
    })();
    keyLoadPromises.set(token, task);
    try { return await task; } finally { keyLoadPromises.delete(token); }
  }

  function storageWriteEntities(patches, optimisticValues = {}) {
    if (!Array.isArray(patches) || !patches.length) return Promise.reject(new Error("No individual record changes were supplied."));
    const patchedKeys = new Set(patches.map(patch => String(patch?.key || "")));
    const entries = Object.entries(optimisticValues || {}).filter(([key]) => KEYS.includes(key) && patchedKeys.has(key));
    if (!entries.length) return Promise.reject(new Error("The optimized record save needs its updated athlete/team collections."));
    const targetYear = Number(seasonYear);
    const updatedAt = Math.max(Date.now(), ...entries.map(([key]) => localTimeForYear(key, targetYear) + 1));
    for (const [key, value] of entries) {
      loadLocal(key, value, updatedAt, true, targetYear);
      dirtyKeys.add(seasonToken(targetYear, key));
    }
    if (mode !== "server") return Promise.resolve("browser");
    setStatus("Saving individual changes to GitHub…", "saving");
    const task = pending.then(async () => {
      const result = await apiPutEntities(patches, updatedAt, targetYear);
      const applied = new Set(Array.isArray(result.appliedKeys) ? result.appliedKeys : []);
      const conflicts = new Set(Array.isArray(result.conflicts) ? result.conflicts : []);
      for (const [key, value] of entries) {
        const token = seasonToken(targetYear, key);
        if (applied.has(key)) {
          if (localTimeForYear(key, targetYear) === updatedAt && JSON.stringify(parseScopedLocal(key, targetYear)) === JSON.stringify(value)) {
            memoryUnsynced.delete(token);
            localStorage.removeItem(seasonLocalKey(targetYear, key));
            localStorage.removeItem(seasonLocalKey(targetYear, key, "saved_at"));
            localStorage.removeItem(seasonLocalKey(targetYear, key, "unsynced"));
            if (targetYear === Number(seasonYear)) localStorage.removeItem(UNSYNCED_PREFIX + key);
            dirtyKeys.delete(token);
          }
        } else if (conflicts.has(key)) {
          const remote = await apiKey(targetYear, key);
          if (localTimeForYear(key, targetYear) <= updatedAt) {
            if (remote.exists) loadLocal(key, remote.value, Number(remote.updatedAt || 0), false, targetYear);
            else clearLocal(key, targetYear);
            dirtyKeys.delete(token);
          }
        }
      }
      if (dirtyKeys.size === 0) {
        lastError = null;
        if (targetYear === Number(seasonYear)) setStatus("Connected", "good");
      }
      return "server";
    }).catch(error => {
      lastError = error;
      if (targetYear === Number(seasonYear)) setStatus("GitHub save unavailable: " + error.message + ". Your edit remains in this page's working copy; retry before refreshing.", "warn");
      throw error;
    });
    pending = task.catch(error => { lastError = error; });
    return task;
  }

  function storageWriteScoreGroup(replaceGroupKey, records, nextScores) {
    if (!LARGE_MEMORY_KEYS.has("kaiserFantasyScores")) return Promise.reject(new Error("Scoring history is not available for optimized saving."));
    const targetYear = Number(seasonYear), key = "kaiserFantasyScores", token = seasonToken(targetYear, key);
    const updatedAt = Math.max(Date.now(), localTimeForYear(key, targetYear) + 1);
    loadedKeys.add(token);
    memoryValues.set(token, nextScores);
    memoryUpdatedAt.set(token, updatedAt);
    memoryUnsynced.add(token);
    localStorage.removeItem(seasonLocalKey(targetYear, key));
    localStorage.removeItem(seasonLocalKey(targetYear, key, "saved_at"));
    localStorage.removeItem(seasonLocalKey(targetYear, key, "unsynced"));
    if (targetYear === Number(seasonYear)) {
      localStorage.removeItem(key);
      localStorage.removeItem(TS_PREFIX + key);
      localStorage.removeItem(UNSYNCED_PREFIX + key);
      localStorage.removeItem(MIRROR_OWNER_PREFIX + key);
    }
    if (mode !== "server") return Promise.resolve("browser");
    dirtyKeys.add(token);
    if (targetYear === Number(seasonYear)) setStatus("Saving scoring-event changes to GitHub…", "saving");
    const task = pending.then(async () => {
      const result = await apiPutScoreGroup(replaceGroupKey, records, updatedAt, targetYear);
      if (result.applied === false) throw new Error("A newer scoring update exists on GitHub. Refresh the scoring history before editing this event again.");
      if (result.scoreSummary) scoreSummary = result.scoreSummary;
      if (localTimeForYear(key, targetYear) === updatedAt && parseScopedLocal(key, targetYear) === nextScores) {
        memoryUnsynced.delete(token);
        dirtyKeys.delete(token);
      }
      if (dirtyKeys.size === 0) {
        lastError = null;
        if (targetYear === Number(seasonYear)) setStatus("Connected", "good");
      }
      return "server";
    }).catch(error => {
      lastError = error;
      if (targetYear === Number(seasonYear)) setStatus("GitHub save unavailable: " + error.message + ". Your scoring changes remain in this page's working copy; retry without refreshing.", "warn");
      throw error;
    });
    pending = task.catch(error => { lastError = error; });
    return task;
  }

  function storageDeleteScoreGroup(groupKey, nextScores) {
    const normalizedGroupKey = String(groupKey || "");
    if (!normalizedGroupKey || !Array.isArray(nextScores)) return Promise.reject(new Error("Select a scored event group before deleting its results."));
    if (!LARGE_MEMORY_KEYS.has("kaiserFantasyScores")) return Promise.reject(new Error("Scoring history is not available for optimized deletion."));
    const targetYear = Number(seasonYear), key = "kaiserFantasyScores", token = seasonToken(targetYear, key);
    const updatedAt = Math.max(Date.now(), localTimeForYear(key, targetYear) + 1);
    if (mode !== "server") {
      loadedKeys.add(token);
      memoryValues.set(token, nextScores);
      memoryUpdatedAt.set(token, updatedAt);
      memoryUnsynced.delete(token);
      return Promise.resolve("browser");
    }
    dirtyKeys.add(token);
    if (targetYear === Number(seasonYear)) setStatus("Deleting the selected scoring event from GitHub…", "saving");
    // Unlike a normal edit, a deletion is committed remotely before the browser
    // removes the group from its working copy. A failed request therefore leaves
    // the event visible and retryable rather than hiding an uncommitted deletion.
    const task = pending.then(async () => {
      const result = await apiPutScoreGroup(normalizedGroupKey, [], updatedAt, targetYear);
      if (result.applied === false) throw new Error("A newer scoring update exists on GitHub. Refresh the scoring history before deleting this event again.");
      loadedKeys.add(token);
      memoryValues.set(token, nextScores);
      memoryUpdatedAt.set(token, updatedAt);
      memoryUnsynced.delete(token);
      localStorage.removeItem(seasonLocalKey(targetYear, key));
      localStorage.removeItem(seasonLocalKey(targetYear, key, "saved_at"));
      localStorage.removeItem(seasonLocalKey(targetYear, key, "unsynced"));
      if (targetYear === Number(seasonYear)) {
        localStorage.removeItem(key);
        localStorage.removeItem(TS_PREFIX + key);
        localStorage.removeItem(UNSYNCED_PREFIX + key);
        localStorage.removeItem(MIRROR_OWNER_PREFIX + key);
      }
      dirtyKeys.delete(token);
      if (dirtyKeys.size === 0) {
        lastError = null;
        if (targetYear === Number(seasonYear)) setStatus("Connected", "good");
      }
      return "server";
    }).catch(error => {
      dirtyKeys.delete(token);
      lastError = error;
      if (targetYear === Number(seasonYear)) setStatus("Scoring deletion was not saved: " + error.message + ". The original results remain visible; retry the delete after reconnecting.", "warn");
      throw error;
    });
    pending = task.catch(error => { lastError = error; });
    return task;
  }

  function storageWriteScoreRecords(records, nextScores) {
    if (!Array.isArray(records) || !records.length) return Promise.reject(new Error("No changed historical scoring records were supplied."));
    const targetYear = Number(seasonYear), key = "kaiserFantasyScores", token = seasonToken(targetYear, key);
    const updatedAt = Math.max(Date.now(), localTimeForYear(key, targetYear) + 1);
    loadedKeys.add(token);
    memoryValues.set(token, nextScores);
    memoryUpdatedAt.set(token, updatedAt);
    memoryUnsynced.add(token);
    localStorage.removeItem(seasonLocalKey(targetYear, key));
    localStorage.removeItem(seasonLocalKey(targetYear, key, "saved_at"));
    localStorage.removeItem(seasonLocalKey(targetYear, key, "unsynced"));
    if (targetYear === Number(seasonYear)) {
      localStorage.removeItem(key);
      localStorage.removeItem(TS_PREFIX + key);
      localStorage.removeItem(UNSYNCED_PREFIX + key);
      localStorage.removeItem(MIRROR_OWNER_PREFIX + key);
    }
    if (mode !== "server") return Promise.resolve("browser");
    dirtyKeys.add(token);
    if (targetYear === Number(seasonYear)) setStatus("Saving selected historical result corrections to GitHub…", "saving");
    const task = pending.then(async () => {
      const result = await apiPutScoreRecords(records, updatedAt, targetYear);
      if (result.applied === false) throw new Error("Newer scoring results exist on GitHub. Refresh the archive before applying these corrections again.");
      if (localTimeForYear(key, targetYear) === updatedAt && parseScopedLocal(key, targetYear) === nextScores) {
        memoryUnsynced.delete(token);
        dirtyKeys.delete(token);
      }
      if (dirtyKeys.size === 0) {
        lastError = null;
        if (targetYear === Number(seasonYear)) setStatus("Connected", "good");
      }
      return "server";
    }).catch(error => {
      lastError = error;
      if (targetYear === Number(seasonYear)) setStatus("GitHub save unavailable: " + error.message + ". Your historical edits remain in this page's working copy; retry before refreshing.", "warn");
      throw error;
    });
    pending = task.catch(error => { lastError = error; });
    return task;
  }

  function storageWriteLarge(key, value) {
    if (!LARGE_MEMORY_KEYS.has(key)) return Promise.reject(new Error("This large-payload save is only available for scoring history."));
    const targetYear = Number(seasonYear);
    const prev = localTime(key, targetYear);
    const updatedAt = Math.max(Date.now(), prev + 1);
    const token = seasonToken(targetYear, key);
    loadedKeys.add(token);
    memoryValues.set(token, value);
    memoryUpdatedAt.set(token, updatedAt);
    memoryUnsynced.add(token);
    // Clear obsolete large browser copies without trying to write a new one.
    localStorage.removeItem(seasonLocalKey(targetYear, key));
    localStorage.removeItem(seasonLocalKey(targetYear, key, "saved_at"));
    localStorage.removeItem(seasonLocalKey(targetYear, key, "unsynced"));
    if (targetYear === Number(seasonYear)) {
      localStorage.removeItem(key);
      localStorage.removeItem(TS_PREFIX + key);
      localStorage.removeItem(UNSYNCED_PREFIX + key);
      localStorage.removeItem(MIRROR_OWNER_PREFIX + key);
    }
    if (mode !== "server") return Promise.resolve("browser");
    dirtyKeys.add(token);
    if (targetYear === Number(seasonYear)) setStatus("Saving changes to GitHub…", "saving");
    const task = pending.then(() => apiPut(key, value, updatedAt, targetYear)).then(() => {
      const currentValue = parseScopedLocal(key, targetYear);
      if (!isUnsyncedForYear(key, targetYear) || (localTimeForYear(key, targetYear) === updatedAt && JSON.stringify(currentValue) === JSON.stringify(value))) dirtyKeys.delete(token);
      if (dirtyKeys.size === 0) {
        lastError = null;
        if (targetYear === Number(seasonYear)) setStatus("Connected", "good");
      }
      return "server";
    }).catch(error => {
      lastError = error;
      if (targetYear === Number(seasonYear)) setStatus("GitHub save unavailable: " + error.message + ". The scoring edit is retained in this page's working copy; retry the save without refreshing.", "warn");
      throw error;
    });
    pending = task.catch(error => { lastError = error; });
    return task;
  }
  function storageWrite(key, value) {
    const targetYear = Number(seasonYear);
    const prev = localTime(key, targetYear);
    const updatedAt = Math.max(Date.now(), prev + 1);
    loadLocal(key, value, updatedAt, true, targetYear);
    if (mode !== "server") return;
    const token = seasonToken(targetYear, key);
    dirtyKeys.add(token);
    if (targetYear === Number(seasonYear)) setStatus("Saving changes to GitHub…", "saving");
    pending = pending.then(() => apiPut(key, value, updatedAt, targetYear)).then(() => {
      // Clear only the exact write that completed. A newer value for the same
      // season/key may already be queued and must remain eligible for retry.
      const currentValue = parseScopedLocal(key, targetYear);
      if (!isUnsyncedForYear(key, targetYear) || (localTimeForYear(key, targetYear) === updatedAt && JSON.stringify(currentValue) === JSON.stringify(value))) dirtyKeys.delete(token);
      if (dirtyKeys.size === 0) {
        lastError = null;
        if (targetYear === Number(seasonYear)) setStatus("Connected", "good");
      } else if (lastError && targetYear === Number(seasonYear)) {
        setStatus("GitHub save unavailable: " + lastError.message, "warn");
      }
    }).catch(err => {
      lastError = err;
      if (targetYear === Number(seasonYear)) setStatus("GitHub save unavailable: " + err.message + ". The browser copy is retained; retry from Data & Backup.", "warn");
      throw err;
    });
    pending = pending.catch(err => { lastError = err; });
  }
  function storageWriteMany(values) {
    const entries = Object.entries(values || {}).filter(([key]) => KEYS.includes(key));
    if (!entries.length) return Promise.resolve(mode === "server" ? "server" : "browser");
    const targetYear = Number(seasonYear);
    const updatedAt = Math.max(Date.now(), ...entries.map(([key]) => localTimeForYear(key, targetYear) + 1));
    for (const [key, value] of entries) {
      loadLocal(key, value, updatedAt, true, targetYear);
      dirtyKeys.add(seasonToken(targetYear, key));
    }
    if (mode !== "server") return Promise.resolve("browser");
    setStatus("Saving changes to GitHub…", "saving");
    const task = pending.then(async () => {
      const payload = Object.fromEntries(entries);
      const result = await apiPutMany(payload, updatedAt, targetYear);
      const applied = new Set(Array.isArray(result.appliedKeys) ? result.appliedKeys : []);
      const conflicts = new Set(Array.isArray(result.conflicts) ? result.conflicts : []);
      for (const [key, value] of entries) {
        const token = seasonToken(targetYear, key);
        if (applied.has(key)) {
          const latestLocalTs = localTimeForYear(key, targetYear);
          const hasNewerLocalWrite = latestLocalTs > updatedAt;
          if (!hasNewerLocalWrite && latestLocalTs === updatedAt && JSON.stringify(parseScopedLocal(key, targetYear)) === JSON.stringify(value)) {
            memoryUnsynced.delete(token);
            localStorage.removeItem(seasonLocalKey(targetYear, key));
            localStorage.removeItem(seasonLocalKey(targetYear, key, "saved_at"));
            localStorage.removeItem(seasonLocalKey(targetYear, key, "unsynced"));
            if (targetYear === Number(seasonYear)) localStorage.removeItem(UNSYNCED_PREFIX + key);
            dirtyKeys.delete(token);
          }
        } else if (conflicts.has(key)) {
          const remote = await apiKey(targetYear, key);
          if (localTimeForYear(key, targetYear) <= updatedAt) {
            if (remote.exists) loadLocal(key, remote.value, Number(remote.updatedAt || 0), false, targetYear);
            else clearLocal(key, targetYear);
            dirtyKeys.delete(token);
          }
        }
      }
      if (dirtyKeys.size === 0) {
        lastError = null;
        if (targetYear === Number(seasonYear)) setStatus("Connected", "good");
      }
      return "server";
    }).catch(error => {
      lastError = error;
      if (targetYear === Number(seasonYear)) setStatus("GitHub save unavailable: " + error.message + ". The changes are retained in this page’s working copy; retry the save without refreshing.", "warn");
      throw error;
    });
    pending = task.catch(error => { lastError = error; });
    return task;
  }

  async function flush() {
    await pending;
    if (mode === "server" && dirtyKeys.size) {
      // Drain until stable: writes can be queued while a previous request is
      // awaiting GitHub. A single snapshot could miss a newer write to the same key.
      while (dirtyKeys.size) {
        const tokens = [...dirtyKeys];
        for (const token of tokens) {
          if (!dirtyKeys.has(token)) continue;
          const { year, key } = splitSeasonToken(token);
          const value = parseScopedLocal(key, year);
          if (value === null || !isUnsyncedForYear(key, year)) { dirtyKeys.delete(token); continue; }
          const updatedAt = localTimeForYear(key, year) || Date.now();
          try {
            await apiPut(key, value, updatedAt, year);
            const latestValue = parseScopedLocal(key, year);
            if (!isUnsyncedForYear(key, year) || (localTimeForYear(key, year) === updatedAt && JSON.stringify(latestValue) === JSON.stringify(value))) dirtyKeys.delete(token);
            lastError = null;
          } catch (error) { lastError = error; throw error; }
        }
      }
      if (dirtyKeys.size === 0) {
        lastError = null;
        setStatus("Connected", "good");
      }
    }
    if (lastError && dirtyKeys.size) throw lastError;
  }
  async function loadServerState() {
    const statusTicket = beginStatusCheck();
    if (mode !== "server") throw new Error("GitHub storage is not connected in this browser.");
    const liveStatus = await verifyGithubStatus(seasonYear);
    const scoresLoaded = loadedKeys.has(seasonToken(seasonYear, "kaiserFantasyScores"));
    const remote = await apiState(seasonYear, { excludeScores: !scoresLoaded });
    applyRemoteState(remote, seasonYear);
    if (scoresLoaded && Object.prototype.hasOwnProperty.call(remote.state, "kaiserFantasyScores")) {
      // Full score history was already requested on this page; a deliberate
      // reload should replace it with the latest authoritative copy.
      loadLocal("kaiserFantasyScores", remote.state.kaiserFantasyScores, Number(remote.keyUpdatedAt.kaiserFantasyScores || remote.savedAt || 0), false, seasonYear);
    }
    if (liveStatus.autoSaveLastError) {
      lastError = new Error(liveStatus.autoSaveLastError);
      setStatus("GitHub save unavailable: " + liveStatus.autoSaveLastError, "warn", statusTicket);
    } else setStatus("Connected", "good", statusTicket);
    return true;
  }
  async function refreshFromServer() {
    if (mode !== "server") return false;
    await flush();
    const remote = await apiState(seasonYear, { excludeScores: true });
    let changed = false;
    const oldSummaryUpdatedAt = Number(scoreSummary?.updatedAt || 0);
    if (remote.scoreSummary) {
      scoreSummary = remote.scoreSummary;
      if (Number(scoreSummary.updatedAt || 0) !== oldSummaryUpdatedAt) changed = true;
      // Commissioner and team-detail views that already loaded full history
      // still need live updates, but should not re-download 9+ MB on every
      // background poll. Only refresh the full ledger when its compact summary
      // reports a newer version (or a defensive score-count mismatch).
      const scoreToken = seasonToken(seasonYear, "kaiserFantasyScores");
      if (loadedKeys.has(scoreToken)) {
        const currentScores = parseScopedLocal("kaiserFantasyScores", seasonYear);
        const currentCount = Array.isArray(currentScores) ? currentScores.length : 0;
        const localScoreStamp = localTimeForYear("kaiserFantasyScores", seasonYear);
        const remoteScoreStamp = Number(remote.scoreSummary.updatedAt || 0);
        const remoteScoreCount = Number(remote.scoreSummary.scoreCount || 0);
        if (remoteScoreStamp > localScoreStamp || remoteScoreCount !== currentCount) {
          const latestScores = await apiKey(seasonYear, "kaiserFantasyScores");
          if (latestScores.exists) loadLocal("kaiserFantasyScores", latestScores.value, Number(latestScores.updatedAt || 0), false, seasonYear);
          else clearLocal("kaiserFantasyScores", seasonYear);
          changed = true;
        }
      }
    }
    const deferred = new Set(Array.isArray(remote.deferredKeys) ? remote.deferredKeys : []);
    for (const key of KEYS) {
      if (deferred.has(key)) continue;
      const hasRemoteStamp = Object.prototype.hasOwnProperty.call(remote.keyUpdatedAt, key);
      const remoteTs = Number(remote.keyUpdatedAt[key] || 0);
      const localTs = localTime(key, seasonYear);
      const localValue = parseLocal(key, seasonYear);
      if (Object.prototype.hasOwnProperty.call(remote.state, key)) {
        if (remoteTs > localTs || (remoteTs === localTs && JSON.stringify(localValue) !== JSON.stringify(remote.state[key]))) {
          loadLocal(key, remote.state[key], remoteTs, false, seasonYear);
          changed = true;
        }
      } else if (hasRemoteStamp && remoteTs >= localTs && localValue !== null) {
        clearLocal(key, seasonYear); changed = true;
      }
    }
    return changed;
  }
  async function exportState() {
    lastExportUsedBrowserCopy = false;
    const browserState = {};
    for (const key of KEYS) { const value = parseLocal(key, seasonYear); if (value !== null) browserState[key] = value; }
    if (mode === "server") {
      try { await flush(); return (await apiState(seasonYear, { includeProfileImages: true })).state; }
      catch (error) { lastExportUsedBrowserCopy = true; if (Object.keys(browserState).length) return browserState; throw error; }
    }
    return browserState;
  }
  async function replaceState(state) {
    await pending.catch(() => {});
    const filtered = {};
    for (const key of KEYS) if (Object.prototype.hasOwnProperty.call(state, key)) filtered[key] = state[key];
    const timestamp = Date.now();
    if (mode === "server") {
      const res = await fetch(yearUrl("/api/state", seasonYear), {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: filtered, updatedAt: timestamp }), cache: "no-store", credentials: "same-origin"
      });
      await readJson(res, "The GitHub season save could not be replaced");
    }
    for (const key of KEYS) {
      if (Object.prototype.hasOwnProperty.call(filtered, key)) loadLocal(key, filtered[key], timestamp, mode !== "server", seasonYear);
      else {
        clearLocal(key, seasonYear);
        if (mode !== "server") localStorage.setItem(seasonLocalKey(seasonYear, key, "unsynced"), "1");
      }
    }
    clearDirtyYear(seasonYear); lastError = null;
    setStatus(mode === "server" ? "Connected" : "Browser-only storage", mode === "server" ? "good" : "warn");
  }
  async function clearAll() {
    await pending.catch(() => {});
    if (mode === "server") {
      const res = await fetch(yearUrl("/api/state", seasonYear), { method: "DELETE", cache: "no-store", credentials: "same-origin" });
      await readJson(res, "Could not clear the GitHub season save");
    }
    for (const key of KEYS) clearLocal(key, seasonYear);
    clearDirtyYear(seasonYear); lastError = null;
  }
  async function commissionerLogin(password) {
    const res = await fetch("/api/commissioner/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: String(password || "") }), credentials: "same-origin", cache: "no-store"
    });
    await readJson(res, "Commissioner sign-in failed");
    return true;
  }
  async function commissionerSession() {
    const res = await fetch("/api/commissioner/session", { credentials: "same-origin", cache: "no-store" });
    const result = await readJson(res, "Could not check commissioner session");
    return !!result.authenticated;
  }
  async function commissionerLogout() {
    await fetch("/api/commissioner/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
  }
  async function getSeasonMeta() {
    const result = await readJson(await fetch("/api/seasons/meta", { credentials: "same-origin", cache: "no-store" }), "Could not load season list");
    activeYear = Number(result.activeYear || activeYear);
    return result;
  }
  function setSeasonYear(year) {
    const target = Number(year);
    if (!Number.isInteger(target) || target < 2010 || target > 2099) return Promise.reject(new Error("Choose a season between 2010 and 2099."));
    if (mode !== "server") return Promise.reject(new Error("Season switching requires a connection to GitHub. Your browser copy remains available for download."));
    const runSwitch = async () => {
      const statusTicket = beginStatusCheck();
      // Finish all known writes before and after the remote read. Writes are
      // year-tagged, so a late save can only update its own season cache.
      await flush();
      const liveStatus = await verifyGithubStatus(target);
      let remote = await apiState(target, { excludeScores: true });
      remote = await recoverPendingSeasonWrites(target, remote);
      await flush();
      // Change the active browser mirror before applying the response. Any late
      // response for the previous year now updates only that year's scoped cache.
      seasonYear = target;
      activeYear = Number(remote.activeYear || activeYear);
      storageLabel = remote.storageLabel || "GitHub season files";
      applyRemoteState(remote, target);
      if (document.body?.dataset?.page === "commissioner") {
        // Invalidate the selected season's in-memory ledger so the next visit
        // to Scoring or Historical Results loads its latest copy on demand.
        // Do not transfer a multi-megabyte score file during a season switch
        // while the Commissioner is working in another section.
        const scoreToken = seasonToken(target, "kaiserFantasyScores");
        loadedKeys.delete(scoreToken);
        memoryValues.delete(scoreToken);
        memoryUpdatedAt.delete(scoreToken);
        memoryUnsynced.delete(scoreToken);
      }
      if (liveStatus.autoSaveLastError) {
        lastError = new Error(liveStatus.autoSaveLastError);
        setStatus("GitHub save unavailable: " + liveStatus.autoSaveLastError, "warn", statusTicket);
      } else setStatus("Connected", "good", statusTicket);
      return remote;
    };
    const task = seasonSwitchQueue.then(runSwitch, runSwitch);
    seasonSwitchQueue = task.catch(() => {});
    return task;
  }
  async function archiveSeason(year) {
    await flush();
    const res = await fetch("/api/seasons/archive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ year: Number(year) }), credentials: "same-origin", cache: "no-store" });
    const result = await readJson(res, "Season archive failed");
    activeYear = Number(result.currentYear);
    seasonYear = activeYear;
    const remote = await apiState(seasonYear, { excludeScores: true });
    applyRemoteState(remote, seasonYear);
    return result;
  }
  async function getSeasonAthletes(year) {
    const target = Number(year);
    if (!Number.isInteger(target)) throw new Error("Choose a valid source season.");
    const url = yearUrl("/api/seasons/athletes", target);
    const body = await fetchJson(url, { credentials: "same-origin" }, "Could not load source-season athletes");
    if (!Array.isArray(body.athletes)) throw new Error("The source season returned an invalid athlete list.");
    return body;
  }
  async function copySingleAthlete(sourceYear, destinationYear, athlete) {
    await flush();
    if (!athlete || !Number.isInteger(Number(athlete.index))) throw new Error("Choose one athlete to copy.");
    const response = await fetch("/api/seasons/copy-athlete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceYear: Number(sourceYear),
        destinationYear: Number(destinationYear),
        sourceAthleteIndex: Number(athlete.index),
        expectedId: athlete.id || "",
        expectedName: athlete.name || "",
        expectedPrimarySeries: athlete.primarySeries || ""
      }),
      credentials: "same-origin",
      cache: "no-store"
    });
    return readJson(response, "Single-athlete season copy failed");
  }
  async function copySeason(sourceYear, destinationYear, parts, filters = {}) {
    await flush();
    const res = await fetch("/api/seasons/copy", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceYear: Number(sourceYear), destinationYear: Number(destinationYear), parts,
        riderSeries: filters.riderSeries || "all", scheduleSeries: filters.scheduleSeries || "all"
      }),
      credentials: "same-origin", cache: "no-store"
    });
    return readJson(res, "Season copy failed");
  }
  window.KFStorage = {
    get mode() { return mode; },
    get lastError() { return lastError; },
    get lastExportUsedBrowserCopy() { return lastExportUsedBrowserCopy; },
    get location() { return storageLabel; },
    get activeYear() { return activeYear; },
    get seasonYear() { return seasonYear; },
    beginStatusCheck,
    get pendingWrites() { return dirtyKeys.size; },
    isKeyLoaded: key => loadedKeys.has(seasonToken(seasonYear, key)) || (mode !== "server" && parseLocal(key, seasonYear) !== null),
    getScoreSummary: () => scoreSummary,
    reportStatus: (text, state, ticket) => {
      if (!isCurrentStatusCheck(ticket)) return false;
      if (text === "Connected") {
        // A successful GitHub probe alone is insufficient: /api/state must
        // also have completed in this browser, and no local writes may remain.
        if (mode !== "server" || dirtyKeys.size > 0) return false;
        lastError = null;
      } else if (/^Unavailable:|save unavailable|could not reach/i.test(text)) {
        lastError = new Error(text);
      }
      return setStatus(text, state, ticket);
    },
    write: storageWrite,
    writeMany: storageWriteMany,
    writeEntities: storageWriteEntities,
    writeScoreGroup: storageWriteScoreGroup,
    deleteScoreGroup: storageDeleteScoreGroup,
    writeScoreRecords: storageWriteScoreRecords,
    read: storageRead,
    writeLarge: storageWriteLarge,
    flush, refreshFromServer, loadServerState, loadKey, exportState, replaceState, clearAll,
    commissionerLogin, commissionerSession, commissionerLogout, getSeasonMeta, setSeasonYear, archiveSeason, copySeason, getSeasonAthletes, copySingleAthlete, reconnect,
    keys: KEYS.slice()
  };

  let reconnecting = false;
  let reconnectTimer = null;
  async function connectToServer(statusTicket = beginStatusCheck(), reuseRecentVerification = false) {
    // The live GitHub verification and compact season-state response are
    // independent requests. On a fresh tab session, run them together. On
    // same-tab navigation, reuse a recent successful GitHub verification and
    // only reload the live season state from this site's Node API.
    const lease = reuseRecentVerification ? readConnectionLease() : null;
    const requestedYear = Number(lease?.activeYear || activeYear || 2027);
    const cachedStatus = lease ? { cachedVerification: true, activeYear: lease.activeYear, autoSaveLastError: "" } : null;
    const [statusResult, stateResult] = await Promise.allSettled([
      lease ? Promise.resolve(cachedStatus) : verifyGithubStatus(),
      apiState(requestedYear, { excludeScores: true })
    ]);
    // Prefer the direct GitHub verification error when both startup requests
    // fail, while still waiting for both concurrent operations to settle.
    if (statusResult.status !== "fulfilled") throw statusResult.reason;
    if (stateResult.status !== "fulfilled") throw stateResult.reason;
    const liveStatus = statusResult.value;
    let remote = stateResult.value;
    // The state API reports the active season too, so it can immediately
    // reflect a commissioner year rollover even while reusing the short lease.
    activeYear = Number((liveStatus.cachedVerification ? remote.activeYear : liveStatus.activeYear || liveStatus.statusYear) || remote.activeYear || remote.seasonYear || 2027);
    // The active season can advance independently of this cached page's
    // default year. Only pay for a corrective read when the two disagree.
    if (Number(remote.seasonYear || requestedYear) !== activeYear) {
      remote = await apiState(activeYear, { excludeScores: true });
    }
    preserveUnassignedLegacyCopy();
    mode = "server";
    activeYear = Number(remote.activeYear || remote.seasonYear || activeYear);
    seasonYear = activeYear;
    storageLabel = remote.storageLabel || "GitHub season files";
    if (remote.scoreSummary) scoreSummary = remote.scoreSummary;
    const work = [];
    let recoveredWriteCount = 0;
    const deferred = new Set(Array.isArray(remote.deferredKeys) ? remote.deferredKeys : []);
    for (const key of KEYS) {
      if (deferred.has(key)) {
        if (isUnsyncedForYear(key, seasonYear)) work.push(loadKey(key, seasonYear));
        continue;
      }
      // Only recover a browser write carrying an explicit year tag for this
      // exact active season. Old flat keys have no reliable year ownership.
      const localValue = parseScopedLocal(key, seasonYear), localTs = localTimeForYear(key, seasonYear);
      const hasRemote = Object.prototype.hasOwnProperty.call(remote.state, key);
      const remoteTs = Number(remote.keyUpdatedAt[key] || 0);
      const unsynced = isUnsyncedForYear(key, seasonYear);
      if (localValue !== null && unsynced && (!hasRemote || localTs >= remoteTs)) {
        const updatedAt = localTs || Date.now();
        loadLocal(key, localValue, updatedAt, true, seasonYear);
        work.push(apiPut(key, localValue, updatedAt, seasonYear));
        recoveredWriteCount++;
      } else if (hasRemote) loadLocal(key, remote.state[key], remoteTs, false, seasonYear);
      else clearLocal(key, seasonYear);
    }
    await Promise.all(work);
    // Recheck only after recovered offline writes committed. Those commits
    // postdate the initial live status response and may have changed its save
    // error state. With no writes, that response is still the live GitHub state,
    // so skip a redundant full-season status download during startup.
    const finalStatus = recoveredWriteCount > 0 ? await verifyGithubStatus(seasonYear) : liveStatus;
    clearDirtyYear(seasonYear);
    if (finalStatus.autoSaveLastError) {
      lastError = new Error(finalStatus.autoSaveLastError);
      clearConnectionLease();
      setStatus("GitHub save unavailable: " + finalStatus.autoSaveLastError, "warn", statusTicket);
      return false;
    }
    lastError = null;
    // A cached verification keeps its original timestamp; page navigation
    // must not extend the lease indefinitely without a fresh GitHub probe.
    writeConnectionLease(seasonYear, liveStatus.cachedVerification && recoveredWriteCount === 0 ? lease.verifiedAt : Date.now());
    setStatus("Connected", "good", statusTicket);
    return true;
  }
  async function reconnect(options = {}) {
    if (reconnecting) return false;
    const statusTicket = beginStatusCheck();
    reconnecting = true;
    try {
      return await connectToServer(statusTicket, options.reuseRecentVerification === true);
    } catch (err) {
      if (!isCurrentStatusCheck(statusTicket)) return mode === "server";
      mode = "browser";
      lastError = err;
      clearConnectionLease();
      setStatus("Unavailable: " + err.message + ". The browser copy remains available for download; reconnecting automatically.", "warn", statusTicket);
      return false;
    } finally {
      reconnecting = false;
    }
  }
  async function verifyLiveConnection() {
    if (mode !== "server" || reconnecting) return mode === "server";
    const statusTicket = beginStatusCheck();
    try {
      await flush();
      const liveStatus = await verifyGithubStatus(seasonYear);
      if (!isCurrentStatusCheck(statusTicket)) return mode === "server";
      if (liveStatus.autoSaveLastError) {
        lastError = new Error(liveStatus.autoSaveLastError);
        clearConnectionLease();
        setStatus("Unavailable: " + liveStatus.autoSaveLastError, "warn", statusTicket);
        return false;
      }
      if (dirtyKeys.size) {
        setStatus("Saving changes to GitHub…", "saving", statusTicket);
        return false;
      }
      lastError = null;
      writeConnectionLease(seasonYear, Date.now());
      setStatus("Connected", "good", statusTicket);
      return true;
    } catch (err) {
      if (!isCurrentStatusCheck(statusTicket)) return mode === "server";
      mode = "browser";
      lastError = err;
      clearConnectionLease();
      setStatus("Unavailable: " + err.message + ". The browser copy remains available for download; reconnecting automatically.", "warn", statusTicket);
      return false;
    }
  }
  function ensureReconnectLoop() {
    if (reconnectTimer || typeof setInterval !== "function") return;
    reconnectTimer = setInterval(() => {
      if (mode === "server") verifyLiveConnection();
      else reconnect();
    }, 30000);
  }
  function loadRuntimeConfig() {
    return new Promise(resolve => {
      const script = document.createElement("script");
      script.src = "/runtime-config.js?v=kf-rider-profile-speed-20270101b";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  }
  async function start() {
    ensureBanner();
    // Avoid showing a fresh connection banner when this is simply another
    // page in the same browser tab and GitHub was verified moments ago.
    if (readConnectionLease()) setStatus("Connected", "good");
    else setStatus("Connecting to the GitHub league database…", "info");
    // Fetch the Render-provided public links before loading app.js. Every
    // athlete entry point (including Draft -> View Rider Stats) uses the same
    // archive URL helper, so all links follow this one server setting.
    await Promise.all([loadRuntimeConfig(), reconnect({ reuseRecentVerification: true })]);
    ensureReconnectLoop();
    if (typeof window.addEventListener === "function") {
      window.addEventListener("online", () => { if (mode !== "server") reconnect(); else verifyLiveConnection(); });
      // A browser-tab focus change is not a connection failure. The periodic
      // heartbeat verifies live GitHub status; only retry immediately on focus
      // when this page is currently disconnected.
      window.addEventListener("focus", () => { if (mode !== "server") reconnect(); });
    }
    // The multi-megabyte scoring ledger is intentionally not loaded when the
    // Commissioner dashboard opens. The Scoring and Historical Results tabs
    // request it on demand; athlete, schedule, draft and data tools stay light.
    const script = document.createElement("script");
    script.src = "app.js?v=kf-rider-profile-speed-20270101b";
    script.onerror = () => setStatus("Could not load app.js. Make sure this page is opened from the project folder.", "error");
    document.body.appendChild(script);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
