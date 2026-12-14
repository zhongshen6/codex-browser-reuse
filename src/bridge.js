(() => {
  const paths = window.__codexBrowserPaths;
  const nativeFetch = window.fetch.bind(window);
  const toPublicRequest = input => {
    const raw = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
    const target = new URL(raw, location.href);
    // Preserve external fetch inputs and Request options exactly as provided.
    if (target.origin !== location.origin) return input;
    if (target.origin === location.origin && paths.basePath !== "/" &&
        /^\/(?:__bridge|__extensions|assets|apps|images|fonts)\//.test(target.pathname)) {
      target.pathname = paths.publicPath(target.pathname);
    }
    return input instanceof Request ? new Request(target.href, input) : target.href;
  };
  // Only our mounted backend receives the session's CSRF token, never external URLs.
  const fetch = (input, options = {}) => {
    const request = toPublicRequest(input);
    const target = new URL(request instanceof URL ? request.href :
      typeof request === "string" ? request : request.url, location.href);
    // A disabled frontend API must also stay local if an official module uses
    // fetch directly instead of going through electronBridge's host envelope.
    const policy = window.__codexBrowserExtensionPolicy?.beforeFetchRequest?.(target);
    if (policy?.blocked) {
      return Promise.resolve(new Response(JSON.stringify({
        error: "该前端功能已由扩展禁用", code: "FRONTEND_EXTENSION_DISABLED"
      }), { status: 410, headers: { "content-type": "application/json" } }));
    }
    const method = String(options.method || input?.method || "GET").toUpperCase();
    if (target.origin === location.origin &&
        target.pathname.startsWith(paths.publicPath("/__bridge/")) &&
        !["GET", "HEAD", "OPTIONS"].includes(method)) {
      const headers = new Headers(options.headers || (request instanceof Request ? request.headers : undefined));
      headers.set("x-codex-csrf", window.__codexBrowserCsrfToken || "");
      if (window.__codexBrowserCliGeneration) headers.set("x-codex-cli-generation", window.__codexBrowserCliGeneration);
      options = { ...options, headers };
    }
    const send = () => nativeFetch(request, options);
    return window.__codexFrontendAudit?.watchFetch(request, method, send) ?? send();
  };
  // One transport owns both bridge and official renderer requests, without recursion.
  window.fetch = fetch;
  // LAN HTTP is not a secure browser context. getRandomValues remains available
  // there, but randomUUID does not; the bundled renderer also calls randomUUID.
  if (typeof crypto.randomUUID !== "function") {
    crypto.randomUUID = () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    };
  }

  window.__codexBrowserBridgeFeatures = {
    requestOutcome: true,
    officialContextMenus: true,
    forwardDeleteAndAttachments: true,
    sidebarTouchScrollPolicy: Boolean(window.__codexBrowserSidebarTouchPolicy)
  };
  const seen = [];
  window.__codexBrowserBridgeEvents = seen;
  window.__codexBrowserErrors = [];
  const telemetryQueue = [];
  const telemetryCounts = new Map();
  const pendingTelemetry = new Map();
  let telemetrySequence = 0;
  const telemetrySafePath = (value) => {
    try {
      return new URL(String(value || ""), location.href).pathname || "/";
    } catch {
      return String(value || "").split("?")[0].slice(0, 180);
    }
  };
  const queueBridgeTelemetry = (entry) => {
    const safe = {
      at: Date.now(),
      kind: String(entry.kind || "unknown"),
      key: String(entry.key || "(unknown)").slice(0, 180),
      category: String(entry.category || "unhandled"),
      outcome: String(entry.outcome || "success"),
      status: Number.isInteger(entry.status) ? entry.status : undefined,
      // Summaries are bounded and redacted before they leave the browser.
      traceId: window.__codexBridgeDiagnostics?.traceId(entry.traceId),
      durationMs: Number.isFinite(entry.durationMs) ? Math.max(0, Math.round(entry.durationMs)) : undefined,
      error: window.__codexBridgeDiagnostics?.summarize(entry.error),
      empty: Boolean(entry.empty || entry.category === "empty-fallback"),
      fields: Array.isArray(entry.fields)
        ? entry.fields.slice(0, 32).map(value => String(value).slice(0, 80))
        : undefined
    };
    telemetryQueue.push(safe);
    const countKey = `${safe.category}\u0000${safe.kind}\u0000${safe.key}`;
    const current = telemetryCounts.get(countKey) || {
      category: safe.category, kind: safe.kind, key: safe.key,
      count: 0, errors: 0, empty: 0, lastAt: 0
    };
    current.count += 1;
    current.errors += safe.outcome === "error" ? 1 : 0;
    current.empty += safe.empty ? 1 : 0;
    current.lastAt = safe.at;
    telemetryCounts.set(countKey, current);
    if (telemetryQueue.length > 500) telemetryQueue.splice(0, telemetryQueue.length - 500);
  };
  const telemetryRequestKey = (kind, id) => `${kind}:${String(id)}`;
  const trackBridgeRequest = (kind, id, entry) => {
    entry = { ...entry, traceId: `browser-${Date.now()}-${++telemetrySequence}`, startedAt: Date.now() };
    if (id != null) pendingTelemetry.set(telemetryRequestKey(kind, id), entry);
    queueBridgeTelemetry({ ...entry, outcome: "received" });
    window.__codexFrontendAudit?.record("bridge", entry.key, "received",
      { traceId: entry.traceId, channel: kind, category: entry.category });
  };
  const finishBridgeRequest = (kind, id, outcome, status, error) => {
    const key = telemetryRequestKey(kind, id);
    const entry = pendingTelemetry.get(key);
    if (!entry) return;
    pendingTelemetry.delete(key);
    queueBridgeTelemetry({ ...entry, outcome, status, error,
      durationMs: Date.now() - entry.startedAt, fields: undefined });
    const audit = window.__codexFrontendAudit;
    const details = { traceId: entry.traceId, channel: kind, category: entry.category, status };
    if (outcome === "error") audit?.reportError("bridge", entry.key, error, details);
    else audit?.record("bridge", entry.key, "returned", details);
  };
  const bridgeTraceHeaders = (kind, id) => ({
    "content-type": "application/json",
    "x-codex-trace": pendingTelemetry.get(telemetryRequestKey(kind, id))?.traceId || ""
  });
  const flushBridgeTelemetry = async () => {
    if (!telemetryQueue.length) return;
    const batch = telemetryQueue.splice(0, 100);
    try {
      const response = await fetch("/__bridge/telemetry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: batch })
      });
      if (!response.ok) telemetryQueue.unshift(...batch);
    } catch {
      telemetryQueue.unshift(...batch);
    }
  };
  // Runtime extensions report blocked declarative or non-fetch channels here.
  // Only the origin and channel are retained; paths and payloads are excluded.
  window.addEventListener("codex-external-network-blocked", event => {
    const detail = event.detail || {};
    queueBridgeTelemetry({
      kind: "external-network-blocked",
      key: String(detail.channel || "unknown"),
      category: "extension-policy",
      outcome: "error",
      status: 410,
      fields: [detail.origin, detail.channel].filter(Boolean)
    });
  });
  setInterval(flushBridgeTelemetry, 750);
  window.__codexBridgeStats = { queue: telemetryQueue, counts: telemetryCounts, flush: flushBridgeTelemetry };
  const configuredProjects = Array.isArray(window.__codexBrowserProjects)
    ? window.__codexBrowserProjects
    : [];
  // Only the backend knows filesystem locations; never invent a machine-specific
  // demo directory when bootstrap data is missing after deployment or relocation.
  const demoRoot = window.__codexBrowserWorkspaceRoot;
  const codexHomeRoot = window.__codexBrowserCodexHome;
  let projectlessWorkspaceRoot = window.__codexBrowserProjectlessWorkspaceRoot;
  if (typeof demoRoot !== "string" || !demoRoot ||
      typeof codexHomeRoot !== "string" || !codexHomeRoot ||
      typeof projectlessWorkspaceRoot !== "string" || !projectlessWorkspaceRoot) {
    throw new Error("Backend filesystem bootstrap is missing");
  }
  const desktopSettings = { ...(window.__codexBrowserDesktopSettings || {}) };
  // An empty real project catalog stays empty; never fabricate a program project.
  const projects = configuredProjects;
  const projectState = Object.fromEntries(projects.map(project => [project.id, project]));
  const selectedProject = window.__codexBrowserSelectedProject &&
    projectState[window.__codexBrowserSelectedProject.projectId]
    ? window.__codexBrowserSelectedProject
    : null;
  const injectedAssignments = window.__codexBrowserThreadAssignments &&
    typeof window.__codexBrowserThreadAssignments === "object"
    ? window.__codexBrowserThreadAssignments
    : {};
  const injectedProjectlessThreadIds = Array.isArray(window.__codexBrowserProjectlessThreadIds)
    ? window.__codexBrowserProjectlessThreadIds
    : [];
  const sidebarProjectThreadOrders = window.__codexBrowserSidebarProjectThreadOrders &&
    typeof window.__codexBrowserSidebarProjectThreadOrders === "object"
    ? window.__codexBrowserSidebarProjectThreadOrders
    : {};
  const globalState = new Map([
    ["local-projects", projectState],
    ["selected-project", selectedProject],
    ["thread-project-assignments", injectedAssignments],
    ["projectless-thread-ids", injectedProjectlessThreadIds],
    ["thread-workspace-root-hints", window.__codexBrowserThreadPaths?.threadWorkspaceRootHints || {}],
    ["thread-projectless-output-directories", window.__codexBrowserThreadPaths?.threadProjectlessOutputDirectories || {}],
    ["project-order", window.__codexBrowserProjectOrder || projects.map(project => project.id)],
    ["sidebar-project-thread-orders", sidebarProjectThreadOrders]
  ]);
  const authoritativeGlobalStateKeys = new Set([
    "local-projects",
    "selected-project",
    "thread-project-assignments",
    "projectless-thread-ids",
    "thread-workspace-root-hints",
    "thread-projectless-output-directories",
    "project-order",
    "sidebar-project-thread-orders"
  ]);
  const browserGlobalStateStorageKey = "codex-browser-global-state";
  const queuedFollowUpsKey = "queued-follow-ups";
  const persistedAtomStorageKey = "codex-browser-persisted-atoms";
  const knownRecordAtoms = [
    "composer-prompt-drafts-v2", "composer-retained-documents-v1",
    "composer-response-annotation-drafts-v1", "mcp-global-entrypoints-v3",
    "new-task-project-by-computer", "new-task-execution-by-account-project",
    "thread-user-activity-times-v1", "recent-workspace-files-v3"
  ];
  const recordUpdateFields = new Set([
    "entries", "legacyStorageKey", "timestampField", "minNumericValue", "maxEntries", "maxBytes"
  ]);
  const isAtomRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const readPersistedAtoms = (serialized = localStorage.getItem(persistedAtomStorageKey)) => {
    try {
      const stored = JSON.parse(serialized || "{}");
      if (!isAtomRecord(stored)) return {};
      // Repair old bridge snapshots that kept an update envelope as the atom value.
      for (const key of knownRecordAtoms) {
        const update = stored[key];
        if (!isAtomRecord(update?.entries) || !Object.keys(update).every(field => recordUpdateFields.has(field))) continue;
        if (!Object.values(update.entries).every(change => change === null ||
          (isAtomRecord(change) && (Object.hasOwn(change, "value") || Object.hasOwn(change, "delete"))))) continue;
        delete stored[key];
        stored[key] = applyPersistedAtomRecord(stored, key, update);
      }
      return stored;
    } catch {}
    return {};
  };
  const equalAtomValues = (first, second) => {
    if (first === second) return true;
    if (!first || !second || typeof first !== "object" || typeof second !== "object" ||
        Array.isArray(first) !== Array.isArray(second)) return false;
    const keys = Object.keys(first);
    return keys.length === Object.keys(second).length &&
      keys.every(key => Object.hasOwn(second, key) && equalAtomValues(first[key], second[key]));
  };
  function applyPersistedAtomRecord(atoms, key, update) {
    // The renderer sends keyed changes for drafts and other shared records.
    const existing = atoms[key] ?? (typeof update.legacyStorageKey === "string" ? atoms[update.legacyStorageKey] : undefined);
    const next = Object.assign(Object.create(null), isAtomRecord(existing) ? existing : {});
    const timestamp = entry => {
      const value = entry?.[update.timestampField];
      return typeof value === "number" ? value : 0;
    };
    for (const [id, change] of Object.entries(update.entries)) {
      if (change?.expectedValue !== undefined && !equalAtomValues(next[id], change.expectedValue)) continue;
      if (change == null || Object.hasOwn(change, "delete")) {
        delete next[id];
        continue;
      }
      if (change.createOnly && Object.hasOwn(next, id)) continue;
      const guard = change.deleteIfRecordEntryMatches;
      if (guard && isAtomRecord(atoms[guard.recordKey]) &&
          Object.hasOwn(atoms[guard.recordKey], guard.entryKey) &&
          equalAtomValues(atoms[guard.recordKey][guard.entryKey], guard.expectedValue)) {
        delete next[id];
        continue;
      }
      if (update.timestampField != null && timestamp(next[id]) > timestamp(change.value)) continue;
      if (change.updateOnly && !Object.hasOwn(next, id)) continue;
      // Replacement entries count as newest when the record is size-limited.
      if (!change.updateOnly) delete next[id];
      next[id] = change.value;
    }
    if (update.minNumericValue != null) {
      for (const [id, value] of Object.entries(next)) {
        if (typeof value === "number" && value < update.minNumericValue) delete next[id];
      }
    }
    if (update.maxEntries != null) {
      const keys = Object.keys(next);
      if (update.timestampField != null) keys.sort((a, b) => timestamp(next[a]) - timestamp(next[b]));
      for (const id of keys.slice(0, Math.max(0, keys.length - update.maxEntries))) delete next[id];
    }
    if (update.maxBytes != null) {
      const encoder = new TextEncoder();
      let bytes = 2;
      for (const [id, value] of Object.entries(next).reverse()) {
        const entryBytes = encoder.encode(JSON.stringify({ [id]: value })).byteLength - 2;
        const total = bytes + entryBytes + Number(bytes > 2 && entryBytes > 0);
        if (total > update.maxBytes) delete next[id];
        else bytes = total;
      }
    }
    return next;
  }
  const savePersistedAtom = (key, value, atoms = readPersistedAtoms()) => {
    // Merge with the latest snapshot so a tab writing one atom preserves others.
    if (value === undefined) delete atoms[key];
    else Object.defineProperty(atoms, key, { value, enumerable: true, configurable: true, writable: true });
    localStorage.setItem(persistedAtomStorageKey, JSON.stringify(atoms));
  };
  function updatePersistedAtom(message) {
    const { key, value, deleted, recordUpdate } = message;
    if (typeof key !== "string" || !key) return;
    const atoms = readPersistedAtoms();
    if (isAtomRecord(recordUpdate?.entries)) {
      savePersistedAtom(key, applyPersistedAtomRecord(atoms, key, recordUpdate), atoms);
      return;
    }
    savePersistedAtom(key, deleted ? undefined : value, atoms);
  }
  const usesCurrentRenderer = !!document.querySelector('meta[name="codex-primary-runtime-preload"]');
  // Browser sign-in and workspace bootstrap cover projectless setup for this host.
  const browserOnboardingDefaults = usesCurrentRenderer
    ? { "electron:onboarding-projectless-completed": true } : {};
  const executionSystemInfo = {
    platform: "win32",
    osVersion: "10.0.0",
    osRelease: "10.0.0",
    isSystemBackdropSupported: false,
    isVsCodeRunningInsideWsl: false,
    isCodexRunningInsideWsl: false,
    windowsAccountType: null
  };
  const unreadThreadStateKey = "unread-thread-ids-by-host-v1";
  // Keep the same host-to-thread-list shape as the official renderer so an
  // already unread conversation remains unread across browser reloads.
  const readUnreadThreadState = atoms => {
    const state = atoms[unreadThreadStateKey];
    if (!state || typeof state !== "object" || Array.isArray(state)) return {};
    return Object.fromEntries(
      Object.entries(state).map(([hostId, ids]) => [
        hostId,
        Array.isArray(ids) ? ids.filter(id => typeof id === "string") : []
      ])
    );
  };
  let publishClientEvent;
  const publishUnread = params => {
    if (publishClientEvent) publishClientEvent("thread-read-state-changed", params);
    else notify("thread-read-state-changed", params);
  };
  const setThreadUnread = (hostId, threadId, hasUnreadTurn) => {
    if (!threadId) return false;
    const atoms = readPersistedAtoms();
    const unreadThreadIdsByHost = readUnreadThreadState(atoms);
    const key = typeof hostId === "string" && hostId ? hostId : "local";
    const current = new Set(Object.hasOwn(unreadThreadIdsByHost, key) ? unreadThreadIdsByHost[key] : []);
    if (current.has(threadId) === hasUnreadTurn) return false;
    if (hasUnreadTurn) current.add(threadId);
    else current.delete(threadId);
    savePersistedAtom(unreadThreadStateKey, { ...unreadThreadIdsByHost, [key]: [...current] }, atoms);
    return true;
  };
  const clearThreadUnread = (hostId, threadId) => {
    if (!setThreadUnread(hostId, threadId, false)) return;
    publishUnread({
      hostId: hostId || "local",
      conversationId: threadId,
      hasUnreadTurn: false
    });
  };
  window.addEventListener("storage", event => {
    if (event.key !== persistedAtomStorageKey && event.key !== null) return;
    const previous = readUnreadThreadState(readPersistedAtoms(event.oldValue));
    const current = readUnreadThreadState(readPersistedAtoms(event.newValue));
    // Deliver only transitions. The receiving renderer updates its own atom.
    for (const hostId of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      const before = new Set(Object.hasOwn(previous, hostId) ? previous[hostId] : []);
      const after = new Set(Object.hasOwn(current, hostId) ? current[hostId] : []);
      for (const conversationId of before) {
        if (!after.has(conversationId)) publishUnread({ hostId, conversationId, hasUnreadTurn: false });
      }
      for (const conversationId of after) {
        if (!before.has(conversationId)) publishUnread({ hostId, conversationId, hasUnreadTurn: true });
      }
    }
  });
  function readPersistedGlobalState(serialized) {
    try { return JSON.parse(serialized || "{}") || {}; } catch { return {}; }
  }
  function readQueuedFollowUps() {
    // The renderer takes a browser-wide lock before each read-modify-write.
    // Read the backing store so that a second tab sees the previous write.
    return readPersistedGlobalState(localStorage.getItem(browserGlobalStateStorageKey))[queuedFollowUpsKey] ?? {};
  }
  for (const [key, value] of Object.entries(
    readPersistedGlobalState(localStorage.getItem(browserGlobalStateStorageKey))
  )) {
    if (!authoritativeGlobalStateKeys.has(key)) globalState.set(key, value);
  }
  const appearanceStorageKey = "codex-browser-appearance-settings";
  let browserAppearance = {};
  try {
    browserAppearance = JSON.parse(localStorage.getItem(appearanceStorageKey) || "{}");
  } catch {}
  const systemDarkTheme = matchMedia("(prefers-color-scheme: dark)");
  const applyBrowserAppearance = () => {
    const root = document.documentElement;
    const uiSize = Number(browserAppearance.uiFontSize ?? desktopSettings.sansFontSize);
    const chatSize = Number(browserAppearance.chatFontSize);
    const codeSize = Number(browserAppearance.codeFontSize ?? desktopSettings.codeFontSize);
    let style = document.getElementById("codex-browser-appearance-overrides");
    if (!style) {
      style = document.createElement("style");
      style.id = "codex-browser-appearance-overrides";
      document.head.appendChild(style);
    }
    style.textContent = [
      Number.isFinite(uiSize) && uiSize >= 10 && uiSize <= 24
        ? `:root { --font-ui-size: ${uiSize}px !important; }`
        : "",
      Number.isFinite(chatSize) && chatSize >= 10 && chatSize <= 32
        ? `:root { --codex-chat-font-size-override: ${chatSize}px !important; }`
        : "",
      Number.isFinite(codeSize) && codeSize >= 9 && codeSize <= 32
        ? `:root { --font-code-size: ${codeSize}px !important; --codex-chat-code-font-size-override: ${codeSize}px !important; }`
        : ""
    ].filter(Boolean).join("\n");
    if (Number.isFinite(uiSize) && uiSize >= 10 && uiSize <= 24) {
      root.style.setProperty("--font-ui-size", `${uiSize}px`);
    }
    if (Number.isFinite(chatSize) && chatSize >= 10 && chatSize <= 32) {
      root.style.setProperty("--codex-chat-font-size-override", `${chatSize}px`);
    }
    if (Number.isFinite(codeSize) && codeSize >= 9 && codeSize <= 32) {
      root.style.setProperty("--font-code-size", `${codeSize}px`);
      root.style.setProperty("--codex-chat-code-font-size-override", `${codeSize}px`);
    }
    const theme = desktopSettings.appearanceTheme;
    // Packaged CSS needs a concrete theme to select one lightningcss color branch.
    root.dataset.theme = theme === "light" || theme === "dark"
      ? theme
      : systemDarkTheme.matches ? "dark" : "light";
    if (desktopSettings["reduced-motion-preference"] === "on") {
      root.dataset.reducedMotion = "true";
    } else {
      delete root.dataset.reducedMotion;
    }
  };
  systemDarkTheme.addEventListener("change", () => {
    if (desktopSettings.appearanceTheme === "system") applyBrowserAppearance();
  });
  let browserContextMenu = null;
  let browserContextMenuPoint = { x: 12, y: 12 };
  // Keep the native-menu anchor point; the official renderer supplies the menu items and actions.
  document.addEventListener("contextmenu", (event) => {
    browserContextMenuPoint = { x: event.clientX, y: event.clientY };
  }, true);
  const closeBrowserContextMenu = () => {
    browserContextMenu?.remove();
    browserContextMenu = null;
  };
  const showBrowserContextMenu = (items) => new Promise(resolve => {
    closeBrowserContextMenu();
    // Keep the renderer's file actions; expose its saveCopy action with an
    // explicit browser-download label as well as the original Save As label.
    const menuItems = [];
    for (const item of items || []) {
      menuItems.push(item);
      if (item.id === "workspace-file-save-as") {
        menuItems.push({ ...item, label: "下载" });
      }
    }
    queueBridgeTelemetry({ kind: "ui-action", key: "context-menu", category: "local-bridge",
      outcome: "received", fields: menuItems.filter(item => item.id).map(item => item.id) });
    const root = document.createElement("div");
    root.dataset.browserReuseContextMenu = "true";
    root.setAttribute("role", "menu");
    root.style.cssText = [
      "position:fixed", "z-index:2147483647", "min-width:196px",
      "max-width:360px", "padding:5px", "border:1px solid var(--color-border, #d9d9d9)",
      "border-radius:10px", "background:var(--color-surface, #fff)",
      "box-shadow:0 12px 32px rgba(0,0,0,.18)", "font:13px/18px system-ui,sans-serif",
      "color:var(--color-text, #222)"
    ].join(";");
    const finish = (item) => {
      closeBrowserContextMenu();
      queueBridgeTelemetry({ kind: "ui-action", key: `context-menu:${item?.id || "dismiss"}`,
        category: "local-bridge", outcome: "success" });
      resolve(item ? { id: item.id } : {});
    };
    const renderItems = (list, parent, level = 0) => {
      for (const item of list || []) {
        if (item.type === "separator") {
          const separator = document.createElement("div");
          separator.style.cssText = "height:1px;margin:5px 4px;background:var(--color-border,#e5e5e5)";
          parent.appendChild(separator);
          continue;
        }
        const row = document.createElement("div");
        row.setAttribute("role", "menuitem");
        row.tabIndex = -1;
        row.textContent = `${item.checked ? "✓ " : ""}${item.label || item.id || ""}`;
        row.style.cssText = [
          "position:relative", "display:flex", "align-items:center", "min-height:30px",
          "padding:5px 10px", "border-radius:6px", "white-space:nowrap",
          "cursor:" + (item.enabled === false ? "default" : "pointer"),
          "opacity:" + (item.enabled === false ? ".45" : "1")
        ].join(";");
        if (item.submenu?.length) {
          row.textContent += "  ›";
          const submenu = document.createElement("div");
          submenu.setAttribute("role", "menu");
          submenu.style.cssText = [
            "display:none", "position:absolute", "left:calc(100% - 4px)", "top:-5px",
            "min-width:196px", "padding:5px", "border:1px solid var(--color-border,#d9d9d9)",
            "border-radius:10px", "background:var(--color-surface,#fff)",
            "box-shadow:0 12px 32px rgba(0,0,0,.18)"
          ].join(";");
          renderItems(item.submenu, submenu, level + 1);
          row.appendChild(submenu);
          row.addEventListener("mouseenter", () => { submenu.style.display = "block"; });
          row.addEventListener("mouseleave", () => { submenu.style.display = "none"; });
        }
        row.addEventListener("mouseenter", () => {
          if (item.enabled !== false) row.style.background = "var(--color-background-primary-ghost-hover,#f1f1f1)";
        });
        row.addEventListener("mouseleave", () => { row.style.background = ""; });
        row.addEventListener("click", event => {
          event.stopPropagation();
          if (item.enabled !== false && !item.submenu?.length) finish(item);
        });
        parent.appendChild(row);
      }
    };
    renderItems(menuItems, root);
    document.body.appendChild(root);
    browserContextMenu = root;
    const rect = root.getBoundingClientRect();
    root.style.left = `${Math.max(4, Math.min(browserContextMenuPoint.x, innerWidth - rect.width - 4))}px`;
    root.style.top = `${Math.max(4, Math.min(browserContextMenuPoint.y, innerHeight - rect.height - 4))}px`;
    const dismiss = event => {
      if (!root.contains(event.target)) {
        document.removeEventListener("pointerdown", dismiss, true);
        finish(null);
      }
    };
    setTimeout(() => document.addEventListener("pointerdown", dismiss, true), 0);
    root.addEventListener("keydown", event => {
      if (event.key === "Escape") finish(null);
    });
  });
  // Only native browser formats belong to external Open In targets. Office
  // files use the official artifact panel rather than downloading a raw ZIP.
  const browserRenderableExtensions = new Set([
    "html", "htm", "pdf", "svg", "png", "jpg", "jpeg", "gif", "bmp", "avif", "ico", "webp",
    "txt", "md", "csv", "tsv", "json", "ipynb", "xml", "yaml", "yml", "toml", "log", "tex",
    "c", "h", "cpp", "hpp", "rs", "py", "java", "go", "js", "mjs", "ts", "tsx", "jsx", "sh", "ps1",
    "aac", "flac", "m4a", "mp3", "mp4a", "oga", "ogg", "opus", "wav", "mp4", "webm", "ogv"
  ]);
  const isBrowserRenderableFile = (filePath) => {
    const extension = String(filePath || "")
      .split(/[?#]/, 1)[0]
      .split(".")
      .pop()
      ?.toLowerCase();
    return browserRenderableExtensions.has(extension);
  };
  const openFileManager = async (filePath) => {
    const response = await fetch("/__bridge/open-file-manager", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: filePath })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true) {
      throw new Error(result.error || "file manager open failed");
    }
    queueBridgeTelemetry({ kind: "ui-action", key: "open-file-manager",
      category: "local-bridge", outcome: "submitted" });
    return true;
  };
  const downloadWorkspaceFile = async (filePath) => {
    if (typeof filePath !== "string" || !filePath) {
      throw new Error("download path is required");
    }
    // The server resolves the file within the allowed workspace roots and
    // responds with Content-Disposition: attachment for the browser to save.
    const link = document.createElement("a");
    link.href = paths.publicPath(`/__bridge/local-file?download=1&path=${encodeURIComponent(filePath)}`);
    link.download = filePath.replaceAll("\\", "/").split("/").pop().replace(/:\d+$/, "");
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    queueBridgeTelemetry({ kind: "ui-action", key: "download-workspace-file",
      category: "local-bridge", outcome: "submitted" });
    return true;
  };
  applyBrowserAppearance();
  requestAnimationFrame(() => applyBrowserAppearance());
  setTimeout(() => applyBrowserAppearance(), 250);
  setTimeout(() => applyBrowserAppearance(), 1000);
  const saveBrowserAppearance = () => {
    localStorage.setItem(appearanceStorageKey, JSON.stringify(browserAppearance));
    applyBrowserAppearance();
  };
  function writeBrowserGlobalState(key, value) {
    if (!authoritativeGlobalStateKeys.has(key)) {
      // Persist only this change so a stale tab cannot overwrite another tab's queue.
      const persisted = readPersistedGlobalState(localStorage.getItem(browserGlobalStateStorageKey));
      localStorage.setItem(browserGlobalStateStorageKey, JSON.stringify({ ...persisted, [key]: value }));
    }
    globalState.set(key, value);
    if (key === "appearance-settings" && value && typeof value === "object") {
      browserAppearance = { ...browserAppearance, ...value };
      saveBrowserAppearance();
    }
    if (["uiFontSize", "chatFontSize", "codeFontSize"].includes(key)) {
      browserAppearance = { ...browserAppearance, [key]: value };
      saveBrowserAppearance();
    }
    return { success: true };
  }
  async function requestQueuedSendLock(operation, body) {
    const response = await fetch(`/__bridge/queued-follow-up-send-lock/${operation}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body
    });
    return { response, result: await response.json() };
  }
  let threadAssignments = { ...injectedAssignments };
  let projectlessThreadIds = new Set(injectedProjectlessThreadIds);
  const threadProjectStateKeys = {
    threadAssignments: "thread-project-assignments",
    projectlessThreadIds: "projectless-thread-ids",
    threadWorkspaceRootHints: "thread-workspace-root-hints",
    threadProjectlessOutputDirectories: "thread-projectless-output-directories"
  };
  const applyThreadProjectState = (state, changed = false) => {
    threadAssignments = { ...state.threadAssignments };
    projectlessThreadIds = new Set(state.projectlessThreadIds || []);
    for (const [name, key] of Object.entries(threadProjectStateKeys)) {
      globalState.set(key, state[name]);
    }
    if (changed) reply({ type: "global-state-updated", keys: Object.values(threadProjectStateKeys) });
  };
  const threadProjectStateRequest = async payload => {
    // Backend state is authoritative across refreshes, devices and restarts.
    const response = await fetch("/__bridge/thread-project-state", {
      method: payload ? "POST" : "GET", cache: "no-store",
      headers: { "content-type": "application/json" },
      ...(payload ? { body: JSON.stringify(payload) } : {})
    });
    const state = await response.json();
    if (!response.ok) throw new Error(state.error || "Thread membership save failed");
    applyThreadProjectState(state, Boolean(payload));
    return state;
  };
  const applyProjectSnapshot = (snapshot) => {
    if (!snapshot || !Array.isArray(snapshot.projects)) return;
    for (const key of Object.keys(projectState)) delete projectState[key];
    for (const project of snapshot.projects) projectState[project.id] = project;
    projects.splice(0, projects.length, ...snapshot.projects);
    globalState.set("local-projects", { ...projectState });
    globalState.set("project-order", snapshot.projectOrder || projects.map(project => project.id));
    globalState.set("selected-project", snapshot.selectedProject || null);
    globalState.set("project-appearances", snapshot.projectAppearances || {});
    globalState.set("pinned-project-ids", snapshot.pinnedProjectIds || []);
  };
  let pendingProjectSnapshot;
  function readProjectSnapshot() {
    // The renderer often loads all catalog and presentation fields together.
    if (!pendingProjectSnapshot) {
      const read = fetch("/__bridge/projects").then(async response => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Project read failed");
        return payload.result;
      }).finally(() => {
        if (pendingProjectSnapshot === read) pendingProjectSnapshot = undefined;
      });
      pendingProjectSnapshot = read;
    }
    return pendingProjectSnapshot;
  }
  const projectRequest = async (method, params = {}) => {
    const response = await fetch("/__bridge/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, params })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "project request failed");
    // A read begun before a write cannot satisfy the renderer's next refetch.
    pendingProjectSnapshot = undefined;
    applyProjectSnapshot(payload.snapshot);
    return payload.result;
  };
  const assignmentForProject = (projectId) => projectId == null
    ? null
    : { projectKind: "local", projectId };
  const threadWorkingDirectories = new Map();
  const recordThreadProject = (thread) => {
    if (thread?.id && thread.cwd) threadWorkingDirectories.set(thread.id, thread.cwd);
    if (!thread?.id || projectlessThreadIds.has(thread.id)) return;
    const projectId = thread.projectId ||
      threadAssignments[thread.id]?.projectId;
    if (!projectId || !projectState[projectId]) return;
    threadAssignments[thread.id] = assignmentForProject(projectId);
    // Response metadata may populate the current view, but only the official
    // membership service is allowed to persist a change of project ownership.
    globalState.set("thread-project-assignments", threadAssignments);
  };
  const recordThreadProjects = (threads) => {
    for (const thread of threads || []) recordThreadProject(thread);
  };
  const workerListeners = new Map();
  const terminalHostListeners = new Set();
  const pendingMcpRequests = new Map();
  const reply = (message) => {
    if (message?.type === "mcp-response") {
      const request = pendingTelemetry.get(telemetryRequestKey("mcp-request", message.message?.id));
      const audit = window.__codexFrontendAudit;
      if (audit && request) {
        const result = message.message;
        if (result?.error) {
          audit.reportError("cli", request.key, result.error, { traceId: request.traceId });
        } else {
          audit.record("cli", request.key, "returned", { traceId: request.traceId, result: audit.shape(result?.result) });
        }
      }
      finishBridgeRequest(
        "mcp-request", message.message?.id,
        message.message?.error ? "error" : "success", undefined, message.message?.error
      );
      const pending = pendingMcpRequests.get(String(message.message?.id));
      if (pending) {
        pendingMcpRequests.delete(String(message.message?.id));
        if (!message.message?.error &&
            (pending.method === "thread/read" || pending.method === "thread/resume")) {
          clearThreadUnread(pending.hostId, pending.params.threadId);
        }
      }
    } else if (message?.type === "fetch-response") {
      let error;
      if (message.responseType === "error" || message.status >= 400) {
        try { error = JSON.parse(message.bodyJsonString); }
        catch { error = { message: "Host response failed without a JSON error" }; }
      }
      finishBridgeRequest(
        "fetch", message.requestId,
        message.responseType === "error" || message.status >= 400 ? "error" : "success",
        message.status, error
      );
    }
    window.postMessage(message, window.location.origin);
  };
  const notificationClientId = crypto.randomUUID();
  const reportWindowFocus = (closed = false) => {
    const focused = document.hasFocus() && document.visibilityState === "visible";
    // The official renderer consumes this event for focus-aware UI behavior.
    reply({ type: "electron-window-focus-changed", isFocused: focused,
      occurredAtMs: Date.now() });
    const threadId = paths.internalPath(location.pathname).match(/^\/local\/([^/]+)/)?.[1] || null;
    const payload = JSON.stringify({
      clientId: notificationClientId, focused, visible: document.visibilityState === "visible",
      threadId, closed
    });
    // Keepalive supports pagehide while still carrying the CSRF request header.
    fetch("/__bridge/notifications/presence", {
      method: "POST", headers: { "content-type": "application/json" }, body: payload,
      keepalive: closed
    }).catch(() => {});
  };
  // Heartbeats expire server-side if a browser crashes without pagehide.
  window.addEventListener("focus", () => reportWindowFocus());
  window.addEventListener("blur", () => reportWindowFocus());
  document.addEventListener("visibilitychange", () => reportWindowFocus());
  window.addEventListener("pagehide", () => reportWindowFocus(true));
  setInterval(reportWindowFocus, 2000);
  // The official renderer keeps its own memory history. Mirror its navigation
  // without forcing a reload; popstate replays the URL into that same router.
  window.__codexBrowserRouteChanged = (route, action) => {
    const path = paths.publicPath(`${route.pathname}${route.search || ""}${route.hash || ""}`);
    if (path === `${location.pathname}${location.search}${location.hash}`) return;
    const method = action === "REPLACE" ? "replaceState" : "pushState";
    history[method](null, "", path);
  };
  window.addEventListener("popstate", () => {
    const path = `${paths.internalPath(location.pathname)}${location.search}${location.hash}`;
    if (usesCurrentRenderer) reply({ type: "navigate-to-route", path, replace: true });
    else window.__codexBrowserNavigate?.(path);
  });
  const terminalRequest = async (method, params = {}) => {
    const response = await fetch("/__bridge/worker", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workerId: "terminal",
        request: { id: crypto.randomUUID(), method, params }
      })
    });
    const result = await response.json();
    if (result.type !== "ok") throw new Error(result.error?.message || "terminal request failed");
    return result.value;
  };
  const localFileRequest = async (operation, filePath, options = {}) => {
    const response = await fetch("/__bridge/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ operation, path: filePath, ...options })
    });
    const payload = await response.json();
    if (response.status === 409 && operation === "save-text" && payload.outcome === "conflict") {
      return payload;
    }
    if (!response.ok) throw new Error(payload.error || "local file request failed");
    return payload;
  };
  async function requestDesktopSettings(values) {
    const saving = values !== undefined;
    const response = await fetch("/__bridge/settings", {
      method: saving ? "POST" : "GET",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      ...(saving ? { body: JSON.stringify(values) } : {})
    });
    const settings = await response.json();
    if (response.ok && settings && typeof settings === "object") {
      // Remove reset values before applying the settings to this page.
      for (const key of Object.keys(desktopSettings)) delete desktopSettings[key];
      Object.assign(desktopSettings, settings);
      applyBrowserAppearance();
    }
    return { response, settings };
  }
  const rewriteLocalImages = (root = document) => {
    const images = root instanceof HTMLImageElement ? [root] : root.querySelectorAll?.("img") || [];
    for (const image of images) {
      const source = image.getAttribute("src");
      if (!source?.startsWith("app://fs/@fs/")) continue;
      const localPath = decodeURIComponent(source.slice("app://fs/@fs/".length));
       image.src = paths.publicPath(`/__bridge/local-image?path=${encodeURIComponent(localPath)}`);
    }
  };
  const imageObserver = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") rewriteLocalImages(record.target);
      else for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) rewriteLocalImages(node);
      }
    }
  });
  imageObserver.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  rewriteLocalImages();
  window.__codexBrowserFiles = {
    stat: (filePath) => localFileRequest("stat", filePath),
    read: (filePath) => localFileRequest("read", filePath),
    list: (directoryPath) => localFileRequest("list", directoryPath),
  };
  let workspaceRootPickerPending = false;
  const chooseWorkspaceRoot = async (message) => {
    // A browser directory handle cannot identify a directory on the backend.
    // Return the verified backend path through the official picker event.
    if (workspaceRootPickerPending) return;
    workspaceRootPickerPending = true;
    try {
      if (message.hostId != null && message.hostId !== "local") {
        throw new Error("\u6682\u4e0d\u652f\u6301\u9009\u62e9\u8fdc\u7a0b\u8bbe\u5907\u6587\u4ef6\u5939");
      }
      const input = window.prompt("\u8bf7\u8f93\u5165\u540e\u7aef\u7535\u8111\u4e0a\u7684\u6587\u4ef6\u5939\u7edd\u5bf9\u8def\u5f84", "");
      if (input == null || !input.trim()) {
        reply({ type: "workspace-root-option-add-canceled" });
        return;
      }
      let root = input.trim();
      if (root.startsWith('"') && root.endsWith('"')) root = root.slice(1, -1);
      if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(root)) {
        throw new Error("\u8bf7\u8f93\u5165\u6587\u4ef6\u5939\u7684\u7edd\u5bf9\u8def\u5f84");
      }
      const file = await localFileRequest("stat", root);
      if (file.kind !== "directory") {
        throw new Error("\u8be5\u8def\u5f84\u4e0d\u662f\u6587\u4ef6\u5939");
      }
      reply({ type: "workspace-root-option-picked", root: file.path });
    } catch (error) {
      // Failed validation must never add a source or create a directory.
      window.alert(String(error?.message || error));
      reply({ type: "workspace-root-option-add-canceled" });
    } finally {
      workspaceRootPickerPending = false;
    }
  };
  const realMethods = new Set([
    "config/read", "configRequirements/read", "account/read", "getAuthStatus",
    // These account methods are implemented by the local app-server. Keep
    // their official response payloads intact instead of synthesizing plan
    // or quota values in the browser host.
    "account/rateLimits/read", "account/usage/read", "account/gatewayOAuth/read",
    "account/workspaceMessages/read", "getConversationSummary",
    "model/list", "collaborationMode/list", "mcpServerStatus/list",
    "experimentalFeature/list", "permissionProfile/list", "plugin/list",
    "plugin/installed", "app/list", "skills/list",
    "thread/list", "thread/start", "thread/read", "thread/resume", "thread/fork",
    "thread/rollback", "thread/stop", "thread/compact/start",
    "thread/delete", "thread/unsubscribe", "thread/attachment/list", "thread/goal/get",
    // Editing the latest user turn reverts it before submitting the replacement.
    "thread/revert",
    "thread/name/set", "thread/interrupt", "thread/archive", "thread/unarchive",
    "turn/start", "turn/interrupt", "turn/steer", "turn/compact/start",
    "thread/items/list", "thread/turns/list", "thread/timeline/list",
    "thread/loaded/list", "thread/tokenUsage/read",
    "fuzzyFileSearch/sessionStart", "fuzzyFileSearch/sessionUpdate",
    "fuzzyFileSearch/sessionStop",
    "fs/readFile", "fs/writeFile", "fs/createDirectory", "fs/getMetadata",
    "fs/readDirectory", "fs/remove", "fs/copy", "fs/watch", "fs/unwatch",

    // Forward the CLI-owned project and thread organization protocol. The
    // browser host still keeps its compatibility mapping for legacy UI
    // endpoints, but these RPCs now use the app-server as the source of truth.
    "project/list", "project/read", "project/create", "project/import",
    "project/update", "project/move", "project/delete",
    "thread/increment_elicitation", "thread/decrement_elicitation",
    "thread/goal/set", "thread/goal/clear",
    "thread/queue/add", "thread/queue/list", "thread/queue/update",
    "thread/queue/delete", "thread/queue/reorder", "thread/queue/start",
    "thread/metadata/update", "thread/readState/update", "thread/attachment/add",
    "thread/attachment/remove", "thread/section/move",
    "thread/settings/update", "thread/memoryMode/set",
    "thread/search", "thread/searchOccurrences", "thread/inject_items",
    "thread/shellCommand", "thread/approveGuardianDeniedAction",
    "thread/backgroundTerminals/clean", "thread/backgroundTerminals/list",
    "thread/backgroundTerminals/terminate",
    "threadSection/list", "threadSection/create", "threadSection/update",
    "threadSection/delete",
    "memory/status", "memory/reset", "rollout/compress",
    "turn/settings/update",
    "thread/realtime/start", "thread/realtime/appendAudio",
    "thread/realtime/appendText", "thread/realtime/appendSpeech",
    "thread/realtime/stop", "thread/realtime/listVoices",
    "fuzzyFileSearch",

    // Configuration, skills, plugins, apps, and MCP are CLI-owned state.
    // Keeping them on the same RPC path prevents the browser host from
    // inventing partial response shapes when the CLI already knows them.
    "config/value/write", "config/batchWrite", "config/mcpServer/reload",
    "skills/extraRoots/set", "skills/config/write",
    "hooks/list", "marketplace/add", "marketplace/remove",
    "marketplace/upgrade", "plugin/search", "plugin/reconcile",
    "plugin/read", "plugin/skill/read", "plugin/install", "plugin/uninstall",
    "plugin/share/save", "plugin/share/updateTargets", "plugin/share/list",
    "plugin/share/checkout", "plugin/share/delete",
    "app/read", "app/installed",
    "mcpServer/resource/read", "mcpServer/event/stream/start",
    "mcpServer/event/stream/stop", "mcpServer/tool/call",
    "mcpServer/oauth/login",

    // These are executable capabilities owned by the local CLI process.
    // The app-server remains responsible for policy and approval handling.
    "command/exec", "command/exec/write", "command/exec/terminate",
    "command/exec/resize", "process/spawn", "process/writeStdin",
    "process/kill", "process/resizePty", "environment/add",
    "environment/info", "environment/status",

    // Account, authentication, diagnostics, review, and capability RPCs
    // are forwarded when the installed CLI exposes them.
    "server/diagnostics", "userVerification/status",
    "userVerification/enroll", "userVerification/delete",
    "userVerification/verify", "userVerification/cancel",
    "account/login/start", "account/login/cancel", "account/logout",
    "account/bedrock/discover", "account/bedrock/setup",
    "account/rateLimitResetCredit/consume",
    "account/sendAddCreditsNudgeEmail", "feedback/upload",
    "externalAgentConfig/detect", "externalAgentConfig/import",
    "externalAgentConfig/import/recordHistory",
    "externalAgentConfig/import/readHistories", "gitDiffToRemote",
    "modelProvider/capabilities/read", "modelProvider/config/write",
    "modelProvider/default/set", "modelProvider/list", "review/start",
    "experimentalFeature/enablement/set",
    "windowsSandbox/setupStart", "windowsSandbox/readiness",
    "remoteControl/enable", "remoteControl/disable",
    "remoteControl/status/read", "remoteControl/pairing/start",
    "remoteControl/pairing/status", "remoteControl/client/list",
    "remoteControl/client/revoke"
  ]);
  const exampleFetchPaths = [
    "/account-info", "/os-info", "/is-copilot-api-available",
    "/codex-home",
    "/locale-info"
  ];
  // Verified desktop-host contracts; all other requests keep explicit errors.
  const hostFetchPaths = [
    "/ensure-directory", "/paths-exist", "/git-origins", "/workspace-root-options", "/worktree-shell-environment-config",
    "/codex-command-keymap-state", "/email-domain-mail-provider", "/ambient-suggestions",
    "/home-directory",
    "/set-remote-control-connections-enabled", "/set-remote-wsl-connections-enabled",
    "/projectless-thread-cwd", "/projectless-workspace-root",
    "/wsl-bash-availability", "/third-party-notices"
  ];
  const classifyMcp = (method) =>
    realMethods.has(method) ? "real-forward" : "unhandled";
  const classifyFetch = (url) => {
    const pathName = telemetrySafePath(url);
    if (hostFetchPaths.some(path => pathName.endsWith(path)) ||
        ["/get-copilot-api-proxy-info", "/mcp-codex-config",
          "/global-dictation-hotkey-state", "/save-file"].some(path => pathName.endsWith(path))) {
      return "local-bridge";
    }
    if (pathName.endsWith("/codex-agents-md") ||
        pathName.endsWith("/codex-agents-md-save") ||
        pathName.endsWith("/developer-instructions") ||
        pathName.endsWith("/workspace-directory-entries") ||
        pathName.endsWith("/read-file-metadata") ||
        pathName.endsWith("/read-file") ||
        pathName.endsWith("/read-file-binary") ||
        pathName.includes("/fs/") ||
        pathName.endsWith("/list-directory") ||
        pathName.endsWith("/file-info") ||
        pathName.endsWith("/set-setting") ||
        pathName.endsWith("/set-settings") ||
        pathName.endsWith("/get-setting") ||
        pathName.endsWith("/get-settings") ||
        pathName.endsWith("/set-thread-pinned") ||
        pathName.endsWith("/set-pinned-threads-order") ||
        pathName.endsWith("/list-pinned-threads") ||
        pathName.endsWith("/queued-follow-up-send-lock-acquire") ||
        pathName.endsWith("/queued-follow-up-send-lock-release") ||
        pathName.endsWith("/get-global-state") ||
        pathName.endsWith("/set-global-state")) return "local-bridge";
    if (exampleFetchPaths.some(path => pathName.endsWith(path))) return "example-fallback";
    return "unhandled";
  };
  let notificationCursor = 0;
  let requestCursor = 0;
  let workerEventCursor = 0;
  let notificationsPending = false;
  let requestsPending = false;
  let workerEventsPending = false;
  // HTTP acknowledgements must not settle the renderer's long-lived worker RPC.
  const pendingWorkerRequests = new Map();
  const workerClientId = crypto.randomUUID();
  window.addEventListener("pagehide", () => {
    for (const [id, workerId] of pendingWorkerRequests) {
      fetch("/__bridge/worker-cancel", {
        method: "POST", keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workerId, id })
      }).catch(() => {});
    }
  });
  const pollRealNotifications = async () => {
    if (notificationsPending) return;
    notificationsPending = true;
    try {
      const response = await fetch(`/__bridge/notifications?after=${notificationCursor}`, { cache: "no-store" });
      const payload = await response.json();
      notificationCursor = payload.cursor || notificationCursor;
      // Reuse notification polling to coordinate runtime-only plugins across tabs.
      if (payload.runtime) window.dispatchEvent(new CustomEvent("codex:cli-runtime-state", { detail: payload.runtime }));
      for (const entry of payload.notifications || []) {
        recordThreadProject(entry.message?.params?.thread);
        reply({ type: "mcp-notification", hostId: "local", ...entry.message });
      }
    } catch {} finally {
      notificationsPending = false;
    }
  };
  setInterval(pollRealNotifications, 250);
  const pollRealRequests = async () => {
    if (requestsPending) return;
    requestsPending = true;
    try {
      const response = await fetch(`/__bridge/requests?after=${requestCursor}`, { cache: "no-store" });
      const payload = await response.json();
      requestCursor = payload.cursor || requestCursor;
      for (const entry of payload.requests || []) {
        reply({
          type: "mcp-request",
          hostId: "local",
          request: entry.message
        });
      }
    } catch {} finally {
      requestsPending = false;
    }
  };
  setInterval(pollRealRequests, 250);
  const pollWorkerEvents = async () => {
    if (workerEventsPending) return;
    workerEventsPending = true;
    try {
      const response = await fetch(`/__bridge/worker-events?after=${workerEventCursor}&clientId=${workerClientId}`, { cache: "no-store" });
      const payload = await response.json();
      workerEventCursor = payload.cursor || workerEventCursor;
      for (const entry of payload.events || []) {
        if (entry.workerId === "terminal") {
          for (const listener of terminalHostListeners) {
            try {
              const delivered = listener(entry.event);
              if (delivered?.catch) delivered.catch(error =>
                window.__codexBrowserErrors.push(String(error?.stack || error)));
            } catch (error) {
              window.__codexBrowserErrors.push(String(error?.stack || error));
              terminalHostListeners.delete(listener);
              listener[Symbol.dispose]?.();
            }
          }
        }
        for (const listener of workerListeners.get(entry.workerId) || []) {
          // Detached subscriptions finish on this channel, not their HTTP ack.
          const message = entry.event.type === "worker-response" ? entry.event : {
            type: "worker-event",
            workerId: entry.workerId,
            event: entry.event
          };
          if (message.type === "worker-response") pendingWorkerRequests.delete(message.response.id);
          listener(message);
        }
      }
    } catch {} finally {
      workerEventsPending = false;
    }
  };
  setInterval(pollWorkerEvents, 150);
  const notify = (method, params) => reply({
    type: "mcp-notification", hostId: "local", method, params
  });
  window.addEventListener("error", (event) => {
    window.__codexBrowserErrors.push(String(event.message));
  });
  window.addEventListener("unhandledrejection", (event) => {
    window.__codexBrowserErrors.push(String(event.reason));
  });
  window.codexWindowType = "electron";
  const record = (message) => {
    // Extensions may reject a host-only UI request before it reaches the
    // backend. The response keeps the renderer promise finite and explicit.
    const policy = window.__codexBrowserExtensionPolicy?.beforeBridgeMessage?.(message);
    if (policy?.blocked) {
      // Heartbeats carry state updates and expect no reply when automation is disabled.
      const droppedHeartbeat = policy.reason === "automations-disabled" &&
        message?.type === "heartbeat-automation-thread-state-changed";
      queueBridgeTelemetry({
        kind: message?.type || "unknown",
        key: policy.reason || "extension-blocked",
        category: "extension-policy",
        outcome: droppedHeartbeat ? "blocked" : "error",
        status: droppedHeartbeat ? undefined : 410,
        fields: policy.fields
      });
      if (droppedHeartbeat) {
        window.__codexFrontendAudit?.record("policy", message.type, "blocked");
      }
      if (message?.type === "fetch" && message.requestId != null) {
        reply({
          type: "fetch-response",
          responseType: "error",
          requestId: message.requestId,
          status: 410,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({
            error: "该前端功能已由扩展禁用",
            code: "FRONTEND_EXTENSION_DISABLED"
          })
        });
      }
      if (message?.type === "worker-request" && message.request?.id != null) {
        // Worker callers have their own response channel, so do not leave an
        // outstanding promise when an extension rejects their operation.
        for (const listener of workerListeners.get(message.workerId) || []) {
          listener({
            type: "worker-response",
            workerId: message.workerId,
            response: {
              id: message.request.id, method: message.request.method,
              result: { type: "error", error: {
                code: "FRONTEND_EXTENSION_DISABLED",
                message: "该前端功能已由扩展禁用"
              } },
              emittedAtMs: Date.now()
            }
          });
        }
      }
      return false;
    }
    if (message?.type === "electron-window-focus-request") {
      reportWindowFocus();
      return;
    }
    if (message?.type === "electron-pick-workspace-root-option") {
      void chooseWorkspaceRoot(message);
      return;
    }
    if (message?.type === "mcp-request") {
      const method = message.request?.method || "(unknown)";
      trackBridgeRequest("mcp-request", message.request?.id, {
        kind: "mcp-request",
        key: method,
        category: classifyMcp(method),
        fields: Object.keys(message.request?.params || {})
      });
    } else if (message?.type === "fetch") {
      trackBridgeRequest("fetch", message.requestId, {
        kind: "fetch",
        key: telemetrySafePath(message.url),
        category: classifyFetch(message.url),
        fields: Object.keys(message.body ? (() => {
          try { return JSON.parse(message.body) || {}; } catch { return {}; }
        })() : {})
      });
    } else if (message?.type === "worker-request") {
      const workerId = message.workerId || "(unknown)";
      queueBridgeTelemetry({
        kind: "worker-request",
        key: `${workerId}:${message.request?.method || "(unknown)"}`,
        category: workerId === "computer-use" ? "empty-fallback" : "local-bridge",
        outcome: "received",
        fields: Object.keys(message.request?.params || {})
      });
    }
    if (message?.type === "mcp-response") {
      forwardServerResponse(message);
    }
    seen.push({
      at: performance.now(),
      type: message?.type || "(unknown)",
      keys: Object.keys(message || {}),
      request: ["mcp-request", "fetch", "shared-object-subscribe", "persisted-atom-sync-request"].includes(message?.type)
        ? JSON.stringify(message, (_key, value) => typeof value === "string" && value.length > 120 ? value.slice(0, 120) + "..." : value).slice(0, 600)
        : undefined,
      method: message?.type === "mcp-request" ? message.request?.method : undefined,
      params: message?.type === "mcp-request" && /^(thread|turn)\//.test(message.request?.method)
        ? message.request?.params : undefined,
      worker: message?.type === "worker-request"
        ? JSON.stringify(message).slice(0, 1000) : undefined,
      diagnostic: message?.type === "log-message" ? {
        message: String(message.message || "").slice(0, 400),
        error: String(message.tags?.sensitive?.error?.message || message.tags?.sensitive?.error || "").slice(0, 500),
        stack: String(message.tags?.sensitive?.error?.stack || "").slice(0, 600),
      } : undefined,
    });
    if (seen.length > 200) seen.shift();
    if (message?.type === "mcp-request" && realMethods.has(message.request?.method)) {
      pendingMcpRequests.set(String(message.request?.id), {
        method: message.request?.method,
        params: message.request?.params || {},
        hostId: message.hostId || "local"
      });
      // A relative watcher needs the thread's cwd. Keep this hint outside the
      // CLI payload so it only applies to the browser's own request.
      let watchRoot;
      if (message.request.method === "fs/watch" && (!message.hostId || message.hostId === "local")) {
        const id = paths.internalPath(location.pathname)?.match(/^\/local\/([^/]+)/)?.[1];
        const roots = projectState[globalState.get("selected-project")?.projectId]?.rootPaths;
        watchRoot = id ? threadWorkingDirectories.get(id) || globalState.get("thread-workspace-root-hints")?.[id]
          : roots?.length === 1 ? roots[0] : undefined;
      }
      fetch("/__bridge/rpc", {
        method: "POST",
        headers: bridgeTraceHeaders("mcp-request", message.request?.id),
        body: JSON.stringify(watchRoot ? { ...message, watchRoot } : message),
      }).then(async (response) => {
        const payload = await response.json();
        if (payload.message) {
          const result = payload.message.result;
          recordThreadProjects(result?.data);
          recordThreadProject(result?.thread);
          reply({ type: "mcp-response", hostId: payload.hostId || "local", message: payload.message });
        } else {
          reply({
            type: "mcp-response",
            hostId: message.hostId || "local",
            message: {
              id: message.request?.id,
              error: { code: -32000, message: payload.error || "app-server proxy failed" }
            }
          });
        }
      }).catch((error) => {
        reply({
          type: "mcp-response",
          hostId: message.hostId || "local",
          message: {
            id: message.request?.id,
            error: { code: -32000, message: String(error?.message || error) }
          }
        });
      });
      return;
    }
    if (message?.type === "open-in-browser") {
      try {
        const target = new URL(message.url);
        if (!["http:", "https:", "mailto:"].includes(target.protocol)) {
          throw new Error("unsupported external URL");
        }
        window.open(target.href, "_blank", "noopener,noreferrer");
        queueBridgeTelemetry({ kind: "ui-action", key: "open-in-browser",
          category: "local-bridge", outcome: "submitted" });
      } catch {
        queueBridgeTelemetry({ kind: "ui-action", key: "open-in-browser",
          category: "local-bridge", outcome: "error" });
      }
      return;
    }
    // The local timeline records message types. Request outcomes go through
    // the existing batched telemetry transport.
    if (message?.type === "request-app-server-state") {
      announceAppServerVersion().catch(error => window.__codexBrowserErrors.push(String(error)));
    } else if (message?.type === "persisted-atom-sync-request") {
      reply({
        type: "persisted-atom-sync",
        state: { ...browserOnboardingDefaults, ...readPersistedAtoms() },
        canWritePrimaryWindowTabPersistence: true
      });
    } else if (message?.type === "persisted-atom-update") {
      updatePersistedAtom(message);
    } else if (message?.type === "fetch") {
      const url = message.url || "";
      let params = {};
      try { params = JSON.parse(message.body || "{}"); } catch {}
      if (["/get-global-state", "/set-global-state"].some(path => url.endsWith(path)) &&
          Object.values(threadProjectStateKeys).includes(params.key)) {
        const saving = url.endsWith("/set-global-state");
        threadProjectStateRequest(saving
          ? { operation: "setGlobalState", key: params.key, value: params.value } : undefined)
          .then(() => reply({
            type: "fetch-response", requestId: message.requestId,
            responseType: "success", status: 200, headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify(saving ? { success: true } : { value: globalState.get(params.key) })
          })).catch(error => reply({
            type: "fetch-response", requestId: message.requestId,
            responseType: "error", status: 400, headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
          }));
        return;
      }
      if (url.endsWith("/set-global-state") && params.key === "selected-project") {
        projectRequest("setSelection", { selection: params.value }).then(result => reply({
          type: "fetch-response", requestId: message.requestId,
          responseType: "success", status: 200, headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify(result)
        })).catch(error => reply({
          type: "fetch-response", requestId: message.requestId,
          responseType: "error", status: 400, headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
        }));
        return;
      }
      if (hostFetchPaths.some(path => url.endsWith(path))) {
        const request = hostFetchPaths.find(path => url.endsWith(path)).slice(1);
        // Preserve HTTP and upstream errors rather than synthesizing successful data.
        fetch("/__bridge/host-fetch", {
          method: "POST", headers: bridgeTraceHeaders("fetch", message.requestId),
          body: JSON.stringify({ request, params })
        }).then(async response => {
          const result = await response.json();
          if (response.ok && request === "projectless-workspace-root") {
            projectlessWorkspaceRoot = result.workspaceRoot;
          }
          reply({
            type: "fetch-response", requestId: message.requestId,
            responseType: response.ok ? "success" : "error", status: response.status,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify(result)
          });
        }).catch(error => reply({
          type: "fetch-response", requestId: message.requestId,
          responseType: "error", status: 502,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
        }));
        return;
      }
      if (url.endsWith("/save-file")) {
        // Browsers save to the client, not to an arbitrary backend save-dialog path.
        (async () => {
          let blob;
          if (params.kind === "contents") {
            const binary = atob(params.contentsBase64);
            blob = new Blob([Uint8Array.from(binary, character => character.charCodeAt(0))]);
          } else if (typeof params.sourcePath === "string") {
            if (params.hostId != null && params.hostId !== "local") throw new Error("Remote file downloads are unsupported");
            const response = await fetch(paths.publicPath(
              `/__bridge/local-file?download=1&path=${encodeURIComponent(params.sourcePath)}`));
            if (!response.ok) throw new Error(`File download failed: ${response.status}`);
            blob = await response.blob();
          } else {
            throw new Error("Unsupported save-file kind");
          }
          const name = String(params.suggestedFilename || "download").replace(/[<>:"/\\|?*]/g, "_");
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = objectUrl;
          link.download = name;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
          // This is a client download name, not a claimed backend filesystem path.
          reply({ type: "fetch-response", requestId: message.requestId,
            responseType: "success", status: 200,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify({ path: name }) });
        })().catch(error => reply({
          type: "fetch-response", requestId: message.requestId,
          responseType: "error", status: 400,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
        }));
        return;
      }
      if (url.endsWith("/queued-follow-up-send-lock-acquire") ||
          url.endsWith("/queued-follow-up-send-lock-release")) {
        const acquiring = url.endsWith("/queued-follow-up-send-lock-acquire");
        // The official queued-message runner must obtain the shared host lease
        // before it prepares a turn/steer or an automatic queued turn/start.
        requestQueuedSendLock(acquiring ? "acquire" : "release", message.body || "{}")
          .then(({ response, result: body }) => {
            // An old backend must fail explicitly, not masquerade as a busy lock.
            if (response.ok && acquiring && typeof body.acquired !== "boolean") {
              throw new Error("Backend send lock response is missing acquired");
            }
            reply({
              type: "fetch-response",
              responseType: response.ok ? "success" : "error",
              requestId: message.requestId,
              status: response.status,
              headers: { "content-type": "application/json" },
              bodyJsonString: JSON.stringify(body)
            });
          }).catch(error => reply({
            type: "fetch-response",
            responseType: "error",
            requestId: message.requestId,
            status: 502,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
          }));
        return;
      }
      // Both desktop pin operations share the official global-state source.
      if (url.endsWith("/set-thread-pinned") || url.endsWith("/list-pinned-threads") ||
          url.endsWith("/set-pinned-threads-order") ||
          (url.endsWith("/get-global-state") && params.key === "pinned-thread-ids")) {
        const isGlobalState = url.endsWith("/get-global-state");
        const operation = url.endsWith("/set-thread-pinned") ? "set" :
          url.endsWith("/set-pinned-threads-order") ? "setOrder" : "list";
        sendPinnedThreads(operation, params).then(async response => {
          const data = await response.json();
          reply({
            type: "fetch-response",
            responseType: response.ok ? "success" : "error",
            requestId: message.requestId,
            status: response.status,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify(isGlobalState && response.ok
              ? { value: data.threadIds } : data)
          });
        }).catch(error => reply({
          type: "fetch-response",
          responseType: "error",
          requestId: message.requestId,
          status: 500,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
        }));
        return;
      }
      if (url.endsWith("/codex-agents-md") || url.endsWith("/codex-agents-md-save")) {
        fetch("/__bridge/agents", {
          method: url.endsWith("/codex-agents-md-save") ? "POST" : "GET",
          headers: { "content-type": "application/json" },
          ...url.endsWith("/codex-agents-md-save") ? { body: JSON.stringify(params) } : {}
        }).then(async response => {
          const body = await response.json();
          reply({
            type: "fetch-response",
            responseType: response.ok ? "success" : "error",
            requestId: message.requestId,
            status: response.status,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify(body)
          });
        }).catch(error => {
          reply({
            type: "fetch-response",
            responseType: "error",
            requestId: message.requestId,
            status: 500,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
          });
        });
        return;
      }
      if (url.endsWith("/developer-instructions")) {
        reply({
          type: "fetch-response",
          responseType: "success",
          requestId: message.requestId,
          status: 200,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({ instructions: "" })
        });
        return;
      }
      if (url.endsWith("/workspace-directory-entries")) {
        const root = params.workspaceRoot;
        const directoryPath = params.directoryPath || root;
        const pathToList = /^[A-Za-z]:[\\/]/.test(directoryPath) || directoryPath.startsWith("/")
          ? directoryPath : `${root.replace(/[\\/]+$/, "")}\\${directoryPath}`;
        localFileRequest("list", pathToList).then(result => reply({
          type: "fetch-response",
          responseType: "success",
          requestId: message.requestId,
          status: 200,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({
            entries: result.entries
              .filter(entry => params.includeHidden || !entry.name.startsWith("."))
              .map(entry => ({
                ...entry,
                path: `${root.replace(/[\\/]+$/, "")}/${entry.path.slice(root.length).replace(/^[\\/]+/, "").replace(/\\/g, "/")}`,
                type: entry.kind
              }))
          })
        })).catch(error => reply({
          type: "fetch-response",
          responseType: "error",
          requestId: message.requestId,
          status: 400,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
        }));
        return;
      }
      if (url.endsWith("/read-file-metadata") || url.endsWith("/read-file") ||
          url.endsWith("/read-file-binary")) {
        const operation = url.endsWith("/read-file-metadata") ? "metadata" : "read";
        localFileRequest(operation, params.path, {
          contentSampleByteLimit: params.contentSampleByteLimit,
          maxBytes: params.maxBytes,
          representation: url.endsWith("/read-file-binary") ? "base64" : "text"
        }).then(file => reply({
          type: "fetch-response",
          responseType: "success",
          requestId: message.requestId,
          status: 200,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify(
            operation === "metadata" ? file :
              url.endsWith("/read-file-binary")
                ? { contentsBase64: file.dataBase64, mimeType: file.mimeType }
                : { contents: file.content }
          )
        })).catch(error => reply({
          type: "fetch-response",
          responseType: "error",
          requestId: message.requestId,
          status: 400,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
        }));
        return;
      }
      if (url.includes("/fs/") || url.endsWith("/read-file") ||
          url.endsWith("/list-directory") || url.endsWith("/file-info")) {
        const operation = url.endsWith("/list-directory")
          ? "list"
          : url.endsWith("/read-file") ? "read" : "stat";
        localFileRequest(operation, params.path || params.filePath || params.fsPath)
          .then((body) => reply({
            type: "fetch-response",
            responseType: "success",
            requestId: message.requestId,
            status: 200,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify(body)
          }))
          .catch((error) => reply({
            type: "fetch-response",
            responseType: "error",
            requestId: message.requestId,
            status: 400,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify({ error: String(error?.message || error) })
          }));
        return;
      }
      if (["/get-setting", "/get-settings", "/set-setting", "/set-settings"].some(path => url.endsWith(path))) {
        const saving = url.endsWith("/set-setting") || url.endsWith("/set-settings");
        const single = url.endsWith("/get-setting");
        const values = url.endsWith("/set-setting")
          ? { [params.key]: params.value }
          : params.values || params.settings || params;
        requestDesktopSettings(saving ? values : undefined).then(({ response, settings: updated }) => {
          // This is the official desktop's response shape. A missing value
          // is intentional and lets the packaged renderer select its default.
          const body = response.ok
            ? saving ? { success: true }
              : single ? { value: updated[params.key] }
                : { configuredValues: { ...updated }, values: { ...updated } }
            : updated;
          reply({
            type: "fetch-response",
            responseType: response.ok ? "success" : "error",
            requestId: message.requestId,
            status: response.status,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify(body),
          });
        }).catch(error => {
          reply({
            type: "fetch-response",
            responseType: "error",
            requestId: message.requestId,
            status: 500,
            headers: { "content-type": "application/json" },
            bodyJsonString: JSON.stringify({ error: String(error?.message || error) }),
          });
        });
        return;
      }
      const body = url.endsWith("/get-global-state")
        ? { value: params.key === queuedFollowUpsKey ? readQueuedFollowUps() : globalState.get(params.key) ?? null }
        : url.endsWith("/account-info")
          ? {
              accountId: "browser-demo-account",
              userId: "browser-demo-user",
              authenticatedUserId: "browser-demo-user",
              plan: "pro",
              email: "demo@example.invalid",
              computeResidency: null,
              hasChatGptToken: true
            }
        : url.endsWith("/set-global-state")
          ? writeBrowserGlobalState(params.key, params.value)
        : url.endsWith("/os-info")
          ? executionSystemInfo
        : url.endsWith("/is-copilot-api-available")
          ? { available: false }
        // Official null disables proxy overrides; {} would enable a bogus provider.
        : url.endsWith("/get-copilot-api-proxy-info")
          ? null
        : url.endsWith("/mcp-codex-config")
          ? { config: {} } // CLI retains its own config; no desktop tool registrations.
        : url.endsWith("/global-dictation-hotkey-state")
          ? { supported: false, configuredHotkey: null, configuredToggleHotkey: null }
        : url.endsWith("/codex-home")
          ? { codexHome: codexHomeRoot }
        : url.endsWith("/locale-info")
          ? {
              ideLocale: desktopSettings.localeOverride || navigator.language || "en-US",
              systemLocale: navigator.language || "en-US"
            }
          : undefined;
      // Absence of an adapter is not an empty query result or a successful write.
      // Keep the renderer's fetch envelope so its normal error path can handle it.
      if (body === undefined) {
        const request = telemetrySafePath(url).slice(0, 180);
        reply({
          type: "fetch-response",
          responseType: "error",
          requestId: message.requestId,
          status: 501,
          headers: { "content-type": "application/json" },
          bodyJsonString: JSON.stringify({
            error: `当前网页版不支持此请求：${request}`,
            code: "BRIDGE_UNSUPPORTED_REQUEST",
            request
          })
        });
        return;
      }
      reply({
        type: "fetch-response",
        responseType: "success",
        requestId: message.requestId,
        status: 200,
        headers: { "content-type": "application/json" },
        bodyJsonString: JSON.stringify(body),
      });
    } else if (message?.type === "mcp-request") {
      const method = message.request?.method;
      // Supported methods return above through the real CLI adapter.
      // An unknown RPC must fail without manufacturing a result or model output.
      reply({
        type: "mcp-response",
        hostId: message.hostId || "local",
        message: {
          id: message.request?.id,
          error: {
            code: -32601,
            message: `当前网页版不支持此 RPC：${String(method || "(unknown)").slice(0, 180)}`,
            data: { code: "BRIDGE_UNSUPPORTED_REQUEST" }
          }
        },
      });
    }
  };
  const forwardServerResponse = (message) => {
    // Official approvals use response, while incoming client RPCs use message.
    // Treat JSON-RPC id 0 as valid and report failed forwarding to the renderer.
    const response = message?.response || message?.message;
    if (response?.id == null) return;
    fetch("/__bridge/rpc-response", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ response })
    }).then(async result => {
      if (!result.ok) throw new Error(`Approval response failed: ${await result.text()}`);
    }).catch(error => window.__codexBrowserErrors.push(String(error)));
  };
  window.electronBridge = {
    windowType: "electron",
    // The official renderer asks this service before building file-reference
    // menus. Keep the target model small and truthful for browser reuse:
    // the browser preview is available, while desktop applications are not.
    openIn: {
      async getTargets({ path: filePath } = {}) {
        if (!isBrowserRenderableFile(filePath)) {
          return { preferredTarget: null, availableTargets: [], targets: [] };
        }
        return {
          preferredTarget: "browser",
          availableTargets: ["browser"],
          targets: [{
            target: "browser",
            id: "browser",
            label: "Codex 浏览器",
            kind: "native",
            available: true,
            default: true
          }]
        };
      },
      async open({ path: filePath, target } = {}) {
        if (target === "fileManager") {
          await openFileManager(filePath);
          return { success: true };
        }
        if (
          target !== "browser" ||
          !isBrowserRenderableFile(filePath) ||
          typeof filePath !== "string" ||
          !filePath
        ) {
          return { success: false };
        }
        window.open(
          paths.publicPath(`/__bridge/local-file?path=${encodeURIComponent(filePath)}`),
          "_blank", "noopener,noreferrer"
        );
        queueBridgeTelemetry({ kind: "ui-action", key: "open-in-browser",
          category: "local-bridge", outcome: "submitted" });
        return { success: true };
      },
      async setGlobalPreferredTarget() {
        return { success: true };
      }
    },
    acknowledgeChunkedMessage() {},
    getPreloadStartedAtMs: () => performance.now(),
    async sendMessageFromView(message) {
      if (record(message) === false) return;
      const request = message?.request || message?.terminalRequest;
      if (request && (
        message?.type === "terminal-request" ||
        message?.type === "terminal" ||
        message?.workerId === "terminal"
      )) {
        fetch("/__bridge/worker", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workerId: "terminal", request })
        }).catch(() => {});
      }
    },
    getPathForFile: (file) => file?.path || null,
    readLocalFile: (filePath) => localFileRequest("read", filePath),
    listLocalDirectory: (directoryPath) => localFileRequest("list", directoryPath),
    statLocalFile: (filePath) => localFileRequest("stat", filePath),
    openPath: async (filePath) => {
      window.open(
        paths.publicPath(`/__bridge/local-file?path=${encodeURIComponent(filePath)}`),
        "_blank", "noopener,noreferrer"
      );
      queueBridgeTelemetry({ kind: "ui-action", key: "open-path",
        category: "local-bridge", outcome: "submitted" });
      return true;
    },
    startFileDrag: () => false,
    startLinkDrag() {},
    async sendWorkerMessageFromView(name, message) {
      if (record(message) === false) return;
      if (message?.type === "worker-request-cancel") {
        // The official Git worker keeps live-query RPCs pending until abort.
        // Forward its cancel message explicitly instead of dropping it.
        fetch("/__bridge/worker-cancel", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workerId: name, id: message.id })
        }).catch(() => {});
        pendingWorkerRequests.delete(message.id);
        return;
      }
      if (message?.type !== "worker-request") return;
      const { id, method } = message.request;
      if (name === "git" && method === "subscribe-live-query") pendingWorkerRequests.set(id, name);
      fetch("/__bridge/worker", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workerId: name, request: message.request, clientId: workerClientId })
      }).then(async (response) => {
        const result = await response.json();
        // The official promise remains pending while the background query runs.
        if (result.type === "pending") return;
        pendingWorkerRequests.delete(id);
        const workerResponse = {
          type: "worker-response",
          workerId: name,
          response: {
            id,
            method,
            result,
            emittedAtMs: Date.now()
          }
        };
        for (const listener of workerListeners.get(name) || []) listener(workerResponse);
      }).catch((error) => {
        pendingWorkerRequests.delete(id);
        for (const listener of workerListeners.get(name) || []) listener({
          type: "worker-response",
          workerId: name,
          response: {
            id,
            method,
            result: { type: "error", error: { message: String(error?.message || error) } },
            emittedAtMs: Date.now()
          }
        });
      });
    },
    subscribeToWorkerMessages(name, listener) {
      let listeners = workerListeners.get(name);
      if (!listeners) workerListeners.set(name, listeners = new Set());
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    showContextMenu: async (items) => showBrowserContextMenu(items),
    getFastModeRolloutMetrics: async () => null,
    getSharedObjectSnapshotValue: () => undefined,
    getInitialSidebarBootstrap: () => ({
      catalogEntries: [],
      catalogHostIds: [],
      globalStateEntries: [...globalState].map(([key, value]) => ({ key, value })),
      workspaceRootOptions: {
        canonicalPathByRoot: Object.fromEntries(
          projects.flatMap(project => project.rootPaths.map(root => [root, root]))
        ),
        roots: projects.flatMap(project => project.rootPaths),
        labels: Object.fromEntries(
          projects.flatMap(project => project.rootPaths.map(root => [root, project.name]))
        )
      },
      projectlessWorkspaceRoot: { workspaceRoot: projectlessWorkspaceRoot },
    }),
    getSystemThemeVariant: () => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    subscribeToSystemThemeVariant: (listener) => {
      const media = matchMedia("(prefers-color-scheme: dark)");
      const handler = () => listener(media.matches ? "dark" : "light");
      media.addEventListener?.("change", handler);
      return () => media.removeEventListener?.("change", handler);
    },
    readClipboardText: async () => navigator.clipboard?.readText?.() || "",
    writeClipboardText: async (text) => {
      if (!navigator.clipboard?.writeText) return false;
      await navigator.clipboard.writeText(String(text ?? ""));
      return true;
    },
    openExternal: async (target) => {
      if (typeof target !== "string") return false;
      const url = new URL(target, location.href);
      if (!["http:", "https:", "mailto:"].includes(url.protocol)) return false;
      window.open(url.href, "_blank", "noopener,noreferrer");
      queueBridgeTelemetry({ kind: "ui-action", key: "open-external",
        category: "local-bridge", outcome: "submitted" });
      return true;
    },
    // Notifications are host-owned. The renderer sends the same semantic
    // payload to Node, and Node creates the Windows Toast through WinRT.
    showNotification: async (payload = {}) => {
      // Local CLI events are published directly by the backend, even after
      // the page closes. Do not create a second toast from each renderer tab.
      if (["permission", "question", "turn-complete"].includes(payload.kind) &&
          (!payload.hostId || payload.hostId === "local")) return true;
      const response = await fetch("/__bridge/notifications/show", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Preserve the official notification object. The host needs id,
        // kind, navigationPath and actionType to reproduce desktop behavior.
        body: JSON.stringify({
          ...payload,
          title: String(payload.title || "Codex"),
          body: String(payload.body || ""),
          threadId: payload.threadId || payload.conversationId || null,
          tag: payload.tag || payload.id || null,
          sound: payload.sound || "notification",
          actions: Array.isArray(payload.actions)
            ? payload.actions
            : Array.isArray(payload.buttons) ? payload.buttons : [],
          reply: payload.reply
            ? {
                ...payload.reply,
                url: payload.reply.url || null
              }
            : null
        })
      });
      const result = await response.json().catch(() => ({ shown: false }));
      queueBridgeTelemetry({
        kind: "ui-action",
        key: "windows-notification",
        category: "local-bridge",
        outcome: result.shown ? "success" : "error"
      });
      return Boolean(response.ok && result.shown);
    },
    notifications: {
      show: async (payload = {}) => window.electronBridge.showNotification(payload),
      hide: async (payload = {}) => {
        // Reading a conversation does not resolve its pending CLI approval.
        // Only request-resolution hides may dismiss host-owned local toasts.
        if (!payload.notificationId && !payload.tag) return true;
        const response = await fetch("/__bridge/notifications/hide", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tag: payload.tag || null,
            notificationId: payload.notificationId || null,
            conversationId: payload.conversationId || null,
            navigationPath: payload.navigationPath || null
          })
        });
        const result = await response.json().catch(() => ({ hidden: false }));
        return Boolean(response.ok && result.hidden);
      }
    },
    triggerSentryTestError: async () => {},
    getSentryInitOptions: () => ({
      codexAppSessionId: "browser-demo",
      buildFlavor: "prod",
      buildNumber: "0",
      appVersion: "0.0.0-browser-demo",
      desktopTraceSampleRate: 0,
      dsn: "",
      initialDesktopTraceSampleRate: 0,
    }),
    getDesktopUserAgent: () => navigator.userAgent,
    getAppSessionId: () => "browser-demo",
    getBuildFlavor: () => "prod",
    isDeviceCheckSupported: () => false,
    isIntelMacBuild: () => false,
  };
  async function announceAppServerVersion(repeat = false) {
    const response = await fetch("/__bridge/status");
    const { appServerVersion } = await response.json();
    if (!appServerVersion) return;
    const announce = () => reply({
      type: "codex-app-server-initialized",
      hostId: "local",
      appServerVersion,
      installedCodexVersion: appServerVersion
    });
    announce();
    // The renderer may register its first listener after the host handshake.
    if (repeat) [100, 500, 1500].forEach(delay => setTimeout(announce, delay));
  }

  async function requestHostOperation(request, params, signal) {
    const response = await fetch("/__bridge/host-fetch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ request, params }),
      signal
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Host operation failed: ${request}`);
    return result;
  }

  function createBrowserReviewComments(RpcTarget, channel) {
    const subscriptions = new Map();
    const request = (operation, threadId, params) =>
      requestHostOperation("review-comments", { operation, threadId, ...params });
    function publish(operation, threadId, snapshot) {
      apply(operation, threadId, snapshot);
      channel.postMessage({ operation, threadId, snapshot });
    }
    function apply(operation, threadId, snapshot) {
      const key = JSON.stringify([operation, threadId]);
      for (const listener of subscriptions.get(key) ?? []) listener.accept(snapshot);
    }
    channel.addEventListener("message", ({ data }) => {
      if (["read", "readReview"].includes(data?.operation)) apply(data.operation, data.threadId, data.snapshot);
    });

    function subscribe(operation, threadId, callback) {
      const key = JSON.stringify([operation, threadId]);
      const listeners = subscriptions.get(key) ?? new Set();
      subscriptions.set(key, listeners);
      const retained = callback.dup();
      let revision = -1;
      const listener = { accept(snapshot) {
        // A mutation can arrive before the initial HTTP snapshot returns.
        if (!listeners.has(listener) || !snapshot || snapshot.revision <= revision) return;
        revision = snapshot.revision;
        const value = operation === "readReview" ? snapshot.comments : snapshot;
        Promise.resolve().then(() => listeners.has(listener) ? retained(value) : undefined).catch(unsubscribe);
      } };
      function unsubscribe() {
        if (!listeners.delete(listener)) return;
        if (!listeners.size) subscriptions.delete(key);
        retained[Symbol.dispose]();
      }
      listeners.add(listener);
      retained.onRpcBroken(unsubscribe);
      const lease = new class extends RpcTarget {
        unsubscribe() { unsubscribe(); }
        [Symbol.dispose]() { unsubscribe(); }
      }();
      return request(operation, threadId).then(snapshot => {
        listener.accept(snapshot);
        return lease;
      }).catch(error => {
        unsubscribe();
        throw error;
      });
    }
    async function updateThreads(operation, threadId, params) {
      const updates = await request(operation, threadId, params);
      for (const { conversationId, snapshot } of updates) publish("read", conversationId, snapshot);
      return updates;
    }
    return {
      commentAttachments: {
        subscribe: (threadId, callback) => subscribe("read", threadId, callback),
        async edit(threadId, edit) {
          const snapshot = await request("edit", threadId, { edit });
          publish("read", threadId, snapshot);
          return snapshot;
        },
        transfer: (from, to) => updateThreads("transfer", from, { to }),
        removeReviewThread: (threadId, reviewKey) => updateThreads("removeReviewThread", threadId, { reviewKey })
      },
      modelReviewComments: {
        subscribe: (threadId, callback) => subscribe("readReview", threadId, callback),
        async append(threadId, comments) {
          const snapshot = await request("appendReview", threadId, { comments });
          publish("readReview", threadId, snapshot);
        }
      }
    };
  }

  function createBrowserCommandKeybindings({ commands, queryKey, invalidate }) {
    const storageKey = "browser-shortcut-overrides-v1";
    const isMacOS = /mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
    const platform = isMacOS ? "darwin" : /linux/i.test(navigator.platform) ? "linux" : "win32";
    const editable = command => command?.kind === "webview" && commands.AK(command) &&
      !commands.uL(command, platform);
    const getBindings = (state, commandId) => commands.ge({
      commandId, keymapState: state, windowType: "electron", isMacOS
    });
    const get = async () => {
      const desktop = await requestHostOperation("codex-command-keymap-state");
      // The desktop keymap seeds the browser on first edit. Browser changes
      // stay in browser storage, including reset, which restores built-in defaults.
      const bindings = readPersistedAtoms()[storageKey] ?? desktop.bindings;
      return { ...desktop, bindings, keymapPath: null };
    };
    const assign = (bindings, command, keys) => {
      const next = bindings.filter(binding => binding.command !== command);
      const normalized = new Map();
      for (const key of keys) normalized.set(keySignature(key), key);
      return next.concat([...normalized.values()].map(key => ({ command, key })));
    };
    // Normalize each stroke so multi-stroke shortcuts keep their full sequence.
    const keySignature = value => value === null ? null : value.trim().split(/\s+/)
      .map(key => commands.ps(key, isMacOS)).join(" ");
    async function save(state, bindings) {
      savePersistedAtom(storageKey, bindings);
      await invalidate({ queryKey });
      return { ...state, bindings };
    }
    return {
      get,
      async update({ commandId, update } = {}) {
        if (!editable(commands.hF(commandId))) throw new Error("This shortcut is unavailable in the browser");
        const action = update?.type;
        const writesKey = ["set", "replace", "append"].includes(action);
        const key = update?.accelerator;
        if ((writesKey || action === "remove") && (typeof key !== "string" ||
            !key.trim() || key.length > 128 || !commands.NY({ command: commandId, key }))) {
          throw new Error("Unsupported shortcut for this command");
        }
        const state = await get();
        const current = getBindings(state, commandId);
        let next;
        switch (action) {
          case "set": next = [key, ...current.slice(1)]; break;
          case "append": next = [...current, key]; break;
          case "replace": {
            if (!current.includes(update.previousAccelerator)) throw new Error("The shortcut has changed");
            next = current.map(value => value === update.previousAccelerator ? key : value);
            break;
          }
          case "remove": next = current.filter(value => value !== key); break;
          case "clear": next = []; break;
          case "reset": return save(state, assign(state.bindings, commandId, []));
          default: throw new Error("Unknown shortcut update");
        }
        let bindings = assign(state.bindings, commandId, next.length ? next : [null]);
        if (writesKey) {
          const signature = keySignature(key);
          for (const owner of commands.zQ) {
            if (owner.id === commandId || !editable(owner) || commands.E_(owner.id, commandId, key)) continue;
            const ownerKeys = getBindings(state, owner.id);
            const remaining = ownerKeys.filter(value => keySignature(value) !== signature);
            // Reassignment removes only the matching key, including built-in defaults.
            if (remaining.length !== ownerKeys.length) {
              bindings = assign(bindings, owner.id, remaining.length ? remaining : [null]);
            }
          }
        }
        return save(state, bindings);
      },
      async reset() { return save(await get(), []); }
    };
  }

  function createWorkspaceRootsService() {
    const pending = new Map();
    return {
      async read(requestId, params) {
        const controller = new AbortController();
        pending.set(requestId, controller);
        try {
          return await requestHostOperation("workspace-root-options", params, controller.signal);
        } finally {
          if (pending.get(requestId) === controller) pending.delete(requestId);
        }
      },
      async cancel(requestId) {
        pending.get(requestId)?.abort();
      }
    };
  }

  async function requestWorkspaceSearch(operation, params) {
    const response = await fetch("/__bridge/workspace-search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ operation, params })
    });
    if (!response.ok || !response.body) throw new Error("Workspace search request failed");
    let partial = "";
    // The renderer consumes a native stream through its existing host RPC transport.
    return response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
      transform(chunk, controller) {
        const lines = (partial + chunk).split("\n");
        partial = lines.pop();
        for (const line of lines) if (line) controller.enqueue(JSON.parse(line));
      },
      flush(controller) {
        if (partial) controller.enqueue(JSON.parse(partial));
      }
    }));
  }

  function sendPinnedThreads(operation, params) {
    return fetch("/__bridge/pinned-threads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...params, operation })
    });
  }

  const pinnedThreadService = Object.fromEntries([
    "list", "set", "setOrder", "listSections", "listSectionThreadIds",
    "setThreadSection", "createSection", "updateSection", "deleteSection"
  ].map(operation => [operation, async (params = {}) => {
    const response = await sendPinnedThreads(operation, params);
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || "Pinned thread request failed"), result.rpcError);
    if (operation !== "list" && operation !== "listSections" && operation !== "listSectionThreadIds") {
      // The official renderer refreshes its pinned and section queries on this event.
      reply({ type: "pinned-threads-updated", customSectionHostId: params.hostId ?? "local",
        customSectionIds: [params.sectionId, params.previousSectionId].filter(Boolean) });
    }
    return result;
  }]));

  async function readLocalAccount() {
    const response = await fetch("/__bridge/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "local",
        request: { id: `account-${crypto.randomUUID()}`, method: "account/read",
          params: { refreshToken: false } }
      })
    });
    const payload = await response.json();
    if (!response.ok || payload.message?.error || !payload.message?.result) {
      throw new Error("Could not read the local CLI account");
    }
    return payload.message.result;
  }

  const readLocaleInfo = () => ({
    ideLocale: desktopSettings.localeOverride || navigator.language || "en-US",
    systemLocale: navigator.language || "en-US"
  });

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.data?.type !== "connect-app-host") return;
    try {
      const runtimePreload = document.querySelector('meta[name="codex-primary-runtime-preload"]');
      let connectHost;
      let appServerManagers;
      let projectlessThreads;
      let publishQueuedFollowUpsChange;
      let broadcastClientEvent;
      let getBrowserCommandKeybindings;
      let reviewCommentServices;
      const loadAccountInfo = async () => {
        const { account, userId, workspaceRouting } = await readLocalAccount();
        const accountId = workspaceRouting?.chatgptAccountId ?? null;
        return {
          accountId, userId: userId ?? null, authenticatedUserId: userId ?? null,
          email: account?.email ?? null, plan: account?.planType ?? null,
          computeResidency: null, hasChatGptToken: account?.type === "chatgpt" && !!accountId
        };
      };
      if (runtimePreload) {
        // Reuse the renderer's MessagePort implementation and its module registry.
        const entry = [...document.querySelectorAll('script[type="module"][src]')].at(-1);
        const { __webpack_require__: runtime } = await import(entry.src);
        if (!runtime.m.ZG9f) runtime.C(await import(new URL("async/648541.50cf8fab35.js", entry.src).href));
        const rpc = runtime("ZG9f");
        connectHost = rpc.ab;
        reviewCommentServices = createBrowserReviewComments(rpc.TF,
          new BroadcastChannel(`codex-browser-review-comments:${paths.basePath}`));
        let commandKeybindings;
        // The command registry arrives with the renderer's lazy settings code.
        getBrowserCommandKeybindings = () => commandKeybindings ??= createBrowserCommandKeybindings({
          commands: runtime("AGyq"), queryKey: runtime("Kfzx").p, invalidate: invalidateQueryCache
        });
        // Use the same event envelope as the renderer's desktop IPC receiver.
        publishClientEvent = (method, params) => runtime("Rpy5").Y(method, { params });
        publishQueuedFollowUpsChange = () => publishClientEvent("query-cache-invalidate", {
          queryKey: [queuedFollowUpsKey]
        });
        projectlessThreads = {
          readWorkspaceRoot: async () => ({ workspaceRoot: projectlessWorkspaceRoot }),
          // The renderer awaits a disposable operation's wait method.
          createPaths: params => new class extends rpc.TF {
            wait() { return requestHostOperation("projectless-thread-cwd", params); }
          }()
        };
        let managerScope;
        window.__codexBrowserBindManager = scope => { managerScope = scope; };
        let localOwner;
        const openManager = host => runtime("tH5d").browserManager(managerScope, host, localOwner);
        // This service exposes the existing local manager to the new desktop UI.
        appServerManagers = new class extends rpc.TF {
          async subscribe(host, notify) {
            if (host !== "local") throw new Error("Only the local app server is available");
            try {
              const { account, requiresOpenaiAuth, workspaceRouting, userId } = await readLocalAccount();
              // Bind API-key or auth-free sessions to a local identity. The
              // original renderer retains its workspace-owner assertion.
              if (account?.type === "chatgpt" && workspaceRouting?.chatgptAccountId && userId) {
                localOwner = { kind: "chatgpt", accountId: workspaceRouting.chatgptAccountId, userId };
              } else if (account?.type === "apiKey" || (!account && requiresOpenaiAuth === false)) {
                localOwner = { kind: "local" };
              } else {
                localOwner = undefined;
              }
              await notify({ status: "ready", manager: openManager(host) });
            } catch (error) {
              window.__codexBrowserErrors.push(String(error?.stack || error));
              throw error;
            }
            return new class extends rpc.TF { unsubscribe() {} }();
          }
          openAccount(host) { return openManager(host); }
        }();
      } else {
        const rpc = await import("/assets/app-shared-dc8f183e4945.js");
        connectHost = rpc.DI;
      }
      const ready = (data) => ({ status: "ready", data });
      const account = {
        account_id: "browser-demo-account",
        account_user_id: "browser-demo-user",
        account_user_role: "account-owner",
        structure: "personal",
        plan_type: "pro",
        is_zdr: false,
        is_openai_internal: false
      };
      async function readWorkspaceAccount() {
        if (!usesCurrentRenderer) return account;
        const local = await loadAccountInfo();
        return local.accountId ? {
          ...account, account_id: local.accountId,
          account_user_id: local.userId, plan_type: local.plan
        } : null;
      }
      const jsonResponse = (body, status = 200) => ({
        response: new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" }
        })
      });
      const readUsage = async () => {
        // The packaged renderer expects the ChatGPT web shape for /wham/usage,
        // while the local app-server exposes the same limits in camelCase.
        const response = await fetch("/__bridge/rpc", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: "local",
            request: {
              id: `usage-${crypto.randomUUID()}`,
              method: "account/rateLimits/read",
              params: {}
            }
          })
        });
        const payload = await response.json();
        if (!response.ok || payload.message?.error) {
          throw new Error(payload.message?.error?.message || payload.error || "usage request failed");
        }
        const result = payload.message?.result;
        if (!result?.rateLimits) throw new Error("app-server returned no rate limits");
        const limit = result.rateLimits;
        const windowShape = (value) => value ? {
          used_percent: value.usedPercent,
          limit_window_seconds: value.windowDurationMins * 60,
          reset_at: value.resetsAt,
          reset_after_seconds: Math.max(0, value.resetsAt - Math.floor(Date.now() / 1000))
        } : null;
        // Identity is taken from the real CLI response; no demo quota values
        // are mixed into the web usage response.
        return {
          account_id: result.accountId,
          plan_type: limit.planType,
          rate_limit: {
            allowed: result.ordinaryUsageAllowed,
            limit_reached: limit.rateLimitReachedType != null,
            primary_window: windowShape(limit.primary),
            secondary_window: windowShape(limit.secondary)
          },
          credits: limit.credits ? {
            has_credits: limit.credits.hasCredits,
            unlimited: limit.credits.unlimited,
            balance: limit.credits.balance
          } : null,
          rate_limit_reset_credits: result.rateLimitResetCredits ? {
            available_count: result.rateLimitResetCredits.availableCount
          } : null
        };
      };
      const readAssignmentArgs = (input, secondValue) => {
        const value = input && typeof input === "object" ? input : {};
        return {
          threadId: value.threadId || value.conversationId,
          assignment: secondValue ?? value.assignment ?? value.membership ?? value
        };
      };
      const threadProjectAssignments = {
        async readMemberships() {
          const state = await threadProjectStateRequest();
          return { assignments: state.threadAssignments, projectlessThreadIds: state.projectlessThreadIds };
        },
        async setAssignment(input, secondValue) {
          const { threadId, assignment } = readAssignmentArgs(input, secondValue);
          if (!threadId) return;
          await threadProjectStateRequest({ operation: "setAssignments",
            entries: [{ threadId, assignment: assignment?.projectId ? assignment : null }] });
        },
        async setProjectless({ threadId, projectless }) {
          if (!threadId) return;
          await threadProjectStateRequest({ operation: "updateProjectlessThread",
            params: { threadId, projectless } });
        },
        async updateProjectlessThread(params) {
          // This is the official renderer's combined membership/path-hint API.
          await threadProjectStateRequest({ operation: "updateProjectlessThread", params });
        },
        async setMembership(input) {
          const { threadId, assignment } = readAssignmentArgs(input);
          if (!threadId) return;
          await threadProjectStateRequest({ operation: "setAssignments",
            entries: [{ threadId, assignment: assignment?.projectId ? assignment : null }] });
        },
        async restoreMemberships(memberships) {
          const entries = (memberships || []).map(membership => readAssignmentArgs(membership))
            .filter(({ threadId, assignment }) => threadId && assignment?.projectId != null);
          if (entries.length) await threadProjectStateRequest({ operation: "setAssignments", entries });
        },
        async getThreadStartProjectId(projectAssignment) {
          if (projectAssignment?.projectId) return projectAssignment.projectId;
          if (typeof projectAssignment === "string") {
            return projectState[projectAssignment] ? projectAssignment : null;
          }
          return projectAssignment?.id || null;
        }
      };
      const threadReadStateChanged = async ({
        hostId = "local",
        conversationId,
        hasUnreadTurn
      } = {}) => {
        if (!conversationId) return { status: "ignored" };
        const changed = setThreadUnread(hostId, conversationId, Boolean(hasUnreadTurn));
        if (changed) {
          publishUnread({
            hostId,
            conversationId,
            hasUnreadTurn: Boolean(hasUnreadTurn)
          });
        }
        return { status: "ok" };
      };
      if (appServerManagers) {
        // The sending tab already handled the mutation. Deliver its events to peers.
        const methods = new Set([
          "thread-archived", "thread-unarchived", "thread-queued-followups-changed", "query-cache-invalidate"
        ]);
        const channel = new BroadcastChannel(`codex-browser-client-coordination:${paths.basePath}`);
        channel.addEventListener("message", ({ data }) => {
          if (methods.has(data?.method)) publishClientEvent(data.method, data.params);
        });
        broadcastClientEvent = (method, params) => channel.postMessage({ method, params });
      }
      const invalidateQueryCache = async params => {
        // The desktop invalidates the sending window along with its peers.
        if (!Array.isArray(params?.queryKey)) return;
        publishClientEvent("query-cache-invalidate", params);
        broadcastClientEvent("query-cache-invalidate", params);
      };
      const hostOptions = {
        services: {
          // The renderer suspends first content on the app-info query.
          // Match the browser host identity rather than letting the query retry.
          appInfo: {
            get: async () => ({
              appVersion: "0.0.0-browser-demo",
              buildNumber: "0",
              buildFlavor: "prod"
            }),
            getSystemInfo: async () => executionSystemInfo,
            getLocaleInfo: async () => readLocaleInfo()
          },
          // Local projects are persisted by the browser backend in the same
          // global-state catalog used during HTML bootstrap and refreshes.
          projects: {
            createLocal: params => projectRequest("createLocal", params),
            editLocal: params => projectRequest("editLocal", params),
            renameLocal: params => projectRequest("renameLocal", params),
            setProjectOrder: projectIds => projectRequest("setProjectOrder", {
              projectIds: Array.isArray(projectIds) ? projectIds : projectIds?.projectIds
            }),
            setAppearance: params => projectRequest("setAppearance", params),
            removeLocal: params => projectRequest("removeLocal", params),
            upsertLocal: params => projectRequest("upsertLocal", {
              project: params?.project || params
            }),
            createOrSelectLocalProjects: sources => projectRequest("createOrSelectLocalProjects", {
              sources: Array.isArray(sources) ? sources : sources?.sources
            }),
            getProjectStorageCapabilities: pathValue => projectRequest(
              "getProjectStorageCapabilities", { path: pathValue?.path || pathValue }
            ),
            createRemote: async () => { throw new Error("Remote projects are unavailable in this browser backend"); },
            removeRemote: async () => { throw new Error("Remote projects are unavailable in this browser backend"); },
            upsertRemote: async () => { throw new Error("Remote projects are unavailable in this browser backend"); },
            renameRemote: async () => { throw new Error("Remote projects are unavailable in this browser backend"); }
          },
          projectCatalog: {
            async readLocalProjects() {
              const { projects } = await readProjectSnapshot();
              return Object.fromEntries(projects.map(project => [project.id, project]));
            },
            // This host exposes a local project catalog only.
            async readRemoteProjects() { return undefined; },
            async readSelection() {
              const { selectedProject } = await readProjectSnapshot();
              return selectedProject?.type === "local" ? selectedProject : null;
            }
          },
          projectPresentation: {
            async readAppearances() { return (await readProjectSnapshot()).projectAppearances; },
            async readOrder() { return (await readProjectSnapshot()).projectOrder; },
            async readPinnedProjects() { return (await readProjectSnapshot()).pinnedProjectIds; },
            async setPinnedProjects(projectIds) {
              await projectRequest("setPinnedProjects", { projectIds });
              reply({ type: "global-state-updated", keys: ["pinned-project-ids"] });
            }
          },
          windowTitle: {
            async setTitle(title) { document.title = title?.trim() || "Codex"; }
          },
          mailProvider: {
            async getForEmailDomain(domain) {
              const { provider } = await requestHostOperation("email-domain-mail-provider", { domain });
              return provider;
            }
          },
          // The official desktop-notifications service resolves this RPC
          // service from the host container, rather than window.electronBridge.
          // Keep the callback parameters accepted even though Windows Toast
          // activation opens the deep link in the browser process.
          notifications: {
            async show(notification = {}) {
              return window.electronBridge.showNotification(notification);
            },
            async hide(payload = {}) {
              return window.electronBridge.notifications.hide(payload);
            },
            // Presence heartbeats are sent from the mirrored browser route.
            registerVisibleConversation() {}
          },
          threadProjectAssignments,
          workspaceRoots: createWorkspaceRootsService(),
          repositoryOrigins: {
            // The desktop's second argument labels Git telemetry only.
            read: params => requestHostOperation("git-origins", params)
          },
          gitFiles: { readBinary: params => requestHostOperation("read-git-file-binary", params) },
          workspaceSearch: {
            search: params => requestWorkspaceSearch("search", params),
            recentFiles: params => requestWorkspaceSearch("recentFiles", params)
          },
          projectlessWorkspace: {
            async chooseDirectory() {
              const response = await fetch("/__bridge/projectless-workspace-directory", { method: "POST" });
              const result = await response.json();
              if (!response.ok) throw new Error(result.error || "Directory selection failed");
              return result.path;
            }
          },
          threadReadStateChanged,
          ...(appServerManagers ? {
            appServerManagers,
            ...reviewCommentServices,
            queryCache: { invalidateQueryCache },
            commandKeybindings: {
              get: () => getBrowserCommandKeybindings().get(),
              update: params => getBrowserCommandKeybindings().update(params),
              reset: () => getBrowserCommandKeybindings().reset()
            },
            clientCoordination: {
              threadReadStateChanged,
              invalidateQueryCache,
              threadArchived: async params => broadcastClientEvent("thread-archived", params),
              threadUnarchived: async params => broadcastClientEvent("thread-unarchived", params),
              threadQueuedFollowUpsChanged: async params => broadcastClientEvent("thread-queued-followups-changed", params)
            },
            pinnedThreads: pinnedThreadService,
            settings: {
              async readAll() {
                const { response, settings } = await requestDesktopSettings();
                if (!response.ok) throw new Error(settings.error || "Failed to read desktop settings");
                return { configuredValues: settings, values: settings };
              },
              async read(key) {
                const { response, settings } = await requestDesktopSettings();
                if (!response.ok) throw new Error(settings.error || "Failed to read desktop settings");
                const value = Object.hasOwn(settings, key) ? settings[key] : undefined;
                return { configured: value, effective: value };
              },
              async write(key, value) {
                const { response, settings } = await requestDesktopSettings({ [key]: value ?? null });
                if (!response.ok) throw new Error(settings.error || "Failed to save desktop settings");
              },
              // The renderer invalidates and reloads its settings query after a write.
              subscribe: async () => null
            },
            queuedFollowUps: {
              read: async () => ({ state: readQueuedFollowUps() }),
              write: async state => { writeBrowserGlobalState(queuedFollowUpsKey, state); }
            },
            queuedSendLocks: {
              async acquire(params) {
                const { response, result } = await requestQueuedSendLock("acquire", JSON.stringify(params));
                if (!response.ok || typeof result.acquired !== "boolean") {
                  throw new Error(result.error || "Failed to acquire queued message send lock");
                }
                return result;
              },
              async release(params) {
                const { response, result } = await requestQueuedSendLock("release", JSON.stringify(params));
                if (!response.ok) throw new Error(result.error || "Failed to release queued message send lock");
              }
            },
            // The current renderer reads account metadata through its own service.
            accountInfo: { readAccountInfo: async () => ready(await loadAccountInfo()) },
            threadConfiguration: {
              // CLI loads its own instructions and MCP from config. Browser
              // clients do not append the desktop-only tool instructions.
              readDeveloperInstructions: async () => ({ instructions: "" }),
              readMcpConfig: async () => ({ config: {} })
            },
            // Newer renderers read state over the host port instead of host fetch.
            applicationState: {
              async read(key) {
                if (key === "pinned-thread-ids") {
                  const response = await fetch("/__bridge/pinned-threads");
                  const result = await response.json();
                  if (!response.ok) throw new Error(result.error || "Failed to read pinned chats");
                  return { value: result.threadIds };
                }
                if (Object.values(threadProjectStateKeys).includes(key)) await threadProjectStateRequest();
                return { value: globalState.get(key) ?? null };
              },
              async write(key, value) {
                if (key === "selected-project") return projectRequest("setSelection", { selection: value });
                if (Object.values(threadProjectStateKeys).includes(key)) {
                  await threadProjectStateRequest({ operation: "setGlobalState", key, value });
                  return { success: true };
                }
                return writeBrowserGlobalState(key, value);
              }
            },
            executionPaths: {
              async readCodexHome(host = "local") {
                if (host !== "local") throw new Error("Only local execution paths are available");
                return codexHomeRoot;
              },
              async readHomePaths(host = "local") {
                if (host !== "local") throw new Error("Only local execution paths are available");
                // Return the shape consumed by workspace and worktree inspection.
                return { codexHome: codexHomeRoot };
              }
            },
            projectlessThreads
          } : {}),
            // File-reference menus call the host service through the RPC
            // container, not through window.electronBridge. Keep the service
            // contract aligned with the official renderer's openIn module.
            openIn: {
              async getTargets({ path: filePath } = {}) {
                if (!isBrowserRenderableFile(filePath)) {
                  return { preferredTarget: null, availableTargets: [], targets: [] };
                }
                return {
                  preferredTarget: "browser",
                  availableTargets: ["browser"],
                  targets: [{
                    target: "browser",
                    id: "browser",
                    label: "Codex 浏览器",
                    kind: "native",
                    available: true,
                    default: true
                  }]
                };
              },
              async open({ path: filePath, target } = {}) {
                if (target === "fileManager") {
                  await openFileManager(filePath);
                  return { success: true };
                }
                if (
                  target !== "browser" ||
                  !isBrowserRenderableFile(filePath) ||
                  typeof filePath !== "string" ||
                  !filePath
                ) {
                  return { success: false };
                }
                window.open(
                  paths.publicPath(`/__bridge/local-file?path=${encodeURIComponent(filePath)}`),
                  "_blank", "noopener,noreferrer"
                );
                queueBridgeTelemetry({ kind: "ui-action", key: "open-in-browser",
                  category: "local-bridge", outcome: "submitted" });
                return { success: true };
              },
              async setGlobalPreferredTarget() {
                return { success: true };
              }
            },
          terminal: {
            subscribe(listener) {
              const retained = listener.dup();
              terminalHostListeners.add(retained);
              const unsubscribe = () => {
                if (!terminalHostListeners.delete(retained)) return;
                retained[Symbol.dispose]();
              };
              retained.onRpcBroken(unsubscribe);
              return {
                unsubscribe,
                [Symbol.dispose]: unsubscribe
              };
            },
            create: (params) => terminalRequest("create", params),
            attach: (params) => terminalRequest("attach", params),
            getAvailableShells: () => terminalRequest("getAvailableShells"),
            getThreadSnapshot: (threadId) => terminalRequest("getThreadSnapshot", { threadId }),
            attachExisting: async (params = {}) => {
              const attached = await terminalRequest("attachExisting", params);
              if (attached?.attached) return true;
              // A browser page can outlive the backend PTY. Recreate that session
              // with the same id so the official renderer can keep its tab.
              try {
                await terminalRequest("create", params);
                return true;
              } catch {
                return false;
              }
            },
            write: (sessionId, data) => terminalRequest("write", { sessionId, data }),
            resize: (sessionId, cols, rows, force) =>
              terminalRequest("resize", { sessionId, cols, rows, force }),
            close: (sessionId) => terminalRequest("close", { sessionId }),
            getShellCwd: (sessionId) => terminalRequest("getShellCwd", { sessionId }),
            runAction: (sessionId, cwd, command) =>
              terminalRequest("runAction", { sessionId, cwd, command }),
            transferSessionOwnership: async () => false
          },
          workspaceFiles: {
            // Turn preparation uses the same CLI-backed operation as the older renderer.
            createDirectory: ({ hostId, path }) => requestHostOperation("ensure-directory", { hostId, path }),
            findExistingPaths: params => requestHostOperation("paths-exist", params),
            saveCopy: async ({ path: filePath } = {}) => downloadWorkspaceFile(filePath),
            // Text previews use downloadCopy while artifact menus use saveCopy.
            downloadCopy: async ({ path: filePath } = {}) => downloadWorkspaceFile(filePath),
            async read({ path: filePath, representation = "auto", maxBytes } = {}) {
              const file = await localFileRequest("read", filePath, {
                representation, maxBytes
              });
              return file.dataBase64 == null
                ? { text: file.content }
                : { blob: file.dataBase64, mimeType: file.mimeType };
            },
            async readBinary({ path: filePath, hostId = "local", environmentId, maxBytes, resourceRoot, followSymlinks } = {}) {
              // Local thread attachments can explicitly name the local environment.
              if (hostId !== "local" || (environmentId != null && environmentId !== "local")) {
                throw new Error("Only local file reads are available");
              }
              // The local preview endpoint does not enforce scoped resource reads.
              if (resourceRoot != null || followSymlinks === false) {
                throw new Error("Scoped binary file reads are unavailable");
              }
              const file = await localFileRequest("read", filePath, { representation: "base64", maxBytes });
              return { contentsBase64: file.dataBase64, mimeType: file.mimeType };
            },
            async getThumbnailDataUrl({ path: filePath } = {}) {
              const file = await localFileRequest("read", filePath, { representation: "base64" });
              return file.mimeType?.startsWith("image/")
                ? { dataUrl: `data:${file.mimeType};base64,${file.dataBase64}` }
                : { dataUrl: null };
            },
            async write({ path: filePath, blob, text, bytes, expectedMtimeMs } = {}) {
              let dataBase64;
              if (blob != null) {
                const value = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
                let binary = "";
                for (let offset = 0; offset < value.length; offset += 8192) {
                  binary += String.fromCharCode(...value.subarray(offset, offset + 8192));
                }
                dataBase64 = btoa(binary);
              } else if (bytes != null) {
                const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
                let binary = "";
                for (let offset = 0; offset < value.length; offset += 8192) {
                  binary += String.fromCharCode(...value.subarray(offset, offset + 8192));
                }
                dataBase64 = btoa(binary);
              }
              return localFileRequest("write", filePath, { dataBase64, content: text, expectedMtimeMs });
            },
            async saveText({ hostId = "local", path: filePath, content, expectedMtimeMs } = {}) {
              if (hostId !== "local") throw new Error("Only local text file saves are available");
              const { outcome, mtimeMs } = await localFileRequest("save-text", filePath, { content, expectedMtimeMs });
              return { outcome, mtimeMs };
            },
            async createTemporaryFile({ bytes, fileName } = {}) {
              const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
              let binary = "";
              for (let offset = 0; offset < value.length; offset += 8192) {
                binary += String.fromCharCode(...value.subarray(offset, offset + 8192));
              }
              return localFileRequest("temporary-create", fileName, { dataBase64: btoa(binary), fileName });
            },
            async releaseTemporaryFile({ path: filePath } = {}) {
              return localFileRequest("temporary-release", filePath);
            },
            async getMetadata({ path: filePath } = {}) {
              return localFileRequest("metadata", filePath);
            },
            async inspect({ hostId, path: filePath, contentSampleByteLimit, contentSampleMaxFileBytes } = {}) {
              if (hostId != null && hostId !== "local") throw new Error("Only local file inspection is available");
              const { contentKind, createdAtMs, isFile, mtimeMs, sizeBytes } =
                await localFileRequest("metadata", filePath, { contentSampleByteLimit, contentSampleMaxFileBytes,
                  sampleContent: Number.isSafeInteger(contentSampleByteLimit) && contentSampleByteLimit > 0 });
              return { contentKind: contentKind ?? undefined, createdAtMs, isFile, mtimeMs, sizeBytes };
            },
            async readText({ hostId, path: filePath } = {}) {
              if (hostId != null && hostId !== "local") throw new Error("Only local file reads are available");
              const { content } = await localFileRequest("read", filePath, { representation: "text" });
              return { contents: content };
            }
          },
          customAgents: {
            list: roots => requestHostOperation("custom-agents", { roots })
          },
          fileAttachments: {
            ...(window.__codexBrowserAttachments?.pickHostFiles ? {
              pickFiles: options => window.__codexBrowserAttachments.pickHostFiles(options, {
                directory: `${codexHomeRoot}/attachments/browser-reuse`,
                request: localFileRequest
              })
            } : {}),
            async persistImageFileToTemp({ bytes, mimeType } = {}) {
              const maxBytes = 16 * 1024 * 1024;
              let binary = "";
              const append = chunk => {
                if (!(chunk instanceof Uint8Array)) throw new Error("Invalid image attachment bytes");
                if (binary.length + chunk.byteLength > maxBytes) throw new Error("Image attachment is too large");
                for (let offset = 0; offset < chunk.length; offset += 8192) {
                  binary += String.fromCharCode(...chunk.subarray(offset, offset + 8192));
                }
              };
              if (bytes && typeof bytes.getReader === "function") {
                // The current renderer passes a remote ReadableStream through host RPC.
                const reader = bytes.getReader();
                try {
                  while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    append(value);
                  }
                } catch (error) {
                  await reader.cancel().catch(() => {});
                  throw error;
                } finally {
                  reader.releaseLock();
                }
              } else if (bytes instanceof Uint8Array) {
                append(bytes);
              } else if (bytes instanceof ArrayBuffer || Array.isArray(bytes)) {
                append(new Uint8Array(bytes));
              }
              if (!binary.length) throw new Error("Image attachment is empty");
              const response = await fetch("/__bridge/image-attachment", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ dataBase64: btoa(binary), mimeType })
              });
              const result = await response.json();
              if (!response.ok) throw new Error(result.error || "image attachment failed");
              return result.path;
            },
            async countFolderFiles({ folderPath } = {}) {
              const result = await localFileRequest("list", folderPath);
              return result.entries.filter((entry) => entry.kind === "file").length;
            },
          },
          clipboard: {
            async readText() { return navigator.clipboard?.readText?.() || ""; },
            async writeText(value) { await navigator.clipboard?.writeText?.(String(value ?? "")); }
          },
          requestUserInputAutoResolution: {
            setConversationPresented: async () => {},
            recordConversationActivity: async () => {}
          },
          httpFetch: {
            async fetch(_id, request) {
              const url = new URL(request.url, "https://chatgpt.invalid");
              const path = url.pathname;
              seen.push({ at: performance.now(), type: "host-http-fetch", path });
              if (path.endsWith("/accounts/check/v4-2023-04-27")) {
                const workspaceAccount = await readWorkspaceAccount();
                if (!workspaceAccount) return jsonResponse({ account_ordering: [], accounts: {} });
                return jsonResponse({
                  account_ordering: [workspaceAccount.account_id],
                  accounts: {
                    [workspaceAccount.account_id]: {
                      account: workspaceAccount,
                      can_access_with_session: true,
                      // The homepage reads entitlement fields as soon as a
                      // matching account exists. CLI does not supply trial data.
                      entitlement: { expires_at: null, subscription_id: null },
                      last_active_subscription: {}
                    }
                  }
                });
              }
              if (path.endsWith("/accounts/optimized/check")) {
                const workspaceAccount = await readWorkspaceAccount();
                if (!workspaceAccount) return jsonResponse({ error: "No ChatGPT workspace" }, 404);
                return jsonResponse({
                  account: workspaceAccount,
                  account_user: {
                    seat_type: "standard",
                    account_user_id: workspaceAccount.account_user_id,
                    pending_seat_upgrade_request: false
                  }
                });
              }
              if (path.endsWith("/wham/accounts/check")) {
                const workspaceAccount = await readWorkspaceAccount();
                if (!workspaceAccount) {
                  return jsonResponse({ accounts: [], default_account_id: null, account_ordering: [] });
                }
                return jsonResponse({
                  accounts: [{ ...workspaceAccount, id: workspaceAccount.account_id }],
                  default_account_id: workspaceAccount.account_id,
                  account_ordering: [workspaceAccount.account_id]
                });
              }
              if (path === "/wham/usage") {
                try {
                  return jsonResponse(await readUsage());
                } catch (error) {
                  window.__codexBrowserErrors.push(String(error?.message || error));
                  return jsonResponse({ error: "usage request failed" }, 502);
                }
              }
              if (path.endsWith("/wham/onboarding/context")) {
                return jsonResponse({ desktop_onboarding_completed_at: "2026-01-01T00:00:00Z" });
              }
              if (path.endsWith("/celsius/ws/user")) {
                return jsonResponse({ connected: false, subscriptions: [] });
              }
              if (path.endsWith("/notifications/settings")) {
                return jsonResponse({ settings: [] });
              }
              if (path.endsWith("/settings")) {
                return jsonResponse({
                  beta_settings: { wham_local_access: true },
                  permissions: [],
                  admin_work_mode_enabled: true,
                  admin_work_local_enabled: true
                });
              }
              if (path.endsWith("/ces/v1/rgstr") ||
                  path.includes("statsig") || path.includes("initialize")) {
                return jsonResponse({
                  has_updates: true,
                  time: Date.now(),
                  // CLI model/list determines the supported reasoning efforts.
                  // This UI gate lets the picker expose the supported options.
                  feature_gates: {
                    "1186680773": {
                      name: "1186680773", value: true,
                      rule_id: "browser-cli-multi-agent", secondary_exposures: []
                    }
                  },
                  dynamic_configs: {},
                  layer_configs: {
                    "72216192": {
                      name: "72216192",
                      value: {
                        enable_i18n: true,
                        locale_source: "IDE"
                      },
                      rule_id: "browser-local-i18n",
                      secondary_exposures: []
                    }
                  }
                });
              }
              return jsonResponse({ error: "No demo response for " + path }, 404);
            },
            async cancel() {}
          },
          accessInputs: {
            readAccountInfo: async () => ready(usesCurrentRenderer ? await loadAccountInfo() : {
              accountId: account.account_id,
              userId: account.account_user_id,
              authenticatedUserId: account.account_user_id,
              plan: account.plan_type,
              email: "demo@example.invalid",
              computeResidency: null,
              hasChatGptToken: true
            }),
            readAccounts: async () => {
              const entry = await readWorkspaceAccount();
              if (!entry) {
                return ready({ accounts: [], default_account_id: null, account_ordering: [] });
              }
              return ready({
                accounts: [{ ...entry, id: entry.account_id }],
                default_account_id: entry.account_id,
                account_ordering: [entry.account_id]
              });
            },
            readWorkspaceSettings: async () => ready({
              beta_settings: {},
              // The official capability gate reads this exact workspace
              // permission name before it wraps links with the official
              // context-menu component.
              permissions: ["chatgpt.workspace.feature.codex-in-app-browser.access"],
              admin_work_mode_enabled: true,
              admin_work_local_enabled: true
            }),
            subscribe: () => () => {},
            invalidate: async () => {},
            invalidateWorkspaceSettings: async () => {}
          }
        }
      };
      window.__codexFrontendAudit?.watchHostHandlers(hostOptions.services);
      const host = connectHost(event.data.port, hostOptions);
      if (publishQueuedFollowUpsChange) {
        window.addEventListener("storage", event => {
          if (event.key !== browserGlobalStateStorageKey && event.key !== null) return;
          const queueState = value => readPersistedGlobalState(value)[queuedFollowUpsKey];
          if (JSON.stringify(queueState(event.oldValue)) !== JSON.stringify(queueState(event.newValue))) {
            publishQueuedFollowUpsChange();
          }
        });
      }
      window.__codexBrowserHost = host;
      announceAppServerVersion(true).catch(error => window.__codexBrowserErrors.push(String(error)));
      seen.push({ at: performance.now(), type: "host-connected" });
    } catch (error) {
      window.__codexBrowserErrors.push(String(error?.stack || error));
    }
  });
})();
