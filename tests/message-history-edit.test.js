const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
  adaptMessageEditInitial, adaptMessageEditThread, adaptMessageEditTurn
} = require("../src/renderer-message-edit-adapter");
const { FRONTEND_ROOT, BUILD_ASSETS, buildContext, transformFrontend } = require("../src/frontend-assets");
const { createExtensionLoader } = require("../src/extension-loader");
const { createDeployment } = require("../src/deployment");

const project = path.resolve(__dirname, "..");
const assets = path.join(project, FRONTEND_ROOT, "assets");
const initialName = "app-initial-fc9a33fdda88.js";
const threadName = "local-conversation-thread-d221045ad324.js";
const turnName = "local-conversation-turn-61877708586c.js";
const read = name => fs.readFileSync(path.join(assets, name), "utf8");
const initial = adaptMessageEditInitial(read(initialName));
const thread = adaptMessageEditThread(read(threadName));
const turn = adaptMessageEditTurn(read(turnName));
// Execute the real packaged coordinator, rather than a reimplementation of
// the edit algorithm. Its dependencies stop at mocked manager/CLI boundaries.
const editStart = initial.indexOf("async function HSt(");
const editEnd = initial.indexOf("function USt(", editStart);
assert.ok(editStart >= 0 && editEnd > editStart, "Packaged edit coordinator moved");
const editSource = initial.slice(editStart, editEnd);
const plain = value => JSON.parse(JSON.stringify(value));

function fixture({ paginated = true, follower = false, failRevert = false } = {}) {
  const turns = [1, 2, 3].map(index => ({
    turnId: `turn-${index}`, status: "completed",
    params: {
      input: [{ type: "text", text: `message-${index}`, text_elements: ["old-offset"] }],
      attachments: [{ path: "keep.png" }]
    }
  }));
  const conversation = { cwd: project, historyMode: paginated ? "paginated" : "complete", turns };
  const calls = [];
  const manager = {
    requestClient: { getAppServerVersion: () => "1.0.0" },
    getConversation: () => conversation,
    getStreamRole: () => ({ role: "owner" }),
    async sendThreadFollowerRequest(_role, method, params) {
      calls.push({ type: "follower", method, params: plain(params) });
      return follower;
    },
    async waitForPendingThreadSettingsUpdate() {},
    async sendRequest(method, params) {
      calls.push({ type: "request", method, params: plain(params) });
      if (failRevert) throw new Error("CLI revert failed");
      return { thread: { cwd: project } };
    },
    applyRevertResponseToConversation(params) {
      calls.push({ type: "apply-revert", revertedTurns: params.revertedTurns.map(t => t.turnId) });
    },
    applyRollbackResponseToConversation() { calls.push({ type: "apply-rollback" }); }
  };
  const context = {
    dp: (state, id) => state?.turns.find(turn => turn.turnId === id),
    up: state => state.turns,
    bi: () => true,
    VSt: mode => { assert.notEqual(mode, "paginated"); },
    Vst: (_old, edited) => edited
  };
  const edit = vm.runInNewContext(`(${editSource})`, context);
  return {
    turns, conversation, manager, calls,
    run: options => edit({
      manager, conversationId: "test-thread",
      options: { turnId: "turn-1", message: "edited", allowEarlierMessages: true, ...options },
      startTurn: async (request, original, defaults) => {
        calls.push({ type: "start", request: plain(request), original, defaults });
      },
      turnMergePolicy: {}, ownerWindowError: "not the thread owner"
    })
  };
}

test("editing an earlier paginated message reverts at its ID before starting the replacement", async () => {
  const f = fixture();
  await f.run();
  const request = f.calls.find(call => call.type === "request");
  assert.deepEqual(request, {
    type: "request", method: "thread/revert",
    params: { threadId: "test-thread", beforeTurnId: "turn-1" }
  });
  assert.deepEqual(f.calls.map(call => call.type), ["follower", "request", "apply-revert", "start"]);
  assert.deepEqual(f.calls.find(call => call.type === "apply-revert").revertedTurns,
    ["turn-1", "turn-2", "turn-3"]);
  const started = f.calls.find(call => call.type === "start");
  assert.equal(started.request.turnTrigger, "edit_user_message");
  assert.equal(started.request.input[0].text, "edited");
  assert.deepEqual(started.request.input[0].text_elements, []);
  // Attachment context continues through the official startTurn callback.
  assert.equal(started.original, f.turns[0]);
  assert.deepEqual(started.original.params.attachments, [{ path: "keep.png" }]);
  assert.equal(f.turns[0].params.input[0].text, "message-1");
});

test("complete-history CLI rollback removes the selected and subsequent real turns", async () => {
  const f = fixture({ paginated: false });
  // Empty synthetic entries must not inflate CLI rollback's numTurns.
  f.turns.splice(1, 0, { turnId: null, status: "completed", params: { input: [] } });
  await f.run();
  assert.deepEqual(f.calls.find(call => call.type === "request"), {
    type: "request", method: "thread/rollback", params: { threadId: "test-thread", numTurns: 3 }
  });
  assert.ok(f.calls.some(call => call.type === "apply-rollback"));
});

