const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const project = path.resolve(__dirname, "..");
const { PACKAGED_FRONTEND_ROOT } = require("../src/frontend-assets");
// Preserve server-relative module resolution while simulating a moved __dirname.
const serverRequire = createRequire(path.join(project, "src", "server.js"));
const serverSource = fs.readFileSync(path.join(project, "src", "server.js"), "utf8");
const bootstrapEnd = serverSource.indexOf("const mime =");
assert.ok(bootstrapEnd > 0, "Server bootstrap boundary changed");

function bootstrap(directory, env = {}) {
  // Evaluate only path declarations: no HTTP listener, CLI, or real state writes.
  const context = vm.createContext({
    __dirname: path.join(directory, "src"), require: serverRequire,
    process: { env, platform: "win32" }, console
  });
  return vm.runInContext(
    serverSource.slice(0, bootstrapEnd) +
      "\n({ root, workspaceRoot, extensionsRoot, extensionsConfigPath, codexHome, codexExe })",
    context
  );
}

test("project-owned paths follow relocation rather than the caller working directory", () => {
  // Neither location needs to exist: path resolution must not depend on contents.
  for (const directory of [
    path.join(os.tmpdir(), "codex-relocated"),
    path.join(os.tmpdir(), "folder with spaces", "codex-relocated")
  ]) {
    const state = bootstrap(directory);
    assert.equal(state.workspaceRoot, path.resolve(directory));
    assert.equal(state.root, path.join(directory, PACKAGED_FRONTEND_ROOT));
    assert.equal(state.extensionsConfigPath, path.join(directory, "extensions", "config.json"));
    assert.notEqual(state.workspaceRoot, process.cwd());
  }
});

test("machine-level CLI and user state overrides survive relocation", () => {
  // Relocating the bridge must never relocate account credentials or sessions.
  const externalRoot = fs.mkdtempSync(path.join(os.tmpdir(), "codex-external-cli-"));
  const externalCli = path.join(externalRoot, "codex.exe");
  fs.writeFileSync(externalCli, "");
  const env = {
    CODEX_HOME: path.join(os.tmpdir(), "external-codex-home"),
    CODEX_BIN: externalCli
  };
  try {
    const state = bootstrap(path.join(os.tmpdir(), "moved-bridge"), env);
    assert.equal(state.codexHome, env.CODEX_HOME);
    assert.equal(state.codexExe, env.CODEX_BIN);
  } finally {
    fs.rmSync(externalRoot, { recursive: true, force: true });
  }
});

test("authenticated path resolution accepts arbitrary absolute locations", () => {
  const start = serverSource.indexOf("function resolveLocalPath(");
  const end = serverSource.indexOf("function execFileAsync(", start);
  assert.ok(start >= 0 && end > start, "Path resolver boundary changed");
  const context = vm.createContext({ fs, path, os });
  const resolver = vm.runInContext(
    `${serverSource.slice(start, end)}\nresolveLocalPath`,
    context
  );
  const externalRoot = fs.mkdtempSync(path.join(os.tmpdir(), "codex-arbitrary-path-"));
  const externalFile = path.join(externalRoot, "outside-workspace.txt");
  fs.writeFileSync(externalFile, "test");
  try {
    assert.equal(resolver(externalFile, { mustExist: true }), fs.realpathSync(externalFile));
    assert.throws(() => resolver("relative.txt"), /absolute path is required/);
  } finally {
    fs.rmSync(externalRoot, { recursive: true, force: true });
  }
});

test("packaged renderer and extension assets are contained in the project", () => {
  // Check actual deployment files, not only declarations in the source.
  const state = bootstrap(project);
  assert.ok(fs.existsSync(path.join(state.root, "index.html")));
  assert.ok(fs.existsSync(state.extensionsConfigPath));
  assert.ok(fs.existsSync(path.join(state.extensionsRoot, "themes", "nahida", "runtime.js")));
});
