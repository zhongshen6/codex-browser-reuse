const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { resolveMx } = require("node:dns/promises");
const { PREVIEW_MAX_BYTES, previewMime } = require("./file-previews");
const { listCustomAgents } = require("./custom-agents");

const HOST_FETCH_REQUESTS = new Set([
  "ensure-directory", "paths-exist", "git-origins", "workspace-root-options", "worktree-shell-environment-config",
  "codex-command-keymap-state", "email-domain-mail-provider", "ambient-suggestions",
  "home-directory", "custom-agents",
  "set-remote-control-connections-enabled", "set-remote-wsl-connections-enabled",
  "projectless-thread-cwd", "projectless-workspace-root",
  "wsl-bash-availability", "third-party-notices", "read-git-file-binary", "review-comments"
]);

// Desktop host requests are not CLI method names. Adapt only verified contracts.
function createHostFetch({ rpc, resolvePath, execFile, gitAvailable, codexHome,
  homeDir, projectRoots, workspaceProjects, settings, projectlessWorkspaces, hostCapabilities, reviewComments,
  dnsLookup = resolveMx, dnsTimeoutMs = 3000 }) {
  async function cli(method, params) {
    const message = await rpc({ id: `host-fetch-${randomUUID()}`, method, params });
    if (message.error) {
      // Retain upstream details; a failed filesystem operation is not empty data.
      throw Object.assign(new Error(message.error.message), {
        code: "CLI_REQUEST_FAILED", rpcError: message.error
      });
    }
    return message.result;
  }

  async function readJson(filePath, fallback) {
    // Test existence separately because CLI errors do not expose a stable errno.
    try { await cli("fs/getMetadata", { path: filePath }); }
    catch (error) {
      if (/(?:os error 2|os error 3|not found|no such file|cannot find)/i.test(error.message)) return fallback;
      throw error;
    }
    const result = await cli("fs/readFile", { path: filePath });
    if (typeof result?.dataBase64 !== "string") throw new Error("CLI file response is missing dataBase64");
    try { return JSON.parse(Buffer.from(result.dataBase64, "base64").toString("utf8")); }
    catch { return fallback; } // Official readers fall back on malformed JSON.
  }

  async function findExistingPaths(paths) {
    if (!Array.isArray(paths) || paths.some(filePath => typeof filePath !== "string")) {
      throw new Error("paths must be an array of paths");
    }
    const uniquePaths = new Map(paths.map(filePath => [filePath, resolvePath(filePath)]));
    const results = await Promise.all([...uniquePaths].map(async ([original, resolved]) => {
      try {
        await cli("fs/getMetadata", { path: resolved });
        return original;
      } catch (error) {
        // The CLI wraps filesystem errors in JSON-RPC without a separate errno.
        if (error.code === "CLI_REQUEST_FAILED" &&
            /(?:\(os error (?:2|3)\)|\bos error (?:2|3)$|no such file or directory)/i.test(error.message)) return null;
        throw error;
      }
    }));
    const existing = new Set(results.filter(filePath => filePath !== null));
    return { existingPaths: paths.filter(filePath => existing.has(filePath)) };
  }

  async function git(cwd, args) {
    const result = await execFile("git", args, { cwd, timeout: 10000 });
    return result.stdout.trim();
  }

  async function repository(cwd) {
    try { return await git(cwd, ["rev-parse", "--show-toplevel"]); }
    catch (error) {
      // Invalid repositories are normal; permission and executable failures are not.
      if (/not a git repository|cannot change to/i.test(error.stderr || "")) return null;
      throw error;
    }
  }

  async function origins(params) {
    if (params.dirs != null && (!Array.isArray(params.dirs) ||
        params.dirs.some(dir => typeof dir !== "string"))) {
      throw new Error("dirs must be an array of paths");
    }
    const dirs = params.dirs?.length ? params.dirs : projectRoots();
    if (!await gitAvailable()) return { origins: [], homeDir, available: false };
    const results = [];
    // Deduplicate paths, not repositories: nested workspace roots have separate entries.
    for (const value of new Set(dirs)) {
      // The renderer can include an empty root while the active thread loads.
      if (!value.trim()) continue;
      let cwd;
      try { cwd = resolvePath(value, { mustExist: true }); }
      catch (error) {
        // Offline or deleted roots should not suppress the other repositories.
        if (["ENOENT", "ENOTDIR"].includes(error.code) || error.message === "path does not exist") continue;
        throw error;
      }
      const root = await repository(cwd);
      if (!root) continue;
      const commonDir = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
      let originUrl = null;
      try { originUrl = await git(cwd, ["config", "--get", "remote.origin.url"]) || null; }
      catch (error) { if (error.code !== 1) throw error; } // No remote is a valid local repo.
      results.push({ dir: cwd, root, commonDir, originUrl });
    }
    return { origins: results, homeDir };
  }

  async function readGitFileBinary({ cwd: requestedCwd, path: filePath, ref }) {
    if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) {
      throw new Error("A repository file path is required");
    }
    const objectId = ref?.oid;
    const validObjectId = typeof objectId === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(objectId);
    if (ref !== "head" && ref !== "index" && !validObjectId) throw new Error("Unsupported Git file version");
    const missing = { contentsBase64: null };
    if (!await gitAvailable()) return missing;
    const cwd = resolvePath(requestedCwd, { mustExist: true });
    const root = await repository(cwd);
    if (!root) return missing;
    const relative = path.relative(root, path.resolve(root, filePath));
    if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
      throw new Error("Git file path must be inside the repository");
    }
    const repositoryPath = relative.split(path.sep).join("/");
    // Git object reads share no filters with the working tree. Paths are
    // literal and refs are limited to the renderer's three selectors.
    const selector = validObjectId ? objectId : (ref === "head" ? "HEAD:" : ":") + repositoryPath;
    try {
      const { stdout } = await execFile("git", ["cat-file", "blob", selector], {
        cwd: root, timeout: 10000, encoding: "buffer", maxBuffer: PREVIEW_MAX_BYTES
      });
      return { contentsBase64: stdout.toString("base64"),
        mimeType: previewMime[path.extname(filePath).toLowerCase()] ?? null };
    } catch (error) {
      // Deleted files and missing sides of a diff have no blob to display.
      if (error.code === 128 && /invalid object name|bad file|not in the index|does not exist|not a valid object name/i.test(String(error.stderr))) {
        return missing;
      }
      throw error;
    }
  }

  function workspaceRootOptions({ canonicalizeRoots = [] }) {
    if (!Array.isArray(canonicalizeRoots) || canonicalizeRoots.some(root => typeof root !== "string")) {
      throw new Error("canonicalizeRoots must be an array of paths");
    }
    const labels = new Map();
    for (const project of workspaceProjects()) {
      for (const root of project.rootPaths) if (!labels.has(root)) labels.set(root, project.name);
    }
    // Canonicalize candidates without adding them to the saved project list.
    const canonicalPaths = new Map();
    for (const root of new Set([...labels.keys(), ...canonicalizeRoots])) {
      try { canonicalPaths.set(root, resolvePath(root, { mustExist: true })); }
      catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes(error.code) && error.message !== "path does not exist") throw error;
      }
    }
    return { roots: [...labels.keys()], labels: Object.fromEntries(labels),
      canonicalPathByRoot: Object.fromEntries(canonicalPaths) };
  }

  async function shellEnvironment(params) {
    const cwd = resolvePath(params.cwd, { mustExist: true });
    if (!await gitAvailable() || !await repository(cwd)) return { shellEnvironment: null };
    // Git resolves this into the correct per-worktree metadata directory.
    const file = await git(cwd, [
      "rev-parse", "--path-format=absolute", "--git-path", "codex-shell-environment.json"
    ]);
    const value = await readJson(file, null);
    const valid = value?.version === 1 && value.set && typeof value.set === "object" &&
      !Array.isArray(value.set) && Object.values(value.set).every(v => typeof v === "string") &&
      Array.isArray(value.exclude) && value.exclude.every(v => typeof v === "string");
    return { shellEnvironment: valid ? value : null };
  }

  async function keymap() {
    const keymapPath = path.join(codexHome, "keybindings.json");
    const value = await readJson(keymapPath, []);
    const valid = Array.isArray(value) && value.every(binding =>
      binding && typeof binding.command === "string" &&
      (binding.key === null || typeof binding.key === "string"));
    const aliases = {
      closeTabOrWindow: ["closeTab", "closeWindow"], newThread: ["newTask"],
      toggleBrowserPanel: ["stepWorkspaceLayout"],
      toggleSidePanelFullWidth: ["toggleMaximizeSidePanel"]
    };
    // Keep official aliases and let the renderer resolve defaults for absent bindings.
    const bindings = valid ? value.flatMap(binding =>
      (aliases[binding.command] || [binding.command]).map(command => ({
        command, key: binding.key
      }))) : [];
    return { supported: true, keymapPath, bindings,
      primaryNumberShortcutTarget: settings().primaryNumberShortcutTarget };
  }

  async function mailProvider(params) {
    const domain = String(params.domain || "").trim().toLowerCase();
    if (!domain || domain.includes("@")) return { provider: "other" };
    let timer;
    const records = await Promise.race([
      dnsLookup(domain).catch(error => {
        if (["ENODATA", "ENOTFOUND"].includes(error.code)) return [];
        throw error;
      }),
      new Promise(resolve => { timer = setTimeout(() => resolve([]), dnsTimeoutMs); })
    ]).finally(() => clearTimeout(timer));
    // These suffixes are copied from the official MX classifier, not email guesses.
    const matches = suffix => records.some(record => {
      const exchange = record.exchange.trim().toLowerCase();
      return exchange === suffix || exchange.endsWith(`.${suffix}`);
    });
    return { provider: ["google.com", "googlemail.com"].some(matches) ? "google" :
      ["microsoft.com", "microsoftonline.com", "outlook.com", "protection.outlook.com"]
        .some(matches) ? "microsoft" : "other" };
  }

  async function suggestions(params) {
    const empty = { projectRoot: "", generatedAtMs: null, currentSuggestionIds: [], suggestions: [] };
    if (!settings()["ambient-suggestions-enabled"] || !params.projectRoot) return { file: empty };
    const root = resolvePath(params.projectRoot, { mustExist: true });
    const hash = createHash("sha1").update(params.hostId || "local").update("\0").update(root);
    if (params.domain != null) hash.update("\0").update(params.domain);
    // Use the desktop's actual cache; this adapter does not generate model requests.
    const filePath = path.join(codexHome, "ambient-suggestions", hash.digest("hex"),
      "ambient-suggestions.json");
    const file = await readJson(filePath, null);
    const valid = file && (file.generatedAtMs === null || Number.isFinite(file.generatedAtMs)) &&
      Array.isArray(file.currentSuggestionIds) && Array.isArray(file.suggestions);
    return { file: valid ? { ...file, projectRoot: root } : { ...empty, projectRoot: root } };
  }

  function handleReviewComments({ operation, threadId, to, edit, reviewKey, comments }) {
    const validId = id => typeof id === "string" && id.length > 0 && id.length <= 256;
    const objects = entries => Array.isArray(entries) && entries.every(entry => entry &&
      typeof entry === "object" && !Array.isArray(entry));
    if (validId(threadId)) {
      switch (operation) {
        case "read": return reviewComments.read(threadId);
        case "edit":
          if (validId(edit?.id) && objects(edit.removed) && objects(edit.added) && edit.added.every(entry =>
            objects([entry.comment]) && Number.isSafeInteger(entry.index) && entry.index >= 0)) {
            return reviewComments.edit(threadId, edit);
          }
          break;
        case "transfer": if (validId(to)) return reviewComments.transfer(threadId, to); break;
        case "removeReviewThread":
          if (reviewKey == null || typeof reviewKey === "string") return reviewComments.removeReviewThread(threadId, reviewKey);
          break;
        case "readReview": return reviewComments.readReview(threadId);
        case "appendReview":
          if (objects(comments) && comments.every(comment =>
            typeof comment.position?.path === "string" && objects(comment.content))) {
            return reviewComments.appendReview(threadId, comments);
          }
          break;
      }
    }
    // Reject invalid edits before any shared comment state changes.
    throw new Error("Invalid review comments request");
  }

  return async (name, params = {}) => {
    if (!HOST_FETCH_REQUESTS.has(name)) {
      throw Object.assign(new Error(`Unsupported host request: ${name}`),
        { status: 501, code: "BRIDGE_UNSUPPORTED_REQUEST" });
    }
    // Never route an unknown remote host to the local filesystem or repository.
    if (params.hostId != null && params.hostId !== "local") {
      throw Object.assign(new Error("Remote hosts are not connected in this browser backend"),
        { status: 501, code: "BRIDGE_UNSUPPORTED_HOST" });
    }
    switch (name) {
      case "custom-agents": return listCustomAgents(cli, codexHome, params.roots);
      case "review-comments": return handleReviewComments(params);
      case "ensure-directory":
        await cli("fs/createDirectory", {
          path: resolvePath(params.path), recursive: true
        });
        return {}; // Official success envelope, emitted only after CLI completion.
      case "paths-exist": return findExistingPaths(params.paths);
      case "git-origins": return origins(params);
      case "read-git-file-binary": return readGitFileBinary(params);
      case "workspace-root-options": return workspaceRootOptions(params);
      case "worktree-shell-environment-config": return shellEnvironment(params);
      case "codex-command-keymap-state": return keymap();
      case "email-domain-mail-provider": return mailProvider(params);
      case "ambient-suggestions": return suggestions(params);
      // This is a host identity query used for display and path shortening.
      // It must describe the backend machine, not the browser client.
      case "home-directory": return { homeDirectory: homeDir };
      // Remote control is intentionally unavailable in this browser backend.
      // The official renderer only uses these writes as capability sync and
      // does not inspect the response, so acknowledge the disabled state
      // without creating a misleading connection or persisting a fake one.
      case "set-remote-control-connections-enabled":
        return { enabled: false, supported: false };
      case "set-remote-wsl-connections-enabled":
        return { enabled: false, supported: false };
      case "wsl-bash-availability": return hostCapabilities.wslBashAvailability();
      case "third-party-notices": return hostCapabilities.thirdPartyNotices();
      // Directory allocation is a desktop policy, not a CLI thread/start RPC.
      case "projectless-thread-cwd": return projectlessWorkspaces.allocate(params);
      case "projectless-workspace-root":
        return { workspaceRoot: await projectlessWorkspaces.workspaceRoot() };
    }
  };
}

module.exports = { createHostFetch, HOST_FETCH_REQUESTS };
