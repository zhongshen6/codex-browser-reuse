const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const http = require("node:http");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createCliReloadController, createCliReloadHandler, stopCliProcess } = require("../src/cli-runtime-reload");
const { createReloadClient } = require("../extensions/plugins/reload-configuration/runtime");

test("reload stops the old worker before startup and serializes concurrent callers", async () => {
  const calls = [];
  let finishStop;
  const previous = { pid: 123 };
  const controller = createCliReloadController({
    getProcess: () => previous,
    reset: () => calls.push("reset"),
    stop: child => { assert.equal(child, previous); calls.push("stop"); return new Promise(resolve => { finishStop = resolve; }); },
    start: async () => calls.push("start")
  });
  const initial = controller.snapshot();
  const first = controller.reload();
  assert.equal(controller.reload(), first);
  assert.equal(controller.snapshot().phase, "reloading");
  assert.throws(() => controller.assertAvailable(), /reloading/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["reset", "stop"]);
  finishStop();
  const result = await first;
  assert.deepEqual(calls, ["reset", "stop", "start"]);
  assert.notEqual(result.generation, initial.generation);
  assert.equal(result.phase, "ready");
  assert.doesNotThrow(() => controller.assertAvailable());
  // Delayed resume retries from the previous worker cannot reattach old sessions.
  assert.throws(() => controller.assertAvailable(initial.generation), /worker changed/);
  assert.doesNotThrow(() => controller.assertAvailable(result.generation));
});

test("failed shutdown never starts another writer and retry can recover", async () => {
  let fails = true;
  let starts = 0;
  const controller = createCliReloadController({ getProcess: () => ({}), reset: () => {},
    stop: async () => { if (fails) throw new Error("still alive"); }, start: async () => { starts++; } });
  const initial = controller.snapshot().generation;
  await assert.rejects(controller.reload(), /still alive/);
  assert.equal(starts, 0);
  assert.equal(controller.snapshot().generation, initial);
  assert.equal(controller.snapshot().phase, "error");
  assert.throws(() => controller.assertAvailable(), /still alive/);
  fails = false;
  assert.equal((await controller.reload()).phase, "ready");
  assert.equal(starts, 1);
});

test("startup error does not announce success and a subsequent reload retries startup", async () => {
  let fails = true;
  const controller = createCliReloadController({ getProcess: () => null, reset: () => {},
    start: async () => { if (fails) throw new Error("invalid configuration"); } });
  const initial = controller.snapshot().generation;
  await assert.rejects(controller.reload(), /invalid configuration/);
  assert.equal(controller.snapshot().generation, initial);
  fails = false;
  assert.notEqual((await controller.reload()).generation, initial);
});

test("real stdio child receives EOF and exits before replacement", async t => {
  // An independent child exercises actual pipe/close behavior without touching Codex.
  const child = spawn(process.execPath, ["-e", "process.stdin.resume();process.stdout.write('ready');process.stdin.on('end',()=>process.exit(0))"],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  await once(child.stdout, "data");
  await stopCliProcess(child);
  assert.equal(child.exitCode, 0);
});

test("stuck workers use only their owned process ID and fail if shutdown is unconfirmed", async () => {
  const child = new EventEmitter();
  Object.assign(child, { pid: 456, exitCode: null, signalCode: null, stdin: { end() {} } });
  let killed;
  await stopCliProcess(child, { platform: "win32", graceMs: 1, killMs: 50,
    killTree: async pid => { killed = pid; child.exitCode = 1; child.emit("close"); } });
  assert.equal(killed, 456);
  child.exitCode = null;
  await assert.rejects(stopCliProcess(child, { platform: "win32", graceMs: 1, killMs: 5,
    killTree: async () => {} }), /did not exit/);
});

test("reload endpoint rejects unguarded requests and uses the mounted client with CSRF", async t => {
  let starts = 0;
  let enabled = true;
  let canReload = true;
  const controller = createCliReloadController({ getProcess: () => null, reset: () => {}, start: async () => { starts++; } });
  const handler = createCliReloadHandler({ controller, enabled: () => enabled, canReload: () => canReload });
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, "http://test").pathname.replace(/^\/codex/, "");
    handler(request, response, pathname);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `${base}/codex/__bridge/cli/reload`;
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url, { method: "POST" })).status, 403);
  let headers;
  const client = createReloadClient({ __codexBrowserBasePath: "/codex/", __codexBrowserCsrfToken: "test-csrf",
    fetch: (input, options) => { headers = options.headers; return fetch(base + input, options); } });
  const result = await client();
  assert.equal(result.phase, "ready");
  assert.equal(starts, 1);
  assert.equal(headers["x-codex-csrf"], "test-csrf");
  canReload = false;
  await assert.rejects(client(), /BACKEND_CONTROL_PENDING/);
  enabled = false;
  await assert.rejects(client(), /CLI_RELOAD_DISABLED/);
  assert.equal(starts, 1);
});
