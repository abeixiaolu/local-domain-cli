import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";

function resolveDefaultHomeDir() {
  const sudoUser = process.env.SUDO_USER;

  if (sudoUser && typeof process.getuid === "function" && process.getuid() === 0) {
    const macHome = path.join("/Users", sudoUser);

    if (existsSync(macHome)) {
      return macHome;
    }

    const linuxHome = path.join("/home", sudoUser);

    if (existsSync(linuxHome)) {
      return linuxHome;
    }
  }

  return os.homedir();
}

function buildDefaultConfig() {
  return {
    mappings: {}
  };
}

export function getMappingsFilePath() {
  return path.join(getConfigDirPath(), "mappings.json");
}

export function getConfigDirPath() {
  return process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR || path.join(resolveDefaultHomeDir(), ".local-domain-cli");
}

export function getDaemonStateFilePath() {
  return path.join(getConfigDirPath(), "daemon.json");
}

export function getLogFilePath() {
  return path.join(getConfigDirPath(), "daemon.log");
}

export function normalizeDomain(input) {
  const domain = String(input || "").trim().toLowerCase();

  if (!domain) {
    throw new Error("Domain is required.");
  }

  if (domain.includes("://")) {
    throw new Error("Domain must not include a protocol.");
  }

  if (domain.includes("/") || domain.includes("?") || domain.includes("#")) {
    throw new Error("Domain must not include a path, query, or fragment.");
  }

  if (domain.includes(":")) {
    throw new Error("Domain must not include a port.");
  }

  if (!/^[a-z0-9.-]+$/.test(domain)) {
    throw new Error("Domain contains invalid characters.");
  }

  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) {
    throw new Error("Domain format is invalid.");
  }

  return domain;
}

export function normalizeTarget(input) {
  const raw = String(input || "").trim();

  if (!raw) {
    throw new Error("Target is required.");
  }

  const candidate = raw.includes("://") ? raw : `http://${raw}`;
  let url;

  try {
    url = new URL(candidate);
  } catch {
    throw new Error("Target must be a valid host:port or URL.");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Target protocol must be http or https.");
  }

  if (!url.hostname) {
    throw new Error("Target must include a hostname.");
  }

  if (!url.port) {
    throw new Error("Target must include a port.");
  }

  if (url.username || url.password) {
    throw new Error("Target must not include credentials.");
  }

  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Target must not include a path, query, or fragment.");
  }

  return url.origin;
}

async function ensureConfigDir() {
  await mkdir(getConfigDirPath(), { recursive: true });
}

export async function ensureRuntimeDir() {
  await ensureConfigDir();
}

export async function loadConfig() {
  await ensureConfigDir();

  try {
    const raw = await readFile(getMappingsFilePath(), "utf8");
    const parsed = JSON.parse(raw);

    if (!parsed || typeof parsed !== "object" || typeof parsed.mappings !== "object") {
      throw new Error("Config file format is invalid.");
    }

    return {
      mappings: { ...parsed.mappings }
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return buildDefaultConfig();
    }

    if (error instanceof SyntaxError) {
      throw new Error(`Failed to parse config file at ${getMappingsFilePath()}.`);
    }

    throw error;
  }
}

export async function saveConfig(config) {
  await ensureConfigDir();

  const normalized = Object.fromEntries(
    Object.entries(config.mappings || {}).sort(([left], [right]) => left.localeCompare(right))
  );

  const payload = JSON.stringify({ mappings: normalized }, null, 2);
  const mappingsFile = getMappingsFilePath();
  const tempFile = `${mappingsFile}.tmp`;

  await writeFile(tempFile, `${payload}\n`, "utf8");
  await rename(tempFile, mappingsFile);
}

export async function upsertMapping(domainInput, targetInput) {
  const domain = normalizeDomain(domainInput);
  const target = normalizeTarget(targetInput);
  const config = await loadConfig();

  config.mappings[domain] = target;
  await saveConfig(config);

  return { domain, target };
}

export async function removeMapping(domainInput) {
  const domain = normalizeDomain(domainInput);
  const config = await loadConfig();
  const exists = Object.hasOwn(config.mappings, domain);

  if (exists) {
    delete config.mappings[domain];

    if (Object.keys(config.mappings).length === 0) {
      await rm(getMappingsFilePath(), { force: true });
    } else {
      await saveConfig(config);
    }
  }

  return { domain, removed: exists };
}

export async function listMappings() {
  const config = await loadConfig();

  return Object.entries(config.mappings).map(([domain, target]) => ({
    domain,
    target
  }));
}

export async function saveDaemonState(state) {
  await ensureConfigDir();

  const payload = JSON.stringify(state, null, 2);
  const daemonStateFile = getDaemonStateFilePath();
  const tempFile = `${daemonStateFile}.tmp`;

  await writeFile(tempFile, `${payload}\n`, "utf8");
  await rename(tempFile, daemonStateFile);
}

export async function loadDaemonState() {
  await ensureConfigDir();

  try {
    const raw = await readFile(getDaemonStateFilePath(), "utf8");
    const parsed = JSON.parse(raw);

    if (!parsed || typeof parsed !== "object") {
      throw new Error("Daemon state file format is invalid.");
    }

    return parsed;
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }

    if (error instanceof SyntaxError) {
      throw new Error(`Failed to parse daemon state at ${getDaemonStateFilePath()}.`);
    }

    throw error;
  }
}

export async function removeDaemonState() {
  await rm(getDaemonStateFilePath(), { force: true });
}
