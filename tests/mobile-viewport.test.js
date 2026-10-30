const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const runtime = require(path.resolve(
  __dirname,
  "..",
  "extensions",
  "plugins",
  "mobile-viewport",
  "runtime.js"
));

function createWindow({ width, height, coarse }) {
  const listeners = new Map();
  const visualListeners = new Map();
  const media = query => ({
    matches: query === "(pointer: coarse)" ? coarse : width <= 767,
    addEventListener(type, listener) {
      listeners.set(`${query}:${type}`, listener);
    },
    removeEventListener(type) {
      listeners.delete(`${query}:${type}`);
    },
    addListener(listener) {
      listeners.set(`${query}:legacy`, listener);
    },
    removeListener(listener) {
      for (const [key, value] of listeners) {
        if (value === listener) listeners.delete(key);
      }
    }
  });
  return {
    innerWidth: width,
    innerHeight: height,
    visualViewport: {
      height,
      scale: 1,
      addEventListener(type, listener) {
        visualListeners.set(type, listener);
      },
      removeEventListener(type) {
        visualListeners.delete(type);
      }
    },
    matchMedia: media,
    requestAnimationFrame(callback) {
      callback();
      return 1;
    },
    cancelAnimationFrame() {},
    addEventListener(type, listener) {
      listeners.set(`window:${type}`, listener);
    },
    removeEventListener(type) {
      listeners.delete(`window:${type}`);
    },
    listeners,
    visualListeners
  };
}

function createDocument() {
  const attributes = new Set();
  const values = new Map();
  return {
    documentElement: {
      style: {
        setProperty(name, value) { values.set(name, value); },
        removeProperty(name) { values.delete(name); }
      },
      setAttribute(name) { attributes.add(name); },
      removeAttribute(name) { attributes.delete(name); },
      toggleAttribute(name, enabled) {
        if (enabled) attributes.add(name);
        else attributes.delete(name);
      },
      attributes,
      values
    }
  };
}

test("desktop viewport skips the mobile measurement path", () => {
  const win = createWindow({ width: 1200, height: 800, coarse: false });
  const doc = createDocument();
  const controller = runtime.installViewport(win, doc);

  assert.equal(controller.getState().active, false);
  assert.equal(win.visualListeners.size, 0);
  assert.equal(doc.documentElement.values.has("--codex-browser-viewport-height"), false);
  assert.equal(doc.documentElement.attributes.has("data-codex-mobile-viewport"), false);
  controller.dispose();
});

test("compact viewport keeps height synchronization enabled", () => {
  const win = createWindow({ width: 390, height: 800, coarse: true });
  const doc = createDocument();
  const controller = runtime.installViewport(win, doc);

  assert.equal(controller.getState().active, true);
  assert.equal(win.visualListeners.size, 2);
  assert.equal(doc.documentElement.values.get("--codex-browser-viewport-height"), "800px");
  assert.equal(doc.documentElement.attributes.has("data-codex-mobile-viewport"), true);
  controller.dispose();
});
