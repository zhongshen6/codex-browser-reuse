const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { createCliReloadController, stopCliProcess } = require("../src/cli-runtime-reload");

// Opt-in test: real CLI, isolated state, fake credentials, and no model requests.
test("CLI replacement refreshes catalog and MCP code and unloads all threads", {
  skip: !process.env.CODEX_RELOAD_TEST_BIN, timeout: 60000
}, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-cli-reload-"));
  const catalog = path.join(directory, "models.json");
  const mcpFile = path.join(directory, "probe.cjs");
  const mcpPidFile = path.join(directory, "mcp-pids.txt");
  // Use a small standard model entry so the test needs no private model catalog.
  const model = {
    slug: "reload-probe", display_name: "Before reload", description: "Local test",
    default_reasoning_level: "medium", supported_reasoning_levels: [{ effort: "medium", description: "Test" }],
    shell_type: "shell_command", visibility: "list", supported_in_api: true, priority: 0,
    base_instructions: "Local test", supports_reasoning_summaries: false, support_verbosity: false,
    truncation_policy: { mode: "tokens", limit: 10000 }, input_modalities: ["text"],
    supports_parallel_tool_calls: false, context_window: 100000, experimental_supported_tools: []
  };
  fs.writeFileSync(catalog, JSON.stringify({ models: [model] }));
  const writeMcp = revision => fs.writeFileSync(mcpFile, `
    const fs = require('node:fs');
    fs.appendFileSync(${JSON.stringify(mcpPidFile)}, process.pid + '\\n');
    const lines = require('node:readline').createInterface({ input: process.stdin });
    lines.on('line', line => {
      const request = JSON.parse(line);
      if (request.id == null) return;
      const result = request.method === 'initialize'
        ? { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'reload-probe', version: '${revision}' } }
        : request.method === 'tools/list'
          ? { tools: [{ name: 'probe_${revision}', description: 'Local test', inputSchema: { type: 'object', properties: {} } }] }
          : { content: [{ type: 'text', text: '${revision}' }] };
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n');
    });
  `);
  writeMcp("v1");
  const literal = value => `'${value.replaceAll("'", "''")}'`;
  fs.writeFileSync(path.join(directory, "config.toml"), [
    "model = 'reload-probe'", "cli_auth_credentials_store = 'file'",
    `model_catalog_json = ${literal(catalog)}`,
    "[features]", "mcp_2026_07_28 = false", "mcp_connection_sharing = false",
    "[mcp_servers.reload_probe]", `command = ${literal(process.execPath)}`, `args = [${literal(mcpFile)}]`
  ].join("\n"));
  fs.writeFileSync(path.join(directory, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "sk-local-fixture-not-real" }));
  const configBefore = fs.readFileSync(path.join(directory, "config.toml"), "utf8");
  let child;
  let sequence = 0;
  let stderr = "";
  const pending = new Map();
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out: ${stderr.slice(-1500)}`)); }, 12000);
    pending.set(id, { resolve: result => { clearTimeout(timer); resolve(result); },
      reject: error => { clearTimeout(timer); reject(error); } });
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
  async function start() {
    const env = { ...process.env, CODEX_HOME: directory };
    // Never inherit an environment credential or call the user's provider.
    for (const key of ["CODEX_API_KEY", "OPENAI_API_KEY", "CODEX_ACCESS_TOKEN"]) delete env[key];
    child = spawn(process.env.CODEX_RELOAD_TEST_BIN, ["app-server", "--listen", "stdio://"], {
      cwd: directory, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
    });
    child.stderr.on("data", data => { stderr = (stderr + data).slice(-4000); });
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", line => {
      const message = JSON.parse(line);
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
      else entry.resolve(message.result);
    });
    child.on("error", error => { for (const entry of pending.values()) entry.reject(error); pending.clear(); });
    await request("initialize", { clientInfo: { name: "reload-test", version: "1.0.0" }, capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n");
  }
  t.after(async () => {
    for (const entry of pending.values()) entry.reject(new Error("test finished"));
    pending.clear();
    await stopCliProcess(child);
    // Windows can release SQLite/MCP handles shortly after the CLI close event.
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  async function tools() {
    // Initialization is asynchronous; wait for the probe's advertised tool.
    const deadline = Date.now() + 10000;
    let result;
    do {
      result = await request("mcpServerStatus/list", {});
      if (JSON.stringify(result).includes("probe_v")) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    throw new Error(`MCP did not initialize: ${JSON.stringify(result)} ${stderr.slice(-1000)}`);
  }
  await start();
  const before = child.pid;
  assert.equal((await request("model/list")).data.find(m => m.model === "reload-probe").displayName, "Before reload");
  await request("thread/start", { cwd: directory, ephemeral: true });
  assert.ok((await request("thread/loaded/list")).data.length > 0);
  assert.match(JSON.stringify(await tools()), /probe_v1/);
  const oldMcpPid = Number(fs.readFileSync(mcpPidFile, "utf8").trim().split("\n")[0]);
  fs.writeFileSync(catalog, JSON.stringify({ models: [{ ...model, display_name: "After reload" }] }));
  writeMcp("v2");
  // Reading the old worker again demonstrates why a cache-only UI refresh is insufficient.
  assert.equal((await request("model/list")).data.find(m => m.model === "reload-probe").displayName, "Before reload");
  const controller = createCliReloadController({ getProcess: () => child, start, reset() {
    for (const entry of pending.values()) entry.reject(new Error("reload"));
    pending.clear();
  } });
  await controller.reload();
  assert.notEqual(child.pid, before);
  assert.deepEqual((await request("thread/loaded/list")).data, []);
  assert.equal((await request("model/list")).data.find(m => m.model === "reload-probe").displayName, "After reload");
  await request("thread/start", { cwd: directory, ephemeral: true });
  assert.match(JSON.stringify(await tools()), /probe_v2/);
  // The previous MCP worker must not survive and keep stale code running.
  assert.throws(() => process.kill(oldMcpPid, 0));
  assert.equal(fs.readFileSync(path.join(directory, "config.toml"), "utf8"), configBefore);
  t.diagnostic("Same test parent; different CLI PID; old MCP exited; model and MCP v2 loaded; no configuration edits by reload.");
});
