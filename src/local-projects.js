const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

// Local project state is an app-owned catalog, not a CLI RPC. Keep its file
// mutations in one module so browser host methods and startup bootstrap share
// the same validation and atomic-write behavior.
function createLocalProjects({ filePath, defaultWorkspaceRoot = null }) {
  function readDocument() {
    try {
      const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Invalid Codex global state");
      }
      return value;
    } catch (error) {
      if (error.code === "ENOENT") return {};
      throw error;
    }
  }

  function writeDocument(state) {
    const temporary = `${filePath}.${randomUUID()}.tmp`;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    try {
      fs.writeFileSync(temporary, JSON.stringify(state), { encoding: "utf8", flag: "wx" });
      fs.renameSync(temporary, filePath);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }

  function projectMap(state) {
    const value = state["local-projects"];
    return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
  }

  function projectSnapshot(state) {
    const projects = projectMap(state);
    const order = Array.isArray(state["project-order"]) ? state["project-order"] : [];
    const ids = [...order, ...Object.keys(projects)];
    const seen = new Set();
    const list = [];
    for (const id of ids) {
      const project = projects[id];
      if (seen.has(id) || !project || !Array.isArray(project.rootPaths) || !project.rootPaths.length) continue;
      seen.add(id);
      list.push({
        id,
        name: project.name || path.basename(project.rootPaths[0]) || project.rootPaths[0],
        rootPaths: [...project.rootPaths],
        defaultCwd: project.rootPaths[0],
        createdAt: Number(project.createdAt || 0),
        updatedAt: Number(project.updatedAt || 0)
      });
    }
    // Browser host readers and project mutations share the official state file.
    const appearances = Object.entries(state["project-appearances"] || {})
      .filter(([, appearance]) => appearance != null);
    const pinned = state["pinned-project-ids"];
    return {
      projects: list,
      projectOrder: list.map(project => project.id),
      selectedProject: state["selected-project"] || null,
      projectAppearances: Object.fromEntries(appearances),
      pinnedProjectIds: Array.isArray(pinned) ? pinned.filter(id => typeof id === "string") : []
    };
  }

  function validateSources(sources) {
    if (!Array.isArray(sources) || sources.length === 0) {
      throw new Error("A local project root path is required");
    }
    const result = [];
    for (const source of sources) {
      if (typeof source !== "string" || !path.isAbsolute(source)) {
        throw new Error("Project source paths must be absolute");
      }
      const resolved = fs.realpathSync(source);
      if (!fs.statSync(resolved).isDirectory()) throw new Error("Project source must be a directory");
      if (!result.includes(resolved)) result.push(resolved);
    }
    return result;
  }

  function ensureDefaultRoot(name) {
    if (!defaultWorkspaceRoot) throw new Error("A default project workspace root is unavailable");
    const safeName = String(name || "project").trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, "-") || "project";
    const root = path.join(defaultWorkspaceRoot, safeName);
    fs.mkdirSync(root, { recursive: true });
    return fs.realpathSync(root);
  }

  function dispatch(method, params = {}) {
    const state = readDocument();
    const projects = projectMap(state);
    const name = String(params.name || params.label || "").trim();
    let result;

    switch (method) {
      case "createLocal": {
        const roots = params.sources?.length ? validateSources(params.sources) : [ensureDefaultRoot(name)];
        const now = Date.now();
        const id = randomUUID();
        projects[id] = {
          id,
          name: name || path.basename(roots[0]) || roots[0],
          rootPaths: roots,
          createdAt: now,
          updatedAt: now
        };
        state["local-projects"] = projects;
        state["project-order"] = [id, ...(Array.isArray(state["project-order"]) ? state["project-order"] : [])
          .filter(value => value !== id)];
        if (params.setActive !== false) state["selected-project"] = { type: "local", projectId: id };
        if (params.appearance != null) {
          state["project-appearances"] = { ...(state["project-appearances"] || {}), [id]: params.appearance };
        }
        result = { projectId: id, rootPaths: roots };
        break;
      }
      case "editLocal": {
        const project = projects[String(params.projectId)];
        if (!project) return { result: false, snapshot: projectSnapshot(state) };
        const roots = validateSources(params.sources);
        project.name = name || project.name;
        project.rootPaths = roots;
        project.updatedAt = Date.now();
        result = true;
        break;
      }
      case "renameLocal": {
        const project = projects[String(params.projectId)];
        if (!project) return { result: false, snapshot: projectSnapshot(state) };
        project.name = name || project.name;
        project.updatedAt = Date.now();
        result = true;
        break;
      }
      case "setProjectOrder": {
        const requested = Array.isArray(params.projectIds) ? params.projectIds : [];
        const known = new Set(Object.keys(projects));
        state["project-order"] = [...new Set([...requested, ...Object.keys(projects)])]
          .filter(id => known.has(id));
        result = { success: true };
        break;
      }
      case "setAppearance": {
        const id = String(params.projectId || "");
        if (!projects[id]) throw new Error("Project not found");
        const appearances = { ...state["project-appearances"] };
        if (params.appearance == null) delete appearances[id];
        else appearances[id] = params.appearance;
        state["project-appearances"] = appearances;
        result = { success: true };
        break;
      }
      case "setPinnedProjects": {
        const { projectIds } = params;
        if (projectIds !== undefined && (!Array.isArray(projectIds) ||
            !projectIds.every(id => typeof id === "string"))) {
          throw new Error("Pinned project IDs must be an array of strings");
        }
        // Keep IDs from the desktop catalog, including entries owned by other hosts.
        if (projectIds === undefined) delete state["pinned-project-ids"];
        else state["pinned-project-ids"] = [...new Set(projectIds)];
        result = { success: true };
        break;
      }
      case "setSelection": {
        const { selection } = params;
        if (selection != null && (selection.type !== "local" ||
            typeof selection.projectId !== "string" || !Object.hasOwn(projects, selection.projectId))) {
          throw new Error("Selected project is unavailable");
        }
        state["selected-project"] = selection == null ? null : {
          type: "local", projectId: selection.projectId
        };
        result = { success: true };
        break;
      }
      case "removeLocal": {
        // Official deletion first migrates every member thread to a new
        // projectless workspace. The browser backend does not yet own that
        // migration transaction, so refusing is safer than orphaning chats.
        throw Object.assign(new Error("Project deletion requires projectless thread migration"), {
          code: "BRIDGE_UNSUPPORTED_PROJECT_DELETE"
        });
      }
      case "upsertLocal": {
        const project = params.project;
        if (!project || typeof project.id !== "string") throw new Error("Invalid local project");
        const roots = validateSources(project.rootPaths);
        projects[project.id] = { ...project, rootPaths: roots, updatedAt: Date.now() };
        state["local-projects"] = projects;
        if (!state["project-order"]?.includes(project.id)) {
          state["project-order"] = [project.id, ...(state["project-order"] || [])];
        }
        result = true;
        break;
      }
      case "createOrSelectLocalProjects": {
        const created = [];
        for (const source of params.sources || []) {
          const roots = validateSources([source]);
          const now = Date.now();
          const id = randomUUID();
          projects[id] = { id, name: path.basename(roots[0]), rootPaths: roots, createdAt: now, updatedAt: now };
          state["project-order"] = [id, ...(state["project-order"] || [])];
          created.push({ projectId: id, rootPaths: roots });
        }
        state["local-projects"] = projects;
        if (created[0]) state["selected-project"] = { type: "local", projectId: created[0].projectId };
        result = created;
        break;
      }
      case "getProjectStorageCapabilities":
        return { result: { supportsPersistentAcls: true, networkOrCloud: false }, snapshot: projectSnapshot(state) };
      default:
        throw Object.assign(new Error(`Unsupported project service method: ${method}`), { code: "BRIDGE_UNSUPPORTED_PROJECT_METHOD" });
    }
    writeDocument(state);
    return { result, snapshot: projectSnapshot(state) };
  }

  return { dispatch, snapshot: () => projectSnapshot(readDocument()) };
}

module.exports = { createLocalProjects };
