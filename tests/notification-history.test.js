const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pruneThreadNotifications } = require("../src/notification-history");

function event(seq, method, params) {
  return { seq, message: { method, params } };
}

test("revert removes the old thread stream while retaining unrelated notifications and cursors", () => {
  const entries = [
    event(1, "thread/started", { thread: { id: "edited" } }),
    event(2, "turn/started", { threadId: "edited", turn: { id: "old-1" } }),
    event(3, "item/agentMessage/delta", { threadId: "other", delta: "edited" }),
    event(4, "codex/event/agent_message", { conversationId: "edited" }),
    event(5, "skills/changed", {}),
    event(6, "turn/completed", { threadId: "edited", turn: { id: "old-2" } })
  ];
  assert.equal(pruneThreadNotifications(entries, "edited"), 4);
  assert.deepEqual(entries.map(entry => entry.seq), [3, 5]);
  // Fresh replacement turns remain replayable and sequence numbers never reset.
  entries.push(event(7, "thread/reverted", { threadId: "edited" }));
  entries.push(event(8, "turn/started", { threadId: "edited", turn: { id: "new" } }));
  assert.deepEqual(entries.filter(entry => entry.seq > 5).map(entry => entry.seq), [7, 8]);
});

test("missing identities never erase the shared notification ring", () => {
  const entries = [event(1, "skills/changed", {}), event(2, "warning", { threadId: "keep" })];
  for (const id of [null, undefined, "", 123]) {
    assert.equal(pruneThreadNotifications(entries, id), 0);
    assert.equal(entries.length, 2);
  }
});

test("only successful CLI history mutations clear replay in the actual response handler", () => {
  // Exercise the production hook without starting a second backend or touching
  // the user's conversations, configuration, desktop notifier or CLI process.
  const source = fs.readFileSync(path.join(__dirname, "..", "src/server.js"), "utf8");
  const start = source.indexOf("function enrichAppServerResponse(");
  const end = source.indexOf("function startAppServer(", start);
  assert.ok(start >= 0 && end > start);
  for (const method of ["thread/revert", "thread/rollback", "thread/read"]) {
    for (const failed of [false, true]) {
      const notifications = [event(1, "turn/completed", { threadId: "edited" })];
      const context = vm.createContext({
        pruneThreadNotifications, notifications, projectState: {},
        threadProjectStore: { read: () => ({}) },
        desktopNotifier: { rememberThread() {} }, enrichThread: value => value
      });
      vm.runInContext(source.slice(start, end), context);
      context.enrichAppServerResponse(method, failed
        ? { error: { message: "CLI refused" } }
        : { result: { thread: { id: "edited" } } });
      assert.equal(notifications.length, !failed && method !== "thread/read" ? 0 : 1,
        `${method} failed=${failed}`);
    }
  }
});

test("external revert notifications clear the old stream before being queued", () => {
  // Keep the external-client path covered alongside local RPC completion.
  const source = fs.readFileSync(path.join(__dirname, "..", "src/server.js"), "utf8");
  const start = source.indexOf('if (message.method === "thread/reverted")');
  const end = source.indexOf("desktopNotifier.onEvent(message)", start);
  assert.ok(start >= 0 && end > start);
  const notifications = [event(1, "turn/started", { threadId: "edited" })];
  vm.runInNewContext(source.slice(start, end), {
    notifications, pruneThreadNotifications,
    message: { method: "thread/reverted", params: { threadId: "edited" } }
  });
  assert.equal(notifications.length, 0);
});
