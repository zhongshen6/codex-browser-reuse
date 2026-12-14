const path = require("node:path");
const { parse } = require("smol-toml");

// Return only picker metadata. Agent instructions and the rest of config.toml
// stay on the host, including when a project references another TOML file.
async function listCustomAgents(cli, codexHome, roots) {
  if (!Array.isArray(roots) || roots.some(root => typeof root !== "string" || !path.isAbsolute(root))) {
    throw new Error("Expected absolute project roots");
  }
  const agents = new Map();
  const directories = new Set([codexHome, ...roots.map(root => path.join(root, ".codex"))]);
  async function read(method, file) {
    try { return await cli(method, { path: file }); }
    catch (error) {
      if (/os error [23]\b|not found|no such file|cannot find/i.test(error.message)) return null;
      throw error;
    }
  }
  async function toml(file) {
    const result = await read("fs/readFile", file);
    if (!result) return null;
    const text = Buffer.from(result.dataBase64, "base64").toString("utf8");
    // An unfinished TOML edit should not break role discovery for other files.
    try { return parse(text); } catch { return null; }
  }
  function role(value, roleName, configFile) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !roleName ||
        (value.description != null && typeof value.description !== "string") ||
        (value.nickname_candidates != null && (!Array.isArray(value.nickname_candidates) ||
          value.nickname_candidates.some(name => typeof name !== "string")))) return null;
    return { roleName, configFile, description: value.description ?? null,
      nicknameCandidates: value.nickname_candidates ?? [] };
  }
  function merge(current, fallback) {
    if (!current || !fallback) return current ?? fallback;
    return { ...current, description: current.description ?? fallback.description,
      configFile: current.configFile ?? fallback.configFile,
      nicknameCandidates: current.nicknameCandidates.length ? current.nicknameCandidates : fallback.nicknameCandidates };
  }
  async function fromFile(file, hint) {
    const data = await toml(file);
    if (data?.name != null && typeof data.name !== "string") return null;
    return role(data, data?.name?.trim() || hint, file);
  }
  for (const directory of directories) {
    const folder = path.join(directory, "agents");
    const [config, listing] = await Promise.all([
      toml(path.join(directory, "config.toml")), read("fs/readDirectory", folder)
    ]);
    const declared = new Set();
    const local = new Map();
    for (const [name, entry] of Object.entries(config?.agents ?? {})) {
      if (entry?.config_file != null && typeof entry.config_file !== "string") continue;
      const file = entry?.config_file ? path.resolve(directory, entry.config_file) : null;
      let item = role(entry, name, file);
      if (!item) continue;
      if (file) {
        declared.add(file);
        item = merge(await fromFile(file, name), item);
      }
      local.set(item.roleName, item);
    }
    for (const { fileName, isFile } of listing?.entries ?? []) {
      const file = path.join(folder, fileName);
      if (!isFile || !fileName.endsWith(".toml") || declared.has(file)) continue;
      const item = await fromFile(file);
      if (item) local.set(item.roleName, item);
    }
    // Later project roots override the user defaults one field at a time.
    for (const [key, value] of local) agents.set(key, merge(value, agents.get(key)));
  }
  return { agents: [...agents.values()].sort((a, b) => a.roleName.localeCompare(b.roleName)) };
}

module.exports = { listCustomAgents };
