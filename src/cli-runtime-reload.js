const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const ENDPOINT = "/__bridge/cli/reload";

function stopCliProcess(child, { graceMs = 5000, killMs = 5000, platform = process.platform,
  killTree = (pid) => execFileAsync("taskkill.exe", ["/PID", String(pid), "/T", "/F"],
    { windowsHide: true }) } = {}) {
  if (!child?.pid || child.exitCode !== null || child.signalCode != null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer;
    const finish = error => {
      clearTimeout(timer);
      child.off("close", closed);
      if (error) reject(error); else resolve();
    };
    const closed = () => finish();
    child.once("close", closed);
    // EOF uses the app-server's shutdown path, including its session/MCP cleanup.
    // A stuck worker must be gone before a replacement can write the same history.
    timer = setTimeout(async () => {
      timer = setTimeout(() => finish(new Error("CLI did not exit after shutdown")), killMs);
      try {
        if (platform === "win32") await killTree(child.pid);
        else child.kill("SIGKILL");
      } catch (error) {
        if (child.exitCode !== null || child.signalCode != null) finish();
        else finish(error);
      }
    }, graceMs);
    try { child.stdin?.end(); }
    catch (error) { finish(error); }
  });
}

function createCliReloadController({ getProcess, start, reset, stop = stopCliProcess }) {
  let generation = randomUUID();
  let phase = "ready";
  let error = null;
  let pending = null;
  const snapshot = () => ({ generation, phase, error });
  return {
    snapshot,
    assertAvailable(expectedGeneration) {
      if (phase !== "ready") {
        const failure = new Error(phase === "reloading" ? "CLI configuration is reloading" : error);
        failure.code = "CLI_RUNTIME_UNAVAILABLE";
        throw failure;
      }
      if (expectedGeneration && expectedGeneration !== generation) {
        const failure = new Error("CLI worker changed; reopen the conversation");
        failure.code = "CLI_RUNTIME_CHANGED";
        throw failure;
      }
    },
    reload() {
      // One operation owns all sessions across every browser tab and device.
      if (pending) return pending;
      phase = "reloading";
      error = null;
      const previous = getProcess();
      pending = Promise.resolve().then(async () => {
        await reset();
        await stop(previous);
        // Reuse startup rather than reproducing auth, model and MCP cache rules.
        await start();
        generation = randomUUID();
        phase = "ready";
        return snapshot();
      }).catch(failure => {
        phase = "error";
        error = String(failure?.message || failure);
        throw failure;
      }).finally(() => { pending = null; });
      return pending;
    }
  };
}

function createCliReloadHandler({ controller, enabled = () => true, canReload = () => true }) {
  // Authentication and CSRF checks in the server still precede this handler.
  return async (request, response, pathname) => {
    if (pathname !== ENDPOINT) return false;
    const send = (status, data, headers = {}) => {
      if (response.destroyed) return;
      response.writeHead(status, { "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store", ...headers });
      response.end(JSON.stringify(data));
    };
    if (!enabled()) { send(404, { error: "CLI_RELOAD_DISABLED" }); return true; }
    if (request.method !== "POST") {
      send(405, { error: "METHOD_NOT_ALLOWED" }, { allow: "POST" }); return true;
    }
    // Fixed action only; browsers cannot supply commands, paths, or process IDs.
    if (request.headers["x-codex-cli-reload"] !== "1" ||
        (request.headers["content-type"] || "").split(";")[0].trim() !== "application/json") {
      send(403, { error: "INVALID_RELOAD_REQUEST" }); return true;
    }
    request.resume();
    if (!canReload()) { send(409, { error: "BACKEND_CONTROL_PENDING" }); return true; }
    try { send(200, { runtime: await controller.reload() }); }
    catch (error) { send(500, { error: String(error.message), runtime: controller.snapshot() }); }
    return true;
  };
}

module.exports = { stopCliProcess, createCliReloadController, createCliReloadHandler };
