const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../src/server.js"), "utf8");
const start = source.indexOf("function adaptCliCompatibilityRequest");
const end = source.indexOf("function isLegacyMcpTransportError", start);
assert.ok(start >= 0 && end > start, "Compatibility adapter boundary changed");
const context = vm.createContext({ URL, JSON });
vm.runInContext(`${source.slice(start, end)}; globalThis.adapt = adaptCliCompatibilityRequest;`, context);

test("old expanded turn views use the current full view enum", () => {
  const request = { id: 1, method: "thread/turns/list", params: {
    threadId: "thread", itemsView: "expanded", limit: 5
  }};
  const result = context.adapt(request);
  assert.equal(result.params.itemsView, "full");
  assert.equal(request.params.itemsView, "expanded");
});

test("local file URLs are normalized for file watchers", () => {
  const result = context.adapt({ id: 2, method: "fs/watch", params: {
    path: "file:///C:/work/file.txt", watchId: "watch"
  }});
  assert.equal(result.params.path, "C:/work/file.txt");
});

test("unknown compatibility values are forwarded unchanged", () => {
  const request = { id: 3, method: "thread/turns/list", params: {
    threadId: "thread", itemsView: "unknown"
  }};
  assert.deepEqual(context.adapt(request), request);
});
