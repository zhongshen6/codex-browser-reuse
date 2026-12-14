const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { setImmediate } = require("node:timers/promises");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { createReviewComments } = require("../src/review-comments");
const { createHostFetch } = require("../src/host-fetch");

const comment = { position: { path: "src/bridge.js", side: "right", line: 5 },
  content: [{ content_type: "text", text: "Example" }], reviewThreadId: "review" };
const edit = (id, removed, comments) => ({ id, removed,
  added: comments.map((value, index) => ({ comment: value, index })) });

test("draft edits preserve concurrent additions and transfer or remove review attachments", async () => {
  const handle = createHostFetch({ reviewComments: createReviewComments() });
  const request = (operation, threadId, params) => handle("review-comments", { operation, threadId, ...params });
  const second = { ...comment, reviewThreadId: "another-review" };
  await request("edit", "draft", { edit: edit("first", [], [comment]) });
  await request("edit", "draft", { edit: edit("second", [], [second]) });
  await request("edit", "draft", { edit: edit("third", [comment], []) });
  // A stale replacement must never reinsert an attachment deleted by another tab.
  assert.deepEqual((await request("edit", "draft", { edit: edit("stale", [comment], [comment]) })).comments, [second]);
  const updated = await request("transfer", "draft", { to: "conversation" });
  assert.deepEqual(updated.map(entry => [entry.conversationId, entry.snapshot.comments]),
    [["conversation", [second]], ["draft", []]]);
  assert.equal((await request("removeReviewThread", "another-review")).length, 1);
  assert.deepEqual((await request("read", "conversation")).comments, []);
  await assert.rejects(request("edit", "draft", { edit: { id: "bad" } }), /Invalid review comments request/);
});

test("live browser subscriptions retain RPC callbacks, deduplicate reviews, and release on unsubscribe", async () => {
  const source = readFileSync(path.join(__dirname, "../src/bridge.js"), "utf8");
  const start = source.indexOf("  function createBrowserReviewComments(");
  const end = source.indexOf("  function createBrowserCommandKeybindings(", start);
  const handle = createHostFetch({ reviewComments: createReviewComments() });
  const factory = runInNewContext(source.slice(start, end) + "\ncreateBrowserReviewComments", { requestHostOperation: handle });
  // Simulate subscription A receiving edits submitted from another tab.
  let receive;
  const first = factory(class {}, { addEventListener: (_type, f) => { receive = f; }, postMessage() {} });
  const second = factory(class {}, { addEventListener() {}, postMessage: data => receive({ data }) });
  const received = [];
  let released = 0;
  function callback(value) { received.push(value.length); }
  callback.dup = () => callback;
  callback.onRpcBroken = () => {};
  callback[Symbol.dispose] = () => { released++; };
  const lease = await first.modelReviewComments.subscribe("review", callback);
  await second.modelReviewComments.append("review", [comment, comment]);
  await second.modelReviewComments.append("review", [comment]);
  await setImmediate();
  assert.deepEqual(received, [0, 1]);
  lease.unsubscribe();
  lease[Symbol.dispose]();
  await second.modelReviewComments.append("review", [{ ...comment, position: { ...comment.position, line: 6 } }]);
  await setImmediate();
  assert.equal(released, 1);
  assert.deepEqual(received, [0, 1]);
});
