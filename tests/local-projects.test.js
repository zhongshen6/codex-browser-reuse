const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLocalProjects } = require("../src/local-projects");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-local-projects-"));
  const statePath = path.join(root, ".codex-global-state.json");
  const source = path.join(root, "source");
  fs.mkdirSync(source);
  const store = createLocalProjects({ filePath: statePath, defaultWorkspaceRoot: path.join(root, "projects") });
  return { root, source, store };
}

test("local project creation persists roots, order, selection, and survives a new store", () => {
  const f = fixture();
  try {
    const created = f.store.dispatch("createLocal", {
      name: "归档", sources: [f.source], setActive: true
    });
    assert.equal(created.result.rootPaths[0], fs.realpathSync(f.source));
    assert.equal(created.snapshot.projects[0].name, "归档");
    assert.deepEqual(created.snapshot.selectedProject, {
      type: "local", projectId: created.result.projectId
    });
    const reopened = createLocalProjects({ filePath: path.join(f.root, ".codex-global-state.json") });
    assert.equal(reopened.snapshot().projects[0].id, created.result.projectId);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("project editing and ordering preserve unrelated state", () => {
  const f = fixture();
  try {
    const first = f.store.dispatch("createLocal", { name: "one", sources: [f.source] });
    const secondRoot = path.join(f.root, "second");
    fs.mkdirSync(secondRoot);
    const second = f.store.dispatch("createLocal", { name: "two", sources: [secondRoot] });
    const edited = f.store.dispatch("renameLocal", { projectId: first.result.projectId, name: "renamed" });
    assert.equal(edited.result, true);
    f.store.dispatch("setProjectOrder", { projectIds: [first.result.projectId, second.result.projectId] });
    assert.deepEqual(f.store.snapshot().projectOrder, [first.result.projectId, second.result.projectId]);
    const raw = JSON.parse(fs.readFileSync(path.join(f.root, ".codex-global-state.json"), "utf8"));
    assert.equal(raw["local-projects"][first.result.projectId].name, "renamed");
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("invalid project roots fail before writing state", () => {
  const f = fixture();
  try {
    assert.throws(() => f.store.dispatch("createLocal", { name: "bad", sources: [path.join(f.root, "missing")] }),
      /ENOENT|no such file|path/i);
    assert.equal(fs.existsSync(path.join(f.root, ".codex-global-state.json")), false);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});
