import path from "node:path";
import os from "node:os";
import { mkdtemp, readFile } from "node:fs/promises";
import { after, test } from "node:test";
import assert from "node:assert/strict";

async function loadFreshModules() {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "local-domain-cli-daemon-"));
  process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR = tempDir;

  const seed = `${Date.now()}-${Math.random()}`;
  const config = await import(`../src/config.js?test=${seed}`);
  const daemon = await import(`../src/daemon.js?test=${seed}`);

  return { tempDir, config, daemon };
}

after(async () => {
  delete process.env.LOCAL_DOMAIN_CLI_CONFIG_DIR;
});

test("daemon state round-trips through status checks", async () => {
  const { config, daemon } = await loadFreshModules();
  await daemon.writeDaemonState({
    pid: process.pid,
    port: 8080,
    host: "127.0.0.1"
  });

  const status = await daemon.getDaemonStatus();

  assert.equal(status.running, true);
  assert.equal(status.state.pid, process.pid);
  assert.equal(status.state.port, 8080);
  assert.equal(status.state.host, "127.0.0.1");

  const raw = JSON.parse(await readFile(config.getDaemonStateFilePath(), "utf8"));
  assert.equal(raw.pid, process.pid);
});

test("stale daemon state is cleaned up", async () => {
  const { config, daemon } = await loadFreshModules();
  await config.saveDaemonState({
    pid: 999999,
    port: 80,
    host: "127.0.0.1"
  });

  const status = await daemon.getDaemonStatus();

  assert.equal(status.running, false);
  const stateFile = await readFile(config.getDaemonStateFilePath(), "utf8").catch((error) => {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  });
  assert.equal(stateFile, null);
});
