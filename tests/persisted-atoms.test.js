const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../src/bridge.js"), "utf8");
const draftKey = "composer-prompt-drafts-v2";
const stateKey = "unread-thread-ids-by-host-v1";

function fixture(initial = {}) {
  let persisted = JSON.stringify(initial);
  const listeners = {};
  const published = [];
  // Run the real browser bridge against a storage snapshot shared by tabs.
  const context = {
    localStorage: { getItem: () => persisted, setItem: (_key, value) => { persisted = value; } },
    window: { addEventListener: (type, listener) => { listeners[type] = listener; } },
    document: { querySelector: () => true },
    notify: (method, params) => published.push({ method, ...params }),
    TextEncoder
  };
  const start = source.indexOf("  const persistedAtomStorageKey =");
  const end = source.indexOf("  function readPersistedGlobalState", start);
  const bridge = vm.runInNewContext(source.slice(start, end) +
    "\n({readPersistedAtoms, updatePersistedAtom, setThreadUnread})", context);
  return { ...bridge, published,
    changeInPeer(state) {
      const oldValue = persisted;
      persisted = JSON.stringify(state);
      listeners.storage({ key: "codex-browser-persisted-atoms", oldValue, newValue: persisted });
    },
    read: () => JSON.parse(persisted)
  };
}

test("legacy draft envelopes recover the last write and future operations preserve other drafts", () => {
  const historyKey = "composer-prompt-drafts-v1";
  const bridge = fixture({ [historyKey]: { first: "older draft" }, [draftKey]: {
    legacyStorageKey: historyKey, entries: { second: { value: "recovered draft" } }
  } });
  bridge.updatePersistedAtom({ key: draftKey, recordUpdate: { entries: { third: { value: "new draft" } } } });
  assert.deepEqual(bridge.read()[draftKey], { first: "older draft", second: "recovered draft", third: "new draft" });
  bridge.updatePersistedAtom({ key: draftKey, recordUpdate: { entries: { second: null } } });
  assert.deepEqual(bridge.read()[draftKey], { first: "older draft", third: "new draft" });
});

test("record updates respect conditional writes and remove stale entries", () => {
  const bridge = fixture({ record: { kept: { time: 5 }, expired: 1, removed: "before" },
    other: { guard: { a: 1, b: 2 } } });
  bridge.updatePersistedAtom({ key: "record", recordUpdate: { timestampField: "time", minNumericValue: 2, entries: {
    kept: { value: { time: 3 } },
    absent: { updateOnly: true, value: 4 },
    removed: { value: 4, deleteIfRecordEntryMatches: { recordKey: "other", entryKey: "guard", expectedValue: { b: 2, a: 1 } } }
  } } });
  assert.deepEqual(bridge.read().record, { kept: { time: 5 } });
});

test("tabs receive changed unread flags and keep unrelated atom writes", () => {
  const bridge = fixture({ [stateKey]: { local: ["a", "old"] }, settings: true });
  bridge.changeInPeer({ [stateKey]: { local: ["a", "b"] }, settings: false });
  assert.deepEqual(bridge.published, [
    { method: "thread-read-state-changed", hostId: "local", conversationId: "old", hasUnreadTurn: false },
    { method: "thread-read-state-changed", hostId: "local", conversationId: "b", hasUnreadTurn: true }
  ]);
  assert.equal(bridge.setThreadUnread("local", "a", false), true);
  assert.equal(bridge.setThreadUnread("local", "a", false), false);
  assert.deepEqual(bridge.read(), { [stateKey]: { local: ["b"] }, settings: false });
});
