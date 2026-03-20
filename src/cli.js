#!/usr/bin/env node

import { fileURLToPath } from "node:url";
import { listMappings, removeMapping, upsertMapping } from "./config.js";
import {
  clearDaemonStateForCurrentProcess,
  getDaemonStatus,
  startDaemon,
  stopDaemon,
  writeDaemonState
} from "./daemon.js";
import { serveMappings } from "./proxy.js";

function printHelp() {
  process.stdout.write(
    [
      "Usage:",
      "  local-domain create <domain> <target>",
      "  local-domain remove <domain>",
      "  local-domain list",
      "  local-domain start [--port <port>] [--host <host>]",
      "  local-domain stop",
      "  local-domain status",
      "  local-domain serve [--port <port>] [--host <host>]",
      "",
      "Examples:",
      "  local-domain create nexus.localhost localhost:5173",
      "  local-domain remove nexus.localhost",
      "  local-domain list",
      "  sudo local-domain start --port 80",
      "  local-domain status",
      "  sudo local-domain stop",
      "  sudo local-domain serve --port 80"
    ].join("\n") + "\n"
  );
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

function parseServeOptions(args) {
  let port = 80;
  let host = "127.0.0.1";

  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];

    if (value === "--port") {
      const next = args[index + 1];

      if (!next) {
        throw new Error("Missing value for --port.");
      }

      port = Number.parseInt(next, 10);
      index += 1;
      continue;
    }

    if (value === "--host") {
      const next = args[index + 1];

      if (!next) {
        throw new Error("Missing value for --host.");
      }

      host = next;
      index += 1;
      continue;
    }

    throw new Error(`Unknown option: ${value}`);
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Port must be an integer between 1 and 65535.");
  }

  return { port, host };
}

async function handleCreate(args) {
  if (args.length !== 2) {
    throw new Error("create requires <domain> and <target>.");
  }

  const [domain, target] = args;
  const mapping = await upsertMapping(domain, target);
  process.stdout.write(`Mapped ${mapping.domain} -> ${mapping.target}\n`);
}

async function handleRemove(args) {
  if (args.length !== 1) {
    throw new Error("remove requires <domain>.");
  }

  const [domain] = args;
  const result = await removeMapping(domain);

  if (!result.removed) {
    process.stdout.write(`No mapping found for ${result.domain}\n`);
    return;
  }

  process.stdout.write(`Removed ${result.domain}\n`);
}

async function handleList() {
  const mappings = await listMappings();

  if (mappings.length === 0) {
    process.stdout.write("No mappings configured.\n");
    return;
  }

  const maxDomainLength = Math.max(...mappings.map((entry) => entry.domain.length));

  for (const entry of mappings) {
    process.stdout.write(`${entry.domain.padEnd(maxDomainLength)} -> ${entry.target}\n`);
  }
}

async function handleServe(args) {
  const options = parseServeOptions(args);
  const server = await serveMappings(options);
  process.stdout.write(`Proxy listening on http://${options.host}:${options.port}\n`);

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) {
      return;
    }

    stopping = true;
    process.stdout.write(`\nReceived ${signal}, shutting down.\n`);
    await server.close();
    process.exit(0);
  };

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

async function handleRunDaemon(args) {
  const options = parseServeOptions(args);
  const server = await serveMappings(options);
  await writeDaemonState({
    pid: process.pid,
    port: options.port,
    host: options.host
  });

  let stopping = false;
  const stop = async () => {
    if (stopping) {
      return;
    }

    stopping = true;
    await clearDaemonStateForCurrentProcess();
    await server.close();
    process.exit(0);
  };

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

async function handleStart(args) {
  const options = parseServeOptions(args);
  const cliPath = fileURLToPath(new URL("./cli.js", import.meta.url));
  const result = await startDaemon({
    ...options,
    cliPath
  });

  if (result.alreadyRunning) {
    process.stdout.write(
      `Background proxy already running on http://${result.state.host}:${result.state.port} (PID ${result.state.pid})\n`
    );
    return;
  }

  process.stdout.write(
    `Started background proxy on http://${result.state.host}:${result.state.port} (PID ${result.state.pid})\n`
  );
}

async function handleStop() {
  const result = await stopDaemon();

  if (!result.wasRunning) {
    process.stdout.write("Background proxy is not running.\n");
    return;
  }

  process.stdout.write(`Stopped background proxy (PID ${result.state.pid})\n`);
}

async function handleStatus() {
  const status = await getDaemonStatus();

  if (!status.running) {
    process.stdout.write("Background proxy is not running.\n");
    return;
  }

  process.stdout.write(
    `Background proxy is running on http://${status.state.host}:${status.state.port} (PID ${status.state.pid})\n`
  );
}

async function main() {
  const [command, ...args] = process.argv.slice(2);

  if (!command || command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "create") {
    await handleCreate(args);
    return;
  }

  if (command === "remove") {
    await handleRemove(args);
    return;
  }

  if (command === "list") {
    await handleList();
    return;
  }

  if (command === "start") {
    await handleStart(args);
    return;
  }

  if (command === "stop") {
    await handleStop();
    return;
  }

  if (command === "status") {
    await handleStatus();
    return;
  }

  if (command === "serve") {
    await handleServe(args);
    return;
  }

  if (command === "run-daemon") {
    await handleRunDaemon(args);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  fail(error.message);
});
