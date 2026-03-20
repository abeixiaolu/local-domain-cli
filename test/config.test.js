import path from "node:path";
import os from "node:os";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { after, test } from "node:test";
import assert from "node:assert/strict";

async function loadFreshConfig() {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "local-domain-cli-"));
  process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR = tempDir;
  return import(`../src/config.js?test=${Date.now()}-${Math.random()}`);
}

after(async () => {
  delete process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR;
});

test("normalizes valid domains", async () => {
  const config = await loadFreshConfig();
  assert.equal(config.normalizeDomain(" Nexus.Localhost "), "nexus.localhost");
});

test("rejects domains with ports", async () => {
  const config = await loadFreshConfig();
  assert.throws(() => config.normalizeDomain("nexus.localhost:5173"), /must not include a port/i);
});

test("normalizes host-port targets into origins", async () => {
  const config = await loadFreshConfig();
  assert.equal(config.normalizeTarget("localhost:5173"), "http://localhost:5173");
  assert.equal(config.normalizeTarget("https://127.0.0.1:8443"), "https://127.0.0.1:8443");
});

test("rejects target paths", async () => {
  const config = await loadFreshConfig();
  assert.throws(() => config.normalizeTarget("localhost:5173/app"), /must not include a path/i);
});

test("upserts and lists mappings in sorted order", async () => {
  const config = await loadFreshConfig();
  await config.upsertMapping("zeta.localhost", "localhost:3001");
  await config.upsertMapping("alpha.localhost", "localhost:3000");

  assert.deepEqual(await config.listMappings(), [
    { domain: "alpha.localhost", target: "http://localhost:3000" },
    { domain: "zeta.localhost", target: "http://localhost:3001" }
  ]);
});

test("removes mappings and deletes the config when empty", async () => {
  const config = await loadFreshConfig();
  await config.upsertMapping("solo.localhost", "localhost:4000");
  assert.equal((await config.removeMapping("solo.localhost")).removed, true);
  assert.equal((await config.removeMapping("solo.localhost")).removed, false);

  const fileContents = await readFile(config.getMappingsFilePath(), "utf8").catch((error) => {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  });

  assert.equal(fileContents, null);
});

test("prefers the invoking user's home when running through sudo", async () => {
  const previousConfigDir = process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR;
  const previousSudoUser = process.env.SUDO_USER;
  const originalGetuid = process.getuid;
  const username = os.userInfo().username;
  const expectedHome = [path.join("/Users", username), path.join("/home", username)].find((candidate) =>
    existsSync(candidate)
  );

  delete process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR;
  process.env.SUDO_USER = username;
  process.getuid = () => 0;

  try {
    const config = await import(`../src/config.js?test=${Date.now()}-${Math.random()}`);

    if (expectedHome) {
      assert.equal(config.getConfigDirPath(), path.join(expectedHome, ".local-domain-cli"));
    } else {
      assert.equal(config.getConfigDirPath(), path.join(os.homedir(), ".local-domain-cli"));
    }
  } finally {
    process.getuid = originalGetuid;

    if (previousConfigDir === undefined) {
      delete process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR;
    } else {
      process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR = previousConfigDir;
    }

    if (previousSudoUser === undefined) {
      delete process.env.SUDO_USER;
    } else {
      process.env.SUDO_USER = previousSudoUser;
    }
  }
});
