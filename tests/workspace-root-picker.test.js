const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function fixture(input, stat = { kind: "directory", path: "C:\\work" }) {
  const source = fs.readFileSync(path.join(__dirname, "../src/bridge.js"), "utf8");
  const start = source.indexOf("  let workspaceRootPickerPending = false;");
  const end = source.indexOf("  const realMethods = new Set([", start);
  // Execute the production handler, not a second implementation of its rules.
  assert.ok(start >= 0 && end > start);
  const replies = [], alerts = [], calls = [];
  const context = vm.createContext({
    window: { prompt: () => input, alert: text => alerts.push(text) },
    reply: message => replies.push(message),
    localFileRequest: async (...args) => {
      calls.push(args);
      if (stat instanceof Error) throw stat;
      return stat;
    }
  });
  vm.runInContext(`${source.slice(start, end)}\nthis.choose = chooseWorkspaceRoot;`, context);
  return { choose: context.choose, replies, alerts, calls };
}

test("picker returns the verified backend path through the official event", async () => {
  const f = fixture('  "C:\\work"  ');
  await f.choose({});
  assert.deepEqual(f.calls, [["stat", "C:\\work"]]);
  assert.equal(f.replies[0].type, "workspace-root-option-picked");
  assert.equal(f.replies[0].root, "C:\\work");
});

test("cancel and empty input do not access the filesystem", async () => {
  for (const input of [null, "", "   "]) {
    const f = fixture(input);
    await f.choose({});
    assert.equal(f.calls.length, 0);
    assert.equal(f.replies[0].type, "workspace-root-option-add-canceled");
  }
});

test("relative paths, files, missing directories and remote hosts never add sources", async () => {
  const fixtures = [fixture("relative"), fixture("C:\\file.txt", { kind: "file" }),
    fixture("C:\\missing", new Error("not found")), fixture("C:\\work")];
  for (const [index, f] of fixtures.entries()) {
    await f.choose(index === 3 ? { hostId: "remote" } : {});
    assert.equal(f.alerts.length, 1);
    assert.equal(f.replies[0].type, "workspace-root-option-add-canceled");
  }
});

test("UNC and POSIX absolute paths reach backend validation", async () => {
  for (const root of ["\\\\server\\share", "/srv/work"]) {
    const f = fixture(root, { kind: "directory", path: root });
    await f.choose({ hostId: "local" });
    assert.equal(f.replies[0].root, root);
  }
});
