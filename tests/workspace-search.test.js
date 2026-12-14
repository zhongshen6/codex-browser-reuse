const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { workspaceSearch } = require("../src/workspace-search");

const executable = process.env.CODEX_TEST_RIPGREP || "rg";
const available = spawnSync(executable, ["--version"], { windowsHide: true }).status === 0;

test("workspace search streams matches with UTF-16 ranges and recent files", { skip: !available }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-search-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.writeFileSync(path.join(root, "node_modules", "hidden.txt"), "needle");
  fs.writeFileSync(path.join(root, "sample.txt"), "\u4f60\u597d needle\n");
  fs.writeFileSync(path.join(root, "excluded.md"), "needle\n");

  async function search(operation, params, signal = new AbortController().signal) {
    const records = workspaceSearch({ executable, resolvePath: value => value,
      operation, params: { hostId: "local", roots: [root], ...params }, signal });
    return Array.fromAsync(records);
  }

  const [match, done] = await search("search", { query: "needle", fileMask: "*.txt" });
  assert.equal(match.type, "match");
  assert.equal(match.match.relativePath, "sample.txt");
  assert.equal(match.match.column, 4);
  assert.deepEqual(match.match.matchRanges, [{ start: 3, end: 9 }]);
  assert.deepEqual(done, { type: "done", limited: false });
  assert.deepEqual(await search("search", { query: "needle", fileMask: "*[a" }),
    [{ type: "error", code: "invalid-file-mask" }]);
  const [recent] = await search("recentFiles");
  assert.equal(recent.type, "files");
  assert.deepEqual(recent.files.map(file => path.basename(file.path)).sort(), ["excluded.md", "sample.txt"]);

  // A canceled request must end without pretending it finished successfully.
  const controller = new AbortController();
  const stream = workspaceSearch({ executable, resolvePath: value => value, operation: "search",
    params: { hostId: "local", roots: [root], query: "needle" }, signal: controller.signal });
  assert.equal((await stream.next()).value.type, "match");
  controller.abort();
  assert.equal((await stream.next()).done, true);
});
