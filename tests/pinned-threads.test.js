const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPinnedThreads, PINNED_SECTION_ID } = require("../src/pinned-threads");

function fixture({ legacy = [], sections = {}, unavailable } = {}) {
  let legacyPins = legacy;
  const memberships = new Map(Object.entries(sections));
  const calls = [];
  const handle = createPinnedThreads({
    readLegacy: () => legacyPins,
    updateLegacy: update => { legacyPins = update(legacyPins); },
    rpc: async ({ method, params }) => {
      calls.push({ method, params });
      switch (method) {
        case "threadSection/list":
          if (unavailable) return { error: unavailable };
          return { result: params.cursor === null
            ? { data: [{ id: "custom", name: "Custom" }], nextCursor: "next" }
            : { data: [{ id: PINNED_SECTION_ID }], nextCursor: null } };
        case "thread/list":
          return { result: { data: [...memberships]
            .filter(([, section]) => section === params.sectionId).map(([id]) => ({ id })),
          nextCursor: null } };
        case "thread/read": {
          const section = memberships.get(params.threadId);
          return { result: { thread: { section: section ? { id: section } : null } } };
        }
        case "thread/section/move":
          memberships.set(params.threadId, params.sectionId);
          return { result: {} };
        default: assert.fail(method);
      }
    }
  });
  return { handle, calls, memberships };
}

test("host reads both CLI and legacy pins and forwards writes to the built-in CLI section", async () => {
  const { handle, calls } = fixture({ legacy: ["old"], sections: { saved: PINNED_SECTION_ID } });
  assert.deepEqual(await handle("list", { useAppServerPins: true }), {
    threadIds: ["saved", "old"], serverOrderedThreadIds: ["saved"],
    threadIdsByHostId: { local: ["saved", "old"] }
  });
  assert.equal(calls[2].params.sortKey, "section_position");
  await handle("set", { threadId: "old", pinned: true, beforeThreadId: "saved", useAppServerPins: true });
  assert.deepEqual(calls.at(-1), { method: "thread/section/move",
    params: { threadId: "old", sectionId: PINNED_SECTION_ID, beforeThreadId: "saved" } });
  assert.deepEqual((await handle("list")).threadIds, []);
});

test("unpinning preserves a different CLI section and leaves other pins intact", async () => {
  const { handle, calls, memberships } = fixture({
    legacy: ["old", "keep"], sections: { old: "custom", saved: PINNED_SECTION_ID }
  });
  await handle("set", { threadId: "old", pinned: false, useAppServerPins: true });
  assert.equal(memberships.get("old"), "custom");
  assert.equal(calls.some(call => call.method === "thread/section/move"), false);
  await handle("set", { threadId: "saved", pinned: false, useAppServerPins: true });
  assert.equal(memberships.get("saved"), null);
  assert.deepEqual((await handle("list", { useAppServerPins: true })).threadIds, ["keep"]);
});

test("only unsupported CLI releases fall back to legacy pin writes", async () => {
  const older = fixture({ legacy: ["a", "b"], unavailable: { code: -32601, message: "Method not found" } });
  await older.handle("setOrder", { threadIds: ["b", "a"], useAppServerPins: true });
  assert.deepEqual((await older.handle("list")).threadIds, ["b", "a"]);

  const failed = fixture({ legacy: ["a"], unavailable: { code: -32603, message: "database locked" } });
  await assert.rejects(failed.handle("set", { threadId: "a", pinned: false, useAppServerPins: true }),
    /database locked/);
  assert.deepEqual((await failed.handle("list")).threadIds, ["a"]);
});
