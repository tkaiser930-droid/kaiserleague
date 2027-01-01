"use strict";

const path = require("path");
const crypto = require("crypto");
const zlib = require("node:zlib");

const API_ROOT = (process.env.GITHUB_API_BASE_URL || "https://api.github.com").replace(/\/$/, "");
const DEFAULT_REPOSITORY = "tkaiser930-droid/LeagueSave";

function loadDotEnv(root) {
  const file = path.join(root, ".env");
  try {
    const fs = require("fs");
    const contents = fs.readFileSync(file, "utf8");
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!match || Object.prototype.hasOwnProperty.call(process.env, match[1])) continue;
      let value = match[2];
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      else value = value.replace(/\s+#.*$/, "");
      process.env[match[1]] = value.replace(/\\n/g, "\n");
    }
  } catch (err) {
    if (err.code !== "ENOENT") console.warn("Could not read .env file:", err.message);
  }
}

function createGithubBackup(root) {
  loadDotEnv(root);

  const safeRelativePath = value => {
    const clean = String(value || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!clean || clean.includes("\0") || clean.split("/").some(part => !part || part === "." || part === "..")) return null;
    return clean;
  };
  const config = () => {
    const dataPath = safeRelativePath(process.env.GITHUB_DATA_PATH || "league-data/league-data.json");
    if (!dataPath) throw new Error("GITHUB_DATA_PATH must be a safe relative file path, such as league-data/league-data.json.");
    return {
      token: process.env.GITHUB_TOKEN || "",
      repository: (process.env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY).trim(),
      // Empty means automatically use the repository's actual default branch.
      branchOverride: (process.env.GITHUB_BRANCH || "").trim(),
      dataPath,
      backupPassword: process.env.GITHUB_BACKUP_PASSWORD || ""
    };
  };
  const repositoryParts = () => {
    const { repository } = config();
    const parts = repository.split("/");
    if (parts.length !== 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+$/.test(parts[1])) {
      throw new Error(`GITHUB_REPOSITORY must be owner/repository. The configured value is \"${repository}\"; expected \"${DEFAULT_REPOSITORY}\".`);
    }
    return parts;
  };
  const configured = () => !!(config().token && config().repository);
  const writeConfigured = () => !!(configured() && config().backupPassword);
  const repoApi = suffix => {
    const [owner, repo] = repositoryParts();
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${suffix}`;
  };
  const resolvedDataPath = value => {
    const pathValue = safeRelativePath(value || config().dataPath);
    if (!pathValue) throw new Error("The requested GitHub JSON path is invalid.");
    return pathValue;
  };
  const encodedDataPath = value => resolvedDataPath(value).split("/").map(encodeURIComponent).join("/");
  const encodeRefPath = branch => encodeURIComponent(branch).replace(/%2F/gi, "/");
  // Cache the repository's resolved branch so cross-season lookups do not
  // repeat repository metadata and branch-ref requests for every saved year.
  let resolvedBranchCache = null;
  let resolvedBranchPromise = null;
  let resolvedBranchCacheKey = "";
  const RESOLVED_BRANCH_CACHE_MS = 5 * 60 * 1000;
  function invalidateResolvedBranchCache() {
    resolvedBranchCache = null;
    resolvedBranchPromise = null;
    resolvedBranchCacheKey = "";
  }

  // Startup requests /api/github/status and /api/state back to back. Both need
  // the same season JSON, so keep a very short fresh-read cache and coalesce
  // simultaneous reads. Writes invalidate the path, and explicit force/refresh
  // reads bypass the cache so live verification and manual reloads stay live.
  const JSON_READ_CACHE_MS = Math.max(0, Number(process.env.GITHUB_JSON_READ_CACHE_MS || 5000));
  const jsonReadCache = new Map();
  const jsonReadPromises = new Map();
  let jsonReadSequence = 0;
  let jsonReadInvalidationVersion = 0;
  function jsonReadRequestKey(dataPath, branch) {
    const cfg = config();
    return `${API_ROOT}|${cfg.repository}|${branch || cfg.branchOverride || ""}|${dataPath}`;
  }
  function invalidateJsonReadCache(dataPath) {
    jsonReadInvalidationVersion++;
    const normalized = dataPath ? (safeRelativePath(dataPath) || String(dataPath)) : "";
    const suffix = normalized ? `|${normalized}` : "";
    for (const key of [...jsonReadCache.keys()]) if (!suffix || key.endsWith(suffix)) jsonReadCache.delete(key);
    for (const key of [...jsonReadPromises.keys()]) if (!suffix || key.endsWith(suffix)) jsonReadPromises.delete(key);
  }
  function cloneJsonResult(result) {
    if (!result || typeof result !== "object") return result;
    const clone = { ...result };
    if (result.data && typeof result.data === "object") {
      try {
        clone.data = typeof structuredClone === "function" ? structuredClone(result.data) : JSON.parse(JSON.stringify(result.data));
      } catch {
        clone.data = JSON.parse(JSON.stringify(result.data));
      }
    }
    if (result.commit && typeof result.commit === "object") clone.commit = { ...result.commit };
    return clone;
  }

  const API_MAX_ATTEMPTS = Math.max(1, Math.min(5, Number(process.env.GITHUB_API_MAX_ATTEMPTS || 4)));
  const API_TIMEOUT_MS = Math.max(5000, Math.min(60000, Number(process.env.GITHUB_API_TIMEOUT_MS || 20000)));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function transientHttp(response) {
    const status = Number(response?.status || 0);
    return [408, 429, 500, 502, 503, 504].includes(status)
      || (status === 403 && (response.headers?.get?.("retry-after") || response.headers?.get?.("x-ratelimit-remaining") === "0"));
  }
  function retryDelay(response, attempt) {
    const retryAfter = Number(response?.headers?.get?.("retry-after") || 0);
    if (retryAfter > 0) return Math.min(10000, retryAfter * 1000);
    const resetAt = Number(response?.headers?.get?.("x-ratelimit-reset") || 0);
    if (resetAt > 0) return Math.min(10000, Math.max(250, resetAt * 1000 - Date.now()));
    return Math.min(4000, 250 * (2 ** Math.max(0, attempt - 1)));
  }
  function networkFailureMessage(error) {
    const code = error?.cause?.code || error?.code || error?.cause?.name || "";
    const detail = code ? `${error?.message || "Network request failed"} (${code})` : (error?.message || "Network request failed");
    const host = (() => { try { return new URL(API_ROOT).host; } catch { return API_ROOT; } })();
    return `Could not reach the GitHub API at ${host} after ${API_MAX_ATTEMPTS} attempts. Last error: ${detail}. Check outbound HTTPS/DNS access from the hosting service and try again.`;
  }
  async function api(endpoint, options = {}) {
    const cfg = config();
    if (!cfg.token) throw new Error("GitHub token is not configured. Set GITHUB_TOKEN in the hosting service environment.");
    const { timeoutMs, maxAttempts, ...fetchOptions } = options;
    const attemptLimit = Math.max(1, Math.min(API_MAX_ATTEMPTS, Number(maxAttempts) || API_MAX_ATTEMPTS));
    const requestTimeoutMs = Math.max(1000, Math.min(API_TIMEOUT_MS, Number(timeoutMs) || API_TIMEOUT_MS));
    let lastNetworkError = null;
    for (let attempt = 1; attempt <= attemptLimit; attempt++) {
      let response;
      try {
        const timeoutSignal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(requestTimeoutMs) : undefined;
        response = await fetch(`${API_ROOT}${endpoint}`, {
          ...fetchOptions,
          signal: fetchOptions.signal || timeoutSignal,
          headers: {
            "Accept": "application/vnd.github+json",
            "Authorization": `Bearer ${cfg.token}`,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Kaiser-Family-Fantasy-SMX-League-Backup",
            ...(options.headers || {})
          }
        });
      } catch (error) {
        lastNetworkError = error;
        if (attempt < attemptLimit) {
          await wait(Math.min(4000, 250 * (2 ** (attempt - 1))));
          continue;
        }
        throw new Error(networkFailureMessage(lastNetworkError));
      }

      let text;
      try { text = await response.text(); }
      catch (error) {
        lastNetworkError = error;
        if (attempt < attemptLimit) {
          await wait(Math.min(4000, 250 * (2 ** (attempt - 1))));
          continue;
        }
        throw new Error(networkFailureMessage(lastNetworkError));
      }
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 500) }; }
      if (!response.ok) {
        const err = new Error(data.message || `GitHub returned HTTP ${response.status}.`);
        err.status = response.status;
        if (response.status === 401) err.message = `GitHub rejected GITHUB_TOKEN (401). Create a valid token and check that it has not expired. ${err.message}`;
        if (response.status === 403) err.message = `GitHub denied access (403). The token needs Contents: Read and write plus Metadata: Read access to ${cfg.repository}. ${err.message}`;
        if (response.status === 404) err.message = `GitHub could not find ${cfg.repository} or the requested branch/file. Verify GITHUB_REPOSITORY is exactly \"${cfg.repository}\" and that GITHUB_TOKEN has access to this repository. ${err.message}`;
        if (response.status === 409 && /empty/i.test(err.message)) err.message = `The GitHub repository ${cfg.repository} has no first commit yet. The backup service will create its initial commit automatically.`;
        if (transientHttp(response) && attempt < attemptLimit) {
          await wait(retryDelay(response, attempt));
          continue;
        }
        throw err;
      }
      return data;
    }
    throw new Error(networkFailureMessage(lastNetworkError));
  }

  async function apiRaw(endpoint, options = {}) {
    const cfg = config();
    if (!cfg.token) throw new Error("GitHub token is not configured. Set GITHUB_TOKEN in the hosting service environment.");
    const { timeoutMs, maxAttempts, ...fetchOptions } = options;
    const attemptLimit = Math.max(1, Math.min(API_MAX_ATTEMPTS, Number(maxAttempts) || API_MAX_ATTEMPTS));
    const requestTimeoutMs = Math.max(1000, Math.min(API_TIMEOUT_MS, Number(timeoutMs) || API_TIMEOUT_MS));
    let lastNetworkError = null;
    for (let attempt = 1; attempt <= attemptLimit; attempt++) {
      let response;
      try {
        const timeoutSignal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(requestTimeoutMs) : undefined;
        response = await fetch(`${API_ROOT}${endpoint}`, {
          ...fetchOptions,
          signal: fetchOptions.signal || timeoutSignal,
          headers: {
            "Accept": "application/vnd.github+json",
            "Authorization": `Bearer ${cfg.token}`,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Kaiser-Family-Fantasy-SMX-League-Backup",
            ...(options.headers || {})
          }
        });
      } catch (error) {
        lastNetworkError = error;
        if (attempt < attemptLimit) {
          await wait(Math.min(4000, 250 * (2 ** (attempt - 1))));
          continue;
        }
        throw new Error(networkFailureMessage(lastNetworkError));
      }
      if (!response.ok) {
        let text = "";
        try { text = await response.text(); } catch {}
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 500) }; }
        const err = new Error(data.message || `GitHub returned HTTP ${response.status}.`);
        err.status = response.status;
        if (transientHttp(response) && attempt < attemptLimit) {
          await wait(retryDelay(response, attempt));
          continue;
        }
        throw err;
      }
      try {
        if (typeof response.arrayBuffer === "function") return Buffer.from(await response.arrayBuffer());
        return Buffer.from(await response.text(), "utf8");
      } catch (error) {
        lastNetworkError = error;
        if (attempt < attemptLimit) {
          await wait(Math.min(4000, 250 * (2 ** (attempt - 1))));
          continue;
        }
        throw new Error(networkFailureMessage(lastNetworkError));
      }
    }
    throw new Error(networkFailureMessage(lastNetworkError));
  }

  function looksLikeContentsMetadata(bytes) {
    if (!bytes || bytes.length < 2 || bytes.length > 256 * 1024) return false;
    const first = bytes.findIndex(byte => ![0x20, 0x09, 0x0a, 0x0d].includes(byte));
    if (first < 0 || bytes[first] !== 0x7b) return false;
    try {
      const parsed = JSON.parse(bytes.toString("utf8"));
      return !!(parsed && typeof parsed === "object" && parsed.type === "file"
        && typeof parsed.encoding === "string" && typeof parsed.sha === "string");
    } catch { return false; }
  }

  function isMissingRef(err) {
    return err?.status === 404 || (err?.status === 409 && /empty/i.test(err.message || ""));
  }

  function savedAtMs(data) {
    const direct = typeof data?.savedAt === "string" ? Date.parse(data.savedAt) : Number(data?.savedAt || 0);
    if (Number.isFinite(direct) && direct > 0) return direct;
    const values = Object.values(data?.keyUpdatedAt || {}).map(Number).filter(n => Number.isFinite(n) && n > 0);
    return values.length ? Math.max(...values) : 0;
  }

  async function resolveBranch(options = {}) {
    const cfg = config();
    const cacheKey = `${API_ROOT}|${cfg.repository}|${cfg.branchOverride}`;
    if (resolvedBranchCacheKey !== cacheKey) invalidateResolvedBranchCache();
    if (!options.refresh && resolvedBranchCache && resolvedBranchCache.key === cacheKey && resolvedBranchCache.expiresAt > Date.now()) {
      return resolvedBranchCache.value;
    }
    if (!options.refresh && resolvedBranchPromise) return resolvedBranchPromise;
    resolvedBranchCacheKey = cacheKey;
    const task = (async () => {
      const repository = await api(repoApi(""));
      const preferred = cfg.branchOverride || repository.default_branch || "main";
      try {
        const ref = await api(repoApi(`/git/ref/heads/${encodeRefPath(preferred)}`));
        return { branch: preferred, branchExists: true, ref, defaultBranch: repository.default_branch || "" };
      } catch (err) {
        if (!isMissingRef(err)) throw err;
        const fallback = repository.default_branch;
        if (fallback && fallback !== preferred) {
          try {
            const ref = await api(repoApi(`/git/ref/heads/${encodeRefPath(fallback)}`));
            console.warn(`Configured GitHub branch "${preferred}" was not found; using repository default branch "${fallback}".`);
            return { branch: fallback, branchExists: true, ref, defaultBranch: fallback, usedDefaultFallback: true };
          } catch (fallbackErr) {
            if (!isMissingRef(fallbackErr)) throw fallbackErr;
          }
        }
        return { branch: preferred, branchExists: false, ref: null, defaultBranch: fallback || "" };
      }
    })();
    resolvedBranchPromise = task;
    try {
      const value = await task;
      if (resolvedBranchCacheKey === cacheKey) resolvedBranchCache = { key: cacheKey, value, expiresAt: Date.now() + RESOLVED_BRANCH_CACHE_MS };
      return value;
    } finally {
      if (resolvedBranchPromise === task) resolvedBranchPromise = null;
    }
  }


  async function listDirectory(dataPathOverride) {
    if (!configured()) return { configured: false, found: false, entries: [], branchExists: false };
    const dataPath = resolvedDataPath(dataPathOverride);
    const branchInfo = await resolveBranch();
    if (!branchInfo.branchExists) {
      return { configured: true, found: false, entries: [], path: dataPath, branch: branchInfo.branch, branchExists: false };
    }
    let entries;
    try {
      entries = await api(repoApi(`/contents/${encodedDataPath(dataPath)}?ref=${encodeURIComponent(branchInfo.branch)}&per_page=1000`));
    } catch (error) {
      if (error.status === 404) {
        return { configured: true, found: false, entries: [], path: dataPath, branch: branchInfo.branch, branchExists: true };
      }
      throw error;
    }
    if (!Array.isArray(entries)) {
      const receivedType = entries?.type || typeof entries;
      throw new Error(`GitHub did not return a directory listing for ${dataPath} (received ${receivedType}).`);
    }
    return {
      configured: true, found: true, path: dataPath, branch: branchInfo.branch, branchExists: true,
      entries: entries.map(entry => ({ name: String(entry?.name || ""), path: String(entry?.path || ""), type: String(entry?.type || ""), size: Number(entry?.size || 0) }))
    };
  }

  async function getJsonFile(dataPathOverride, requestOptions = {}) {
    if (!configured()) return { configured: false, found: false, data: null, savedAt: 0, sha: null, commit: null, branchExists: false };
    const dataPath = resolvedDataPath(dataPathOverride);
    const branchInfo = await resolveBranch();
    if (!branchInfo.branchExists) {
      return { configured: true, found: false, data: null, savedAt: 0, sha: null, commit: null, path: dataPath, branch: branchInfo.branch, branchExists: false };
    }
    const { force: forceOption, refresh: refreshOption, metadataOnly: metadataOnlyOption, ...apiRequestOptions } = requestOptions || {};
    const force = forceOption === true || refreshOption === true;
    // Status verification only needs live file metadata. For season files larger
    // than GitHub's inline Contents limit, avoid downloading and parsing the whole
    // multi-megabyte blob (which is mostly base64 profile images) just to check
    // that the file exists and to report its latest commit.
    const metadataOnly = metadataOnlyOption === true;
    const cacheKey = jsonReadRequestKey(dataPath, branchInfo.branch);
    if (!force && JSON_READ_CACHE_MS > 0) {
      const cached = jsonReadCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cloneJsonResult(cached.result);
      if (cached) jsonReadCache.delete(cacheKey);
      const pending = jsonReadPromises.get(cacheKey);
      if (pending) return cloneJsonResult(await pending);
    }
    const sequence = ++jsonReadSequence;
    const invalidationVersion = jsonReadInvalidationVersion;
    const fileCommit = file => file?.commit ? {
      sha: file.commit.sha || "",
      url: file.commit.html_url || "",
      date: file.commit.committer?.date || file.commit.author?.date || ""
    } : null;
    const task = (async () => {
      let file;
      try {
        file = await api(repoApi(`/contents/${encodedDataPath(dataPath)}?ref=${encodeURIComponent(branchInfo.branch)}`), apiRequestOptions);
      } catch (err) {
        if (err.status === 404) return { configured: true, found: false, data: null, savedAt: 0, sha: null, commit: null, path: dataPath, branch: branchInfo.branch, branchExists: true };
        throw err;
      }
      if (!file || file.type !== "file") {
        const receivedType = Array.isArray(file) ? "directory listing" : (file?.type || typeof file);
        throw new Error(`GitHub did not return a file for ${dataPath} (received ${receivedType}). Check that the season path points to a JSON file.`);
      }

      // GitHub's Contents API only includes inline base64 content for smaller files.
      // Larger JSON season files can be returned with encoding="none" and an empty
      // content field.
      let storedBytes = null;
      const hasInlineBase64 = file.encoding === "base64" && typeof file.content === "string";
      const hasInlineUtf8 = file.encoding === "utf-8" && typeof file.content === "string";
      const commit = fileCommit(file);
      if (hasInlineBase64) {
        storedBytes = Buffer.from(file.content.replace(/\s/g, ""), "base64");
      } else if (hasInlineUtf8) {
        storedBytes = Buffer.from(file.content, "utf8");
      } else if (metadataOnly) {
        const commitMs = commit?.date ? Date.parse(commit.date) || 0 : 0;
        return {
          configured: true, found: true, data: null, savedAt: commitMs, sha: file.sha || null, commit,
          path: dataPath, branch: branchInfo.branch, branchExists: true, metadataOnly: true, size: Number(file.size || 0)
        };
      } else if (file.sha) {
        // Request the raw file (which is already gzip-compressed) instead of the
        // base64-encoded Git Blob JSON so large season files transfer ~25% less.
        try {
          const raw = await apiRaw(repoApi(`/contents/${encodedDataPath(dataPath)}?ref=${encodeURIComponent(branchInfo.branch)}`), {
            ...apiRequestOptions,
            headers: { ...(apiRequestOptions.headers || {}), Accept: "application/vnd.github.raw" }
          });
          if (raw.length && !looksLikeContentsMetadata(raw)) storedBytes = raw;
        } catch { /* Fall back to the Git Blobs API below. */ }
        if (!storedBytes) {
          let blob;
          try {
            blob = await api(repoApi(`/git/blobs/${encodeURIComponent(file.sha)}`), apiRequestOptions);
          } catch (error) {
            const sizeText = Number.isFinite(Number(file.size)) ? ` (${Number(file.size).toLocaleString()} bytes)` : "";
            throw new Error(`GitHub returned ${file.encoding || "no"} inline content for ${dataPath}${sizeText}, and its blob could not be read: ${error.message}`);
          }
          if (blob?.encoding === "base64" && typeof blob.content === "string") {
            storedBytes = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
          } else if (blob?.encoding === "utf-8" && typeof blob.content === "string") {
            storedBytes = Buffer.from(blob.content, "utf8");
          } else {
            throw new Error(`GitHub returned an unsupported blob format for ${dataPath} (encoding: ${blob?.encoding || "missing"}). Expected base64 or UTF-8 JSON content.`);
          }
        }
      } else {
        const sizeText = Number.isFinite(Number(file.size)) ? ` (${Number(file.size).toLocaleString()} bytes)` : "";
        throw new Error(`GitHub returned ${file.encoding || "no"} inline content for ${dataPath}${sizeText}, and the file response did not include a blob SHA for fallback retrieval.`);
      }

      // Season saves are stored as gzip-compressed JSON. Detect gzip by its
      // signature rather than its extension so legacy plain JSON files remain
      // readable during the one-time migration.
      let jsonText;
      try {
        const bytes = storedBytes && storedBytes.length >= 2 && storedBytes[0] === 0x1f && storedBytes[1] === 0x8b
          ? zlib.gunzipSync(storedBytes)
          : storedBytes;
        jsonText = bytes.toString("utf8");
      } catch (error) {
        throw new Error(`GitHub season file ${dataPath} is gzip-compressed but could not be decompressed: ${error.message}`);
      }

      let data;
      try { data = JSON.parse(jsonText); }
      catch { throw new Error(`The GitHub JSON file at ${dataPath} is not valid JSON. The file was retrieved, but its contents could not be parsed.`); }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error(`The GitHub JSON file at ${dataPath} does not contain a valid JSON object.`);
      }
      return {
        configured: true,
        found: true,
        data,
        savedAt: savedAtMs(data),
        sha: file.sha || null,
        commit,
        path: dataPath,
        branch: branchInfo.branch,
        branchExists: true
      };
    })();
    if (!metadataOnly) jsonReadPromises.set(cacheKey, task);
    let result;
    try {
      result = await task;
    } finally {
      if (!metadataOnly && jsonReadPromises.get(cacheKey) === task) jsonReadPromises.delete(cacheKey);
    }
    if (!result.metadataOnly && JSON_READ_CACHE_MS > 0 && invalidationVersion === jsonReadInvalidationVersion) {
      const existing = jsonReadCache.get(cacheKey);
      if (!existing || existing.sequence < sequence) {
        jsonReadCache.set(cacheKey, { result, expiresAt: Date.now() + JSON_READ_CACHE_MS, sequence });
      }
    }
    return cloneJsonResult(result);
  }

  async function getLatestLeagueData(dataPathOverride, requestOptions = {}) {
    const result = await getJsonFile(dataPathOverride, requestOptions);
    if (result.found && (!result.data.state || typeof result.data.state !== "object" || Array.isArray(result.data.state))) {
      throw new Error(`The GitHub league save at ${result.path} does not contain a valid state object.`);
    }
    return result;
  }

  async function createFirstCommit(contentBytes, message, branch, dataPathOverride) {
    const dataPath = resolvedDataPath(dataPathOverride);
    // Git Database APIs support binary gzip blobs, unlike the tree `content`
    // shortcut which is UTF-8 text only. This also handles initial commits for
    // a newly created repository without unpacking compressed season files.
    const bytes = Buffer.from(contentBytes);
    let treeEntry;
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      const blob = await api(repoApi("/git/blobs"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: bytes.toString("base64"), encoding: "base64" })
      });
      if (!blob.sha) throw new Error("GitHub did not return a blob SHA while creating the initial compressed season backup.");
      treeEntry = { path: dataPath, mode: "100644", type: "blob", sha: blob.sha };
    } else {
      // Keep the simple UTF-8 tree creation path for older, uncompressed JSON
      // backups and installations that have not moved to per-season files yet.
      treeEntry = { path: dataPath, mode: "100644", type: "blob", content: bytes.toString("utf8") };
    }
    const tree = await api(repoApi("/git/trees"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tree: [treeEntry] })
    });
    if (!tree.sha) throw new Error("GitHub did not return a tree SHA while creating the initial league backup.");
    const commit = await api(repoApi("/git/commits"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, tree: tree.sha, parents: [] })
    });
    if (!commit.sha) throw new Error("GitHub did not return a commit SHA while creating the initial league backup.");
    await api(repoApi("/git/refs"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha })
    });
    return { ...commit, blobSha: blobShaFor(contentBytes) };
  }

  function blobShaFor(contentBytes) {
    const bytes = Buffer.from(contentBytes);
    return crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  }

  async function saveJsonFile(value, message = "Kaiser Family Fantasy SMX: JSON save", dataPathOverride, options = {}) {
    if (!configured()) throw new Error("GitHub JSON storage is not configured. Set GITHUB_TOKEN and GITHUB_REPOSITORY on the server.");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The submitted JSON document is invalid.");
    const cfg = config();
    const dataPath = resolvedDataPath(dataPathOverride);
    const compressed = options.compress === true;
    const jsonBytes = Buffer.from(JSON.stringify(value, null, compressed ? 0 : 2), "utf8");
    const contentBytes = compressed ? zlib.gzipSync(jsonBytes, { level: 6, mtime: 0 }) : jsonBytes;
    const commitMessage = String(message || "Kaiser Family Fantasy SMX: JSON save").replace(/[\r\n]+/g, " ").trim().slice(0, 180);
    const known = options.remoteVersion;
    const knownVersionUsable = !!(known && known.path === dataPath && known.branch && known.branchExists === true);

    // On a running Node service, season files are already loaded from GitHub.
    // Reuse the last verified branch and content SHA, avoiding a full GET of a
    // multi-megabyte 2026 results file before every scoring save.
    if (knownVersionUsable) {
      const payload = { message: commitMessage, content: contentBytes.toString("base64"), branch: known.branch };
      if (known.sha) payload.sha = known.sha;
      try {
        const result = await api(repoApi(`/contents/${encodedDataPath(dataPath)}`), {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
        });
        invalidateJsonReadCache(dataPath);
        return {
          ok: true, changed: true, savedAt: savedAtMs(value), path: dataPath, branch: known.branch,
          sha: result.content?.sha || "", compressed,
          storedBytes: contentBytes.length,
          commit: { sha: result.commit?.sha || "", shortSha: String(result.commit?.sha || "").slice(0, 7), url: result.commit?.html_url || "", date: result.commit?.committer?.date || result.commit?.author?.date || new Date().toISOString() }
        };
      } catch (error) {
        // A 409/422 indicates that the cached SHA is no longer the remote head
        // (for example, an edit made directly on GitHub). Refresh once below and
        // preserve the normal conflict/retry behavior instead of losing data.
        if (![404, 409, 422].includes(Number(error.status))) throw error;
      }
    }

    const current = await getJsonFile(dataPath, { force: true });
    if (current.found && JSON.stringify(current.data, null, 2) === JSON.stringify(value, null, 2)) {
      return { ok: true, changed: false, savedAt: savedAtMs(value), path: dataPath, branch: current.branch, sha: current.sha || "", compressed: false, storedBytes: 0, commit: current.commit || { sha: "", url: "", date: "" } };
    }
    if (!current.branchExists) {
      const commit = await createFirstCommit(contentBytes, commitMessage, current.branch || cfg.branchOverride || "main", dataPath);
      invalidateJsonReadCache(dataPath);
      invalidateResolvedBranchCache();
      return {
        ok: true, changed: true, initialCommit: true, savedAt: savedAtMs(value), path: dataPath, branch: current.branch || cfg.branchOverride || "main",
        sha: commit.blobSha || "", compressed, storedBytes: contentBytes.length,
        commit: { sha: commit.sha, shortSha: String(commit.sha).slice(0, 7), url: commit.html_url || "", date: commit.committer?.date || commit.author?.date || new Date().toISOString() }
      };
    }
    const payload = { message: commitMessage, content: contentBytes.toString("base64"), branch: current.branch };
    if (current.sha) payload.sha = current.sha;
    const result = await api(repoApi(`/contents/${encodedDataPath(dataPath)}`), {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    invalidateJsonReadCache(dataPath);
    return {
      ok: true, changed: true, savedAt: savedAtMs(value), path: dataPath, branch: current.branch,
      sha: result.content?.sha || "", compressed, storedBytes: contentBytes.length,
      commit: { sha: result.commit?.sha || "", shortSha: String(result.commit?.sha || "").slice(0, 7), url: result.commit?.html_url || "", date: result.commit?.committer?.date || result.commit?.author?.date || new Date().toISOString() }
    };
  }

  async function saveLeagueData(database, message = "Kaiser Family Fantasy SMX: automatic league-data save", dataPathOverride, remoteVersion) {
    if (!database || typeof database !== "object" || !database.state || typeof database.state !== "object" || Array.isArray(database.state)) {
      throw new Error("The current league database is not valid and cannot be saved to GitHub.");
    }
    // Per-year season JSON may contain thousands of scoring rows. Store these
    // files compressed; getJsonFile transparently decompresses old and new files.
    const resolved = resolvedDataPath(dataPathOverride);
    const compress = /(?:^|\/)seasons\//.test(resolved);
    return saveJsonFile(database, message, resolved, { compress, remoteVersion });
  }

  async function getStatus(localInfo = {}) {
    let cfg;
    try { cfg = config(); }
    catch (err) {
      return { configured: false, writeReady: false, automaticSave: false, repository: "", branch: "repository default", dataPath: "", tokenSet: !!process.env.GITHUB_TOKEN, backupPasswordSet: !!process.env.GITHUB_BACKUP_PASSWORD, latestGitHubSave: null, error: err.message, ...localInfo };
    }
    const result = {
      configured: configured(),
      writeReady: writeConfigured(),
      autoBackupEnabled: true,
      automaticSave: configured(),
      repository: cfg.repository || "",
      branch: cfg.branchOverride || "repository default (auto-detect)",
      dataPath: cfg.dataPath,
      tokenSet: !!cfg.token,
      backupPasswordSet: !!cfg.backupPassword,
      latestGitHubSave: null,
      error: "",
      ...localInfo
    };
    delete result.fallbackDataPath;
    if (!result.configured) {
      result.error = "GitHub backup needs GITHUB_TOKEN. The repository is preconfigured; add a fine-grained token with Contents: Read and write and Metadata: Read for tkaiser930-droid/LeagueSave.";
      return result;
    }
    try {
      // A status check is a live GitHub probe. For small files the Contents API
      // response includes the full content and populates the short-lived read
      // cache for the following /api/state request. For large season files only
      // the live metadata/commit is read, avoiding a multi-megabyte download on
      // every page load just to verify GitHub availability.
      const readStatusFile = dataPath => getJsonFile(dataPath, { force: true, metadataOnly: true });
      let remote = await readStatusFile(localInfo.dataPath);
      if (!remote.found && localInfo.fallbackDataPath) remote = await readStatusFile(localInfo.fallbackDataPath);
      if (remote.found && !remote.metadataOnly && (!remote.data || !remote.data.state || typeof remote.data.state !== "object" || Array.isArray(remote.data.state))) {
        throw new Error(`The GitHub league save at ${remote.path} does not contain a valid state object.`);
      }
      result.dataPath = remote.path || localInfo.dataPath || "";
      result.branch = remote.branch || cfg.branchOverride || "main";
      result.branchExists = !!remote.branchExists;
      if (remote.found) {
        result.latestGitHubSave = {
          savedAt: remote.savedAt,
          commit: remote.commit,
          shortSha: remote.commit?.sha ? remote.commit.sha.slice(0, 7) : "",
          path: remote.path,
          ...(remote.metadataOnly ? { metadataOnly: true, size: remote.size || 0 } : {})
        };
      } else {
        result.repositoryReadyForFirstSave = !remote.branchExists;
        result.githubSaveFileMissing = !!remote.branchExists;
      }
    } catch (err) {
      result.error = err.message;
    }
    return result;
  }

  function authorize(password) {
    const expected = config().backupPassword;
    if (!expected || typeof password !== "string") return false;
    const left = Buffer.from(expected);
    const right = Buffer.from(password);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
  }

  return {
    configured,
    isAutoEnabled: () => { try { return configured(); } catch { return false; } },
    authorize,
    getJsonFile,
    listDirectory,
    saveJsonFile,
    getLatestLeagueData,
    saveLeagueData,
    getStatus,
    getConfigSummary: (dataPathOverride) => ({ repository: config().repository, branch: config().branchOverride || "repository default (auto-detect)", dataPath: resolvedDataPath(dataPathOverride) })
  };
}

module.exports = { createGithubBackup };
