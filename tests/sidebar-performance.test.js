const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const project = path.resolve(__dirname, "..");

test("sidebar performance plugin pauses official animations during scrolling", () => {
  const source = fs.readFileSync(
    path.join(project, "extensions", "plugins", "sidebar-performance", "runtime.js"),
    "utf8"
  );
  assert.match(source, /data-codex-performance-scrolling/);
  assert.match(source, /animation:\s*none\s*!important/);
  assert.match(source, /addEventListener\('scroll', onScroll, \{ capture: true, passive: true \}\)/);
  // Geometry reads are deliberately left to the browser. A global prototype
  // override can corrupt unrelated layout and hides the real cost in traces.
  assert.doesNotMatch(source, /Element\.prototype\.getBoundingClientRect/);
});

test("sidebar performance plugin includes the verified fade invalidation fix", () => {
  const source = fs.readFileSync(
    path.join(project, "extensions", "plugins", "sidebar-performance", "runtime.js"),
    "utf8"
  );
  const style = source.match(/style\.textContent = `([\s\S]*?)`;\s*\/\/ Init/)[1];
  const properties = [...style.matchAll(/@property\s+(--[\w-]+)\s*\{([^}]+)\}/g)];
  assert.deepEqual(
    properties.map(([, name]) => name),
    [
      "--sidebar-scroll-footer-fade-distance",
      "--sidebar-scroll-footer-fade-start",
      "--sidebar-scroll-mask-image",
    ]
  );
  for (const [, , body] of properties) {
    assert.match(body, /inherits:\s*false;/);
  }
  // The verified fix must not disable the official mask or its animation.
  assert.doesNotMatch(style, /animation-name\s*:\s*edge-fade/);
  assert.doesNotMatch(style, /mask-image\s*:/);
});

test("sidebar performance is independently disabled while Nahida remains opt-in", () => {
  const config = JSON.parse(
    fs.readFileSync(path.join(project, "extensions", "config.json"), "utf8")
  );
  assert.equal(config.plugins["sidebar-performance"], true);
  assert.equal(config.themes.nahida, false);
});