test("without the earlier-message flag the coordinator retains its latest-message policy", async () => {
  const f = fixture();
  await assert.rejects(f.run({ allowEarlierMessages: false }), /Only the most recent message/);
  assert.equal(f.calls.filter(call => call.type === "request").length, 0);
  await f.run({ turnId: "turn-3", allowEarlierMessages: false });
  assert.equal(f.calls.find(call => call.type === "request").params.beforeTurnId, "turn-3");
});

test("an active later turn prevents all revert and start requests", async () => {
  const f = fixture();
  f.turns[2].status = "inProgress";
  await assert.rejects(f.run(), /while a turn is in progress/);
  assert.deepEqual(f.calls.map(call => call.type), ["follower"]);
});

test("missing turns and non-owner windows cannot modify history", async () => {
  const f = fixture();
  await assert.rejects(f.run({ turnId: "missing" }), /Turn not found/);
  assert.deepEqual(f.calls, []);
  f.manager.getStreamRole = () => ({ role: "follower" });
  await assert.rejects(f.run(), /not the thread owner/);
  assert.equal(f.calls.filter(call => call.type === "request").length, 0);
});

test("follower windows forward earlier-message permission to the owning window", async () => {
  const f = fixture({ follower: true });
  await f.run();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].params.allowEarlierMessages, true);
  assert.equal(f.calls[0].params.turnId, "turn-1");
});

test("editing an image-only turn inserts text and preserves its original image input", async () => {
  const f = fixture();
  const image = { type: "localImage", path: "keep.png" };
  f.turns[0].params.input = [image];
  await f.run();
  assert.deepEqual(f.calls.find(call => call.type === "start").request.input, [
    { type: "text", text: "edited", text_elements: [] }, image
  ]);
  assert.deepEqual(f.turns[0].params.input, [image]);
});

test("CLI revert failures do not apply local history changes or send the edited prompt", async () => {
  const f = fixture({ failRevert: true });
  await assert.rejects(f.run(), /CLI revert failed/);
  assert.deepEqual(f.calls.map(call => call.type), ["follower", "request"]);
});

test("earlier completed turns expose the official edit callback but read-only turns do not", async () => {
  // Evaluate the actual patched action expression, independent of React hooks.
  const start = turn.indexOf("je=le||N==null");
  const end = turn.indexOf(",t[23]", start);
  assert.ok(start >= 0 && end > start);
  const action = vm.runInNewContext(`(p,N,le)=>(${turn.slice(start + 3, end)})`);
  const calls = [];
  const selected = { turnId: "old-turn", status: "completed" };
  const callback = action(selected, async (...args) => calls.push(args), false);
  await callback("replacement");
  assert.deepEqual(calls, [[selected, "replacement"]]);
  assert.equal(action(selected, () => {}, true), undefined);
  assert.equal(action({ ...selected, status: "inProgress" }, () => {}, false), undefined);
  assert.equal(action({ ...selected, turnId: null }, () => {}, false), undefined);
  assert.equal(action(selected, null, false), undefined);
  // The thread-level read-only / running-turn gate is deliberately untouched.
  assert.match(thread, /onEditLastTurnMessage:!r&&at\?ft:void 0/);
  assert.match(thread, /turnId:t\.turnId,message:n,allowEarlierMessages:!0,agentMode:We/);
});

test("all edit hooks are switchable and prepared bytes include both lazy conversation modules", () => {
  const loader = createExtensionLoader({
    root: path.join(project, "extensions"), configPath: path.join(project, "extensions/config.json")
  });
  const deployment = createDeployment("/codex/");
  const context = buildContext(deployment, loader);
  assert.equal(context.enabled["message-history-edit"], true);
  for (const name of [initialName, threadName, turnName]) {
    assert.ok(BUILD_ASSETS.includes(name));
    const original = read(name);
    const enabled = transformFrontend(name, original, deployment, context);
    const disabled = transformFrontend(name, original, deployment, {
      ...context, enabled: { ...context.enabled, "message-history-edit": false }
    });
    assert.notEqual(enabled, disabled);
    // Switching off removes the backport while keeping other browser adapters.
    assert.doesNotMatch(disabled, /allowEarlierMessages/);
  }
});

test("changed official signatures fail visibly rather than partially enabling editing", () => {
  for (const [transform, name] of [
    [adaptMessageEditInitial, initialName],
    [adaptMessageEditThread, threadName],
    [adaptMessageEditTurn, turnName]
  ]) {
    assert.throws(() => transform("unrecognized official bundle"), /signature changed/);
    // Applying a backport twice must not silently produce a different program.
    assert.throws(() => transform(transform(read(name))), /signature changed/);
  }
});
