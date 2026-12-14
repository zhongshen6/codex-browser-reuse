((root, factory) => {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.__codexFrontendAudit = factory(root);
})(typeof window === "object" ? window : globalThis, root => {
  const events = new Array(2000);
  const counts = new Map();
  const issues = new Map();
  const serviceViews = new WeakMap();
  // These capability groups are intentionally outside the browser host's scope.
  const expectedMissing = new Map(Object.entries({
    "native-browser": [
      "browserAutocomplete", "browserHost", "browserPreferences", "browserTabs",
      "browserUsePermissions", "chromiumBrowser", "inAppBrowserIncompleteNavigation", "owlBrowserCrashCounter", "owlFeatures"
    ],
    "desktop-audio": [
      "dictationAudio", "dictationHistory", "dictationPlayback", "dictationStreaming",
      "globalDictationHotkeys", "realtimeVoice", "realtimeVoicePresentation", "systemAudioSpectrum"
    ],
    "desktop-shell": [
      "appUpdates", "applicationMenu", "ideOnboarding", "nativeApplications",
      "nodeReplExecutions", "notificationPermissionsSupported", "pageWindows", "spotlight",
      "systemPermissions", "tabDragPreview", "trayControls",
      "windowNavigation", "windowsShell", "windowsSystemSerialNumber"
    ],
    "remote-connections": ["remoteConnections", "remoteHostedPIP", "wslConnections"],
    "cloud-execution": [
      "devboxService", "environmentConfigs", "hostedThreadFiles", "projectChatGptProvisioning", "tppLocalExecutor"
    ],
    "desktop-telemetry": ["histogramCollector", "performanceTelemetry", "tracing"],
    "copilot": ["copilot"]
  }).flatMap(([reason, services]) => services.map(service => [service, reason])));
  // Reviewed renderer probes use exact keys. If a service is added later,
  // an unfamiliar missing method must still show up as an issue.
  const reviewedMissing = new Map(Object.entries({
    "accessInputs.publishChatGptRequestProfile": "account-profile-via-cli",
    ambientSuggestions: "chatgpt-recommendations-out-of-scope",
    appServerLifecycle: "gateway-settings-disabled-manual-cli-reload-available",
    artifactPageHandoffs: "office-file-record-fallback-pages-out-of-scope",
    bundledPluginPreferences: "desktop-bundled-plugin-installer-out-of-scope",
    chronicle: "desktop-activity-history-out-of-scope",
    composerHandoff: "desktop-window-handoff-local-drafts-available",
    configSettingsWriteConfirmations: "no-desktop-settings-confirmation-producer",
    contentTabs: "renderer-content-tab-fallback",
    cumberbatch: "predictive-chat-out-of-scope",
    daybreakPreferences: "official-account-program-out-of-scope",
    executionHosts: "single-local-cli-host",
    fastModeEstimates: "fast-mode-available-without-estimates",
    github: "github-account-integration-out-of-scope-local-git-available",
    latex: "latex-project-environment-out-of-scope",
    localThreadCatalog: "cli-state-db-list",
    lsp: "language-server-management-out-of-scope",
    managedWorktrees: "desktop-worktree-manager-disabled-archive-retains-worktree",
    pageCompanionTasks: "renderer-persisted-companion-task-fallback",
    pagesRealtime: "realtime-pages-editor-out-of-scope",
    pluginIncentives: "official-plugin-promotions-out-of-scope",
    primaryRuntime: "desktop-runtime-installer-out-of-scope",
    projectFolderConsent: "browser-auth-and-path-policy",
    savedCustomSections: "renderer-custom-section-storage",
    startup: "desktop-startup-telemetry",
    statsig: "browser-feature-configuration",
    statsigEvaluations: "browser-feature-config-and-cli-settings",
    threadMetadataGeneration: "existing-cli-thread-titles-web-metadata-generation-omitted",
    threadReadState: "browser-read-state-sync",
    threadTurnSummaries: "desktop-turn-digest-omitted",
    websitePreviews: "external-link-cards-disabled",
    windowAppServerEvents: "renderer-all-events-default",
    workModeAccess: "official-workspace-policy-out-of-scope"
  }));
  const extensionMissing = new Map([
    ["automations", "__codexBrowserDisableAutomationsRuntime"],
    ["localAutomations", "__codexBrowserDisableAutomationsRuntime"],
    ["localAutomationsScheduler", "__codexBrowserDisableAutomationsRuntime"],
    ["externalAgentImport", "__codexBrowserDisableAgentImportRuntime"]
  ]);
  const ignored = new Set(["then", "dup", "onRpcBroken", "toJSON", "toString", "valueOf", "constructor", "__proto__"]);
  const safeField = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
  const resultFields = new Set(("data result value values configuredValues configured effective state contentsBase64 mimeType path id hostId threadId name kind status success error tooLarge isFile sizeBytes nextCursor prevCursor message thread turns items").split(" "));
  const now = () => root.performance?.now() ?? Date.now();
  let eventCount = 0;
  let sequence = 0;
  let lastAction;

  function route() {
    const pathname = root.location?.pathname ?? "/";
    return pathname.match(/\/(?:local|cloud|settings|project|worktree)(?:\/|$)/)?.[0].split("/")[1] || "home";
  }

  function missingReason(kind, key, outcome) {
    if (kind !== "host-access" || outcome !== "missing") return undefined;
    // A service and its methods share a capability boundary. Independent
    // services with a similar prefix must still show up in diagnostics.
    const service = key.split(".", 1)[0];
    const extension = extensionMissing.get(service);
    return extension && root[extension]
      ? service === "externalAgentImport" ? "agent-import-disabled" : "automations-disabled"
      : reviewedMissing.get(key) ?? expectedMissing.get(service);
  }

  function record(kind, key, outcome, details = {}) {
    try {
      const event = { at: Date.now(), page: route(), kind, key, outcome, ...details };
      if (lastAction && now() - lastAction.time < 5000) event.action = lastAction.id;
      const bucket = [kind, key, outcome].join(" ");
      if (counts.size >= 4000 && !counts.has(bucket)) counts.delete(counts.keys().next().value);
      const count = (counts.get(bucket) ?? 0) + 1;
      counts.set(bucket, count);
      events[eventCount++ % events.length] = event;
      // Keep the latest occurrence of each distinct issue beyond the timeline.
      if (outcome === "missing" || outcome === "error") {
        issues.delete(bucket);
        issues.set(bucket, { ...event, count });
        if (issues.size > 500) issues.delete(issues.keys().next().value);
      }
      // Keep expected probes in the counters and timeline without warning on them.
      if (verbose || (count === 1 && !missingReason(kind, key, outcome))) {
        const log = ["missing", "error"].includes(outcome) ? "warn" : "debug";
        root.console?.[log]?.("[codex-frontend]", kind, key, outcome, event);
      }
    } catch { /* Diagnostics must never become a renderer failure. */ }
  }

  let verbose = false;
  function networkKey(value) {
    if (!value) return "unknown-url";
    try {
      const url = new URL(value, root.location.href);
      if (url.protocol !== "http:" && url.protocol !== "https:") return url.protocol;
      if (url.origin !== root.location.origin) return url.origin;
      // Bridge paths and compiled asset names are static. Other paths may carry
      // thread IDs, local filenames, or account data.
      return url.pathname.match(/\/(?:__bridge|__extensions|assets)\/(?:[\w.-]+\/)*[\w.-]+$/)?.[0] ?? "same-origin";
    } catch { return "unknown-url"; }
  }

  function shape(value) {
    if (value === null || typeof value !== "object") return { type: value === null ? "null" : typeof value };
    if (Array.isArray(value)) return { type: "array", length: value.length };
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return { type: "object" };
    const keys = Object.keys(value);
    return { type: "object", fieldCount: keys.length, fields: keys.filter(key => resultFields.has(key)),
      ...(Array.isArray(value.data) ? { rows: value.data.length } : {}),
      ...(Object.hasOwn(value, "nextCursor") ? { hasNextPage: value.nextCursor != null } : {}),
      ...(Number.isInteger(value.status) ? { status: value.status } : {}) };
  }

  function reportError(kind, key, error, details) {
    try {
      const message = typeof error === "string" ? error : error?.message;
      record(kind, key, "error", { ...details,
        ...(typeof error?.code === "number" ? { code: error.code } : {}),
        ...(typeof message === "string" && root.__codexBridgeDiagnostics
          ? { message: root.__codexBridgeDiagnostics.redact(message, 240) } : {}) });
    } catch { record(kind, key, "error", details); }
  }

  function call(kind, key, work, summarize = shape, details = {}) {
    const trace = ++sequence;
    const start = now();
    record(kind, key, "called", { ...details, trace });
    const success = value => {
      try { record(kind, key, "returned", { trace, ms: Math.round(now() - start), result: summarize(value) }); }
      catch { record(kind, key, "returned", { trace }); }
      return value;
    };
    const failure = error => {
      reportError(kind, key, error, { trace, ms: Math.round(now() - start) });
      throw error;
    };
    let value;
    try { value = work(); } catch (error) { return failure(error); }
    // RPC thenables are lazy and disposable. Observe native promises only.
    return value instanceof Promise ? value.then(success, failure) : success(value);
  }

  function watchServices(services, prefix = "") {
    if (services == null || typeof services !== "object") return services;
    let views = serviceViews.get(services);
    if (!views) serviceViews.set(services, views = new Map());
    if (views.has(prefix)) return views.get(prefix);
    const methods = new Map();
    const view = new Proxy(services, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (typeof property !== "string" || ignored.has(property) || !safeField.test(property)) return value;
        const key = prefix ? `${prefix}.${property}` : property;
        if (value == null) {
          record("host-access", key, "missing");
          return value;
        }
        // Proxy invariants require the original value for fixed data properties.
        if (!counts.has(`host-access ${key} available`)) record("host-access", key, "available");
        const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
        if (descriptor?.configurable === false && descriptor.writable === false) return value;
        if (!prefix && typeof value === "object") return watchServices(value, key);
        if (typeof value !== "function") return value;
        if (methods.get(property)?.value !== value) {
          const wrapped = new Proxy(value, {
            apply(method, thisArg, args) {
              record("host-access", key, "called", { argumentCount: args.length });
              try {
                return Reflect.apply(method, thisArg === view ? target : thisArg, args);
              } catch (error) {
                reportError("host-access", key, error);
                throw error;
              }
            }
          });
          methods.set(property, { value, wrapped });
        }
        return methods.get(property).wrapped;
      },
      has(target, property) {
        const exists = Reflect.has(target, property);
        if (typeof property === "string" && safeField.test(property) && !ignored.has(property)) {
          const key = prefix ? `${prefix}.${property}` : property;
          if (!exists) record("host-access", key, "missing");
          else if (!counts.has(`host-access ${key} available`)) record("host-access", key, "available");
        }
        return exists;
      }
    });
    views.set(prefix, view);
    return view;
  }

  function watchHostHandlers(services) {
    // Leave RPC target class instances intact so that their identity, prototype,
    // disposal and callbacks continue to pass through the official transport.
    for (const [serviceName, service] of Object.entries(services)) {
      if (!service || Object.getPrototypeOf(service) !== Object.prototype) continue;
      for (const [method, handler] of Object.entries(service)) {
        if (typeof handler !== "function") continue;
        service[method] = function (...args) {
          return call("host-handler", `${serviceName}.${method}`, () => Reflect.apply(handler, this, args));
        };
      }
    }
    return services;
  }

  function watchFetch(request, method, send) {
    const key = networkKey(typeof root.Request === "function" && request instanceof root.Request ? request.url : request);
    const trace = ++sequence;
    const start = now();
    record("http", key, "called", { trace, method });
    return send().then(response => {
      record("http", key, response.ok || response.status === 304 ? "returned" : "error",
        { trace, method, status: response.status, ms: Math.round(now() - start) });
      return response;
    }, error => {
      if (error?.name === "AbortError") record("http", key, "aborted", { trace, method });
      else reportError("http", key, error, { trace, method });
      throw error;
    });
  }

  // Action IDs correlate nearby events without reading button text or inputs.
  root.addEventListener?.("click", event => {
    if (!event.isTrusted) return;
    lastAction = { id: ++sequence, time: now() };
    record("ui", "click", "received", { tag: event.target?.tagName });
  }, true);
  // The early script runs before the app and can see failed scripts, styles and
  // images, including resources that never reach the bridge's fetch wrapper.
  root.addEventListener?.("error", event => {
    const node = event.target;
    if (node && node !== root) {
      record("resource", networkKey(node.currentSrc || node.src || node.href), "error",
        { tag: node.tagName });
    } else {
      reportError("frontend", networkKey(event.filename), event.error ?? event.message,
        { line: event.lineno, column: event.colno });
    }
  }, true);
  root.addEventListener?.("unhandledrejection", event => reportError("frontend", "unhandledrejection", event.reason));
  root.addEventListener?.("messageerror", () => record("frontend", "messageerror", "error"));
  root.addEventListener?.("securitypolicyviolation", event =>
    record("resource", networkKey(event.blockedURI), "error", { directive: event.effectiveDirective }));
  if (typeof root.PerformanceObserver === "function") {
    try {
      new root.PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          // fetch is tracked when issued. Timing covers declarative loads,
          // XHR and other resource transfers visible to this document.
          if (entry.initiatorType === "fetch") continue;
          const status = entry.responseStatus || undefined;
          record("resource", networkKey(entry.name), status >= 400 ? "error" : "observed",
            { initiator: entry.initiatorType, status, ms: Math.round(entry.duration) });
        }
      }).observe({ type: "resource", buffered: true });
    } catch { /* Resource timing is optional in older browsers. */ }
  }

  // Keep React's reporting behavior while capturing handled render errors too.
  const reactOptions = {
    onCaughtError(error) {
      reportError("frontend", "react-caught", error);
      root.console?.error(error);
    },
    onUncaughtError(error) {
      reportError("frontend", "react-uncaught", error);
      if (typeof root.reportError === "function") root.reportError(error);
      else root.console?.error(error);
    },
    onRecoverableError(error) {
      reportError("frontend", "react-recoverable", error);
      if (typeof root.reportError === "function") root.reportError(error);
      else root.console?.error(error);
    }
  };

  function snapshot() {
    // Return the circular timeline in chronological order.
    const start = eventCount % events.length;
    const recentEvents = eventCount <= events.length ? events.slice(0, eventCount)
      : events.slice(start).concat(events.slice(0, start));
    const visibleIssues = [];
    const ignoredIssues = [];
    for (const issue of issues.values()) {
      const reason = missingReason(issue.kind, issue.key, issue.outcome);
      if (reason) ignoredIssues.push({ ...issue, reason });
      else visibleIssues.push(issue);
    }
    return { events: recentEvents, counts: Object.fromEntries(counts), issues: visibleIssues, ignoredIssues };
  }

  return { watchServices, watchHostHandlers, watchFetch, record, reportError, reactOptions, shape, snapshot,
    setVerbose: value => { verbose = value === true; } };
});
