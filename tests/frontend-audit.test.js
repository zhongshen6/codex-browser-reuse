const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const createAudit = require("../src/frontend-audit");
const diagnostics = require("../src/bridge-diagnostics");

const fixture = () => createAudit({
  location: new URL("http://localhost/codex/local/example"),
  Request,
  __codexBridgeDiagnostics: diagnostics
});

test("missing host capabilities stay missing and working RPC calls keep their identity", () => {
  const audit = fixture();
  // An RPC call can be lazy and disposable rather than a native promise.
  const result = { then() { assert.fail("Audit must not consume RPC results"); } };
  const settings = { read() { assert.equal(this, settings); return result; } };
  const services = audit.watchServices({ settings });
  assert.equal(services.workspaceFiles, undefined);
  assert.equal(services.settings.inspect, undefined);
  assert.equal("inspect" in services.settings, false);
  assert.equal(services.settings.read, services.settings.read);
  assert.equal(services.settings.read("a"), result);
  assert.deepEqual(audit.snapshot().issues.map(({ key, count }) => [key, count]), [
    ["workspaceFiles", 1], ["settings.inspect", 2]
  ]);
});

test("expected capability probes stay available without hiding actual failures", () => {
  const warnings = [];
  const root = {
    console: { warn: (...args) => warnings.push(args) },
    __codexBrowserDisableAutomationsRuntime: {},
    __codexBrowserDisableAgentImportRuntime: {}
  };
  const audit = createAudit(root);
  const services = audit.watchServices({ browserHost: {} });
  assert.equal(services.browserHost.open, undefined);
  assert.equal(services.workspaceSearch, undefined);
  assert.equal(services.browserHostIntegration, undefined);
  assert.equal(services.automations, undefined);
  assert.equal(services.externalAgentImport, undefined);
  assert.equal(services.tabDragPreview, undefined);
  assert.equal(services.nativeApplications, undefined);
  assert.equal(services.nodeReplExecutions, undefined);
  assert.equal(services.hostedThreadFiles, undefined);
  assert.equal(services.histogramCollector, undefined);
  audit.reportError("host-access", "browserHost.open", new Error("unexpected failure"));

  const { issues, ignoredIssues, events, counts } = audit.snapshot();
  assert.deepEqual(issues.map(({ key, outcome }) => [key, outcome]), [
    ["workspaceSearch", "missing"], ["browserHostIntegration", "missing"], ["browserHost.open", "error"]
  ]);
  assert.deepEqual(ignoredIssues.map(({ key, reason }) => [key, reason]), [
    ["browserHost.open", "native-browser"],
    ["automations", "automations-disabled"],
    ["externalAgentImport", "agent-import-disabled"],
    ["tabDragPreview", "desktop-shell"],
    ["nativeApplications", "desktop-shell"],
    ["nodeReplExecutions", "desktop-shell"],
    ["hostedThreadFiles", "cloud-execution"],
    ["histogramCollector", "desktop-telemetry"]
  ]);
  assert.equal(counts["host-access browserHost.open missing"], 1);
  assert.ok(events.some(({ key, outcome }) => key === "automations" && outcome === "missing"));
  assert.equal(warnings.length, 3);

  // Turning off an extension makes its missing capability visible again.
  delete root.__codexBrowserDisableAutomationsRuntime;
  assert.ok(audit.snapshot().issues.some(({ key }) => key === "automations"));
  assert.ok(audit.snapshot().ignoredIssues.some(({ key }) => key === "externalAgentImport"));
});

test("documented host gaps have reasons while new gaps and actual errors stay visible", () => {
  const audit = fixture();
  const notes = readFileSync(join(__dirname, "../docs/testing/frontend-host-audit-2026-12-04.md"), "utf8");
  const baseline = notes.slice(notes.indexOf("## 12"));
  const entries = [...baseline.matchAll(/^\| `([^|]+)` \| ([^|]+) \| ([^|]+) \|$/gm)];
  assert.equal(entries.length, 38);
  // Every reviewed omission must keep a diagnostic reason. The three
  // implemented services must still raise a warning if they disappear.
  const implemented = new Set(["commentAttachments", "modelReviewComments", "workspaceFiles.saveText"]);
  for (const [, key, , reason] of entries) {
    assert.ok(reason.trim(), key);
    audit.record("host-access", key, "missing");
  }
  for (const key of ["appServerLifecycle.newMethod", "accessInputs.newMethod", "newService"]) {
    audit.record("host-access", key, "missing");
  }
  audit.reportError("host-access", "appServerLifecycle", new Error("actual failure"));

  const result = audit.snapshot();
  assert.equal(result.ignoredIssues.length, 38 - implemented.size);
  for (const issue of result.ignoredIssues) assert.ok(issue.reason, issue.key);
  assert.deepEqual(new Set(result.issues.filter(issue => issue.outcome === "missing").map(issue => issue.key)),
    new Set([...implemented, "appServerLifecycle.newMethod", "accessInputs.newMethod", "newService"]));
  assert.ok(result.issues.some(issue => issue.key === "appServerLifecycle" && issue.outcome === "error"));
  assert.ok(result.events.some(issue => issue.key === "appServerLifecycle" && issue.outcome === "missing"));
});

test("host results log pagination and rejections without retaining request payloads", async () => {
  const audit = fixture();
  const error = new Error("token=example-secret");
  const services = audit.watchHostHandlers({
    threads: {
      list: async () => ({ data: [{ input: "private prompt" }], nextCursor: "private cursor" }),
      write: async () => { throw error; }
    }
  });
  assert.equal((await services.threads.list()).nextCursor, "private cursor");
  await assert.rejects(services.threads.write("private input"), value => value === error);
  const snapshot = audit.snapshot();
  const events = snapshot.events;
  const page = events.find(event => event.key === "threads.list" && event.outcome === "returned");
  assert.deepEqual(page.result, { type: "object", fieldCount: 2, fields: ["data", "nextCursor"],
    rows: 1, hasNextPage: true });
  assert.equal(page.trace, events[0].trace);
  assert.doesNotMatch(JSON.stringify(snapshot), /private |example-secret/);
});

test("HTTP failures remain visible after repeated successful polling", async () => {
  const audit = fixture();
  const response = new Response(null, { status: 404 });
  assert.equal(await audit.watchFetch("/codex/__bridge/local-image?path=private", "GET",
    async () => response), response);
  for (let i = 0; i < 2200; i++) audit.record("http", "poll", "returned");
  const { events, issues } = audit.snapshot();
  assert.equal(events.length, 2000);
  assert.equal(issues[0].key, "/__bridge/local-image");
  assert.equal(issues[0].status, 404);
});
