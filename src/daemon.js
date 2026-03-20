import { open } from "node:fs/promises";
import { spawn } from "node:child_process";
import {
  ensureRuntimeDir,
  getDaemonStateFilePath,
  getLogFilePath,
  loadDaemonState,
  removeDaemonState,
  saveDaemonState
} from "./config.js";

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "EPERM") {
      return true;
    }

    return false;
  }
}

async function sleep(ms) {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function getDaemonStatus() {
  const state = await loadDaemonState();

  if (!state || !Number.isInteger(state.pid)) {
    return {
      running: false,
      state: null
    };
  }

  if (!isProcessAlive(state.pid)) {
    await removeDaemonState();
    return {
      running: false,
      state: null
    };
  }

  return {
    running: true,
    state
  };
}

export async function writeDaemonState({ pid, port, host }) {
  await saveDaemonState({
    pid,
    port,
    host,
    startedAt: new Date().toISOString()
  });
}

export async function clearDaemonStateForCurrentProcess() {
  const state = await loadDaemonState();

  if (state?.pid === process.pid) {
    await removeDaemonState();
  }
}

export async function startDaemon({ port, host, cliPath }) {
  const status = await getDaemonStatus();

  if (status.running) {
    return {
      started: false,
      alreadyRunning: true,
      state: status.state
    };
  }

  await ensureRuntimeDir();
  const logHandle = await open(getLogFilePath(), "a");

  try {
    const child = spawn(process.execPath, [cliPath, "run-daemon", "--port", String(port), "--host", host], {
      detached: true,
      stdio: ["ignore", logHandle.fd, logHandle.fd],
      env: {
        ...process.env
      }
    });

    child.unref();

    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (child.exitCode !== null) {
        break;
      }

      const nextStatus = await getDaemonStatus();

      if (nextStatus.running && nextStatus.state?.pid === child.pid) {
        return {
          started: true,
          alreadyRunning: false,
          state: nextStatus.state
        };
      }

      await sleep(100);
    }

    const nextStatus = await getDaemonStatus();

    if (nextStatus.running && nextStatus.state?.pid === child.pid) {
      return {
        started: true,
        alreadyRunning: false,
        state: nextStatus.state
      };
    }

    throw new Error(`Failed to start background proxy. Check logs at ${getLogFilePath()}.`);
  } finally {
    await logHandle.close();
  }
}

export async function stopDaemon() {
  const status = await getDaemonStatus();

  if (!status.running) {
    return {
      stopped: false,
      wasRunning: false,
      state: null
    };
  }

  process.kill(status.state.pid, "SIGTERM");

  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (!isProcessAlive(status.state.pid)) {
      await removeDaemonState();
      return {
        stopped: true,
        wasRunning: true,
        state: status.state
      };
    }

    await sleep(100);
  }

  throw new Error(`Timed out stopping background proxy with PID ${status.state.pid}.`);
}
