const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { adaptBrowserRpc } = require("../src/browser-rpc");
const { listCustomAgents } = require("../src/custom-agents");

test("watch roots resolve relative names and leave native paths intact", async () => {
  const watchRoot = path.resolve("fixture");
  const adapt = async (value, root) => (await adaptBrowserRpc({
    watchRoot: root, request: { method: "fs/watch", params: { path: value } }
  })).params.path;
  assert.equal(await adapt("file.txt", watchRoot), path.join(watchRoot, "file.txt"));
  assert.equal(await adapt("file.txt"), "file.txt");
  assert.equal(await adapt("/C:/dir/file.txt"), "C:/dir/file.txt");
  assert.equal(await adapt("app://fs/@fs/C%3A%2Fdir%2Fmy%20notes"), "C:/dir/my notes");
  assert.equal(await adapt("file:///C:/name", watchRoot), "file:///C:/name");
});

test("remote plugin aliases resolve only in their own marketplace", async () => {
  const plugins = [{ id: "a@remote", name: "a", interface: { displayName: "A tool" }, remotePluginId: "remote_a" }];
  const rpc = async () => ({ result: { marketplaces: [{ name: "remote", plugins }] } });
  const adapt = async pluginName => (await adaptBrowserRpc({ request: { method: "plugin/read",
    params: { pluginName, remoteMarketplaceName: "remote" } } }, rpc)).params.pluginName;
  assert.equal(await adapt("a@remote"), "remote_a");
  assert.equal(await adapt("a@other"), "a@other");
  assert.equal(await adapt("A tool"), "remote_a");
  plugins.push({ ...plugins[0], id: "b@remote", name: "b", remotePluginId: "remote_b" });
  assert.equal(await adapt("A tool"), "A tool");
});

test("custom agents combine user and project TOML without exposing instructions", async () => {
  const home = path.resolve("user"), project = path.resolve("project");
  const file = path.join(home, "agents", "review.toml");
  const files = new Map([
    [path.join(home, "config.toml"), '[agents]\nmax_threads=3\n[agents.review]\nconfig_file="agents/review.toml"'],
    [file, 'nickname_candidates=["One"]\ndeveloper_instructions="private"'],
    [path.join(project, ".codex", "config.toml"), '[agents.review]\ndescription="Local"'],
    [path.join(home, "agents", "other.toml"), 'name="other"']
  ]);
  const calls = [];
  const cli = async (method, { path: target }) => {
    calls.push(target);
    if (target === path.join(home, "agents")) {
      return { entries: ["review.toml", "other.toml"].map(fileName => ({ fileName, isFile: true })) };
    }
    if (!files.has(target)) throw Error("os error 2");
    return { dataBase64: Buffer.from(files.get(target)).toString("base64") };
  };
  const result = await listCustomAgents(cli, home, [project, project]);
  assert.deepEqual(result.agents.map(agent => agent.roleName), ["other", "review"]);
  assert.deepEqual(result.agents[1], { roleName: "review", description: "Local",
    nicknameCandidates: ["One"], configFile: file });
  assert.equal(calls.filter(target => target === file).length, 1);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});
