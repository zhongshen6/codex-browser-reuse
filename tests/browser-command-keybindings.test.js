const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const bridge = readFileSync(path.join(__dirname, "../src/bridge.js"), "utf8");

function fixture(desktop = []) {
  const atoms = new Map();
  const invalidated = [];
  const definitions = [
    { id: "focusMainChat", kind: "webview", defaults: ["F6"] },
    { id: "newTask", kind: "webview", defaults: ["F4", "F8"] },
    { id: "desktopOnly", kind: "electron-only", defaults: ["F5"] }
  ];
  const start = bridge.indexOf("  function createBrowserCommandKeybindings(");
  const end = bridge.indexOf("  function createWorkspaceRootsService()", start);
  const factory = runInNewContext(bridge.slice(start, end) + "\ncreateBrowserCommandKeybindings", {
    navigator: { platform: "Win32" },
    requestHostOperation: async () => ({ bindings: desktop, keymapPath: "desktop.json", supported: true }),
    readPersistedAtoms: () => Object.fromEntries(atoms),
    savePersistedAtom: (key, value) => atoms.set(key, value)
  });
  const commands = {
    hF: id => definitions.find(definition => definition.id === id),
    zQ: definitions,
    AK: () => true,
    uL: () => false,
    E_: () => false,
    NY: () => true,
    ps: key => key.toLowerCase(),
    ge({ commandId, keymapState }) {
      const keys = keymapState.bindings.filter(binding => binding.command === commandId).map(binding => binding.key);
      return keys.length ? keys.filter(Boolean) : this.hF(commandId).defaults;
    }
  };
  const open = () => factory({ commands, queryKey: ["keymap"], invalidate: envelope => invalidated.push(envelope) });
  return { open, invalidated };
}

test("browser edits survive reopen without altering imported desktop bindings", async () => {
  const desktop = [{ command: "newTask", key: "F10" }];
  const { open, invalidated } = fixture(desktop);
  const first = open();
  // Reassign one imported key, then clear and reset the browser command.
  await first.update({ commandId: "focusMainChat", update: { type: "set", accelerator: "F10" } });
  const second = open();
  assert.deepEqual(Array.from((await second.get()).bindings, binding => [binding.command, binding.key]),
    [["focusMainChat", "F10"], ["newTask", null]]);
  assert.deepEqual(desktop, [{ command: "newTask", key: "F10" }]);
  assert.equal((await second.get()).keymapPath, null);
  assert.equal((await second.reset()).bindings.length, 0);
  assert.deepEqual(invalidated.map(envelope => envelope.queryKey), [["keymap"], ["keymap"]]);
});

test("distinct chords keep their second stroke and desktop commands reject writes", async () => {
  const { open } = fixture();
  const service = open();
  // Sharing the first stroke does not make these key sequences identical.
  await service.update({ commandId: "newTask", update: { type: "append", accelerator: "Ctrl+K A" } });
  const result = await service.update({ commandId: "focusMainChat", update: { type: "set", accelerator: "Ctrl+K B" } });
  assert.ok(result.bindings.some(binding => binding.command === "newTask" && binding.key === "Ctrl+K A"));
  await assert.rejects(service.update({ commandId: "desktopOnly", update: { type: "clear" } }), /unavailable/);
});
