(() => {
  const label = "\u91cd\u8f7d\u914d\u7f6e";
  const busyLabel = "\u6b63\u5728\u505c\u6b62\u4f1a\u8bdd\u5e76\u91cd\u8f7d\u914d\u7f6e";
  const tooltip = "\u91cd\u8f7d\u914d\u7f6e\uff1a\u505c\u6b62\u5e76\u5378\u8f7d\u5168\u90e8\u4f1a\u8bdd\uff0c\u91cd\u65b0\u8bfb\u53d6\u6a21\u578b\u548c MCP \u914d\u7f6e";

  function createReloadClient(win) {
    return async () => {
      // Match the existing bridge's mounted, authenticated POST transport.
      const response = await win.fetch(`${win.__codexBrowserBasePath || "/"}__bridge/cli/reload`, {
        method: "POST", cache: "no-store", headers: {
          "content-type": "application/json", "x-codex-cli-reload": "1",
          "x-codex-csrf": win.__codexBrowserCsrfToken || ""
        }, body: "{}", signal: win.AbortSignal?.timeout(60000)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "\u91cd\u8f7d\u5931\u8d25");
      return result.runtime;
    };
  }

  function install(win, doc) {
    win.__codexBrowserConfigurationReload?.dispose();
    const submit = createReloadClient(win);
    const owned = new Set();
    let generation = win.__codexBrowserCliGeneration || null;
    let busy = false;
    let disposed = false;
    let navigating = false;
    let frame = null;
    let status = null;
    let icon = null;
    // The extension ships its own icon so renderer bundle hashes can change.
    const iconPromise = win.fetch(`${win.__codexBrowserBasePath || "/"}__extensions/plugins/reload-configuration/refresh.svg`)
      .then(response => response.ok ? response.text() : "")
      .then(text => new win.DOMParser().parseFromString(text, "image/svg+xml").querySelector("svg"))
      .then(value => { icon = value; for (const button of owned) setIcon(button); })
      .catch(() => {});

    function setIcon(button) {
      if (disposed || !icon) return;
      const svg = doc.importNode(icon, true);
      svg.setAttribute("width", "16");
      svg.setAttribute("height", "16");
      svg.setAttribute("aria-hidden", "true");
      button.firstElementChild.replaceChildren(svg);
    }

    function showStatus(text, failed = false) {
      if (!doc.body || disposed) return;
      if (!status) {
        status = doc.createElement("div");
        status.className = "browser-cli-reload-status";
        status.setAttribute("role", "status");
        doc.body.append(status);
      }
      status.textContent = text;
      status.dataset.failed = String(failed);
      status.hidden = !text;
    }

    function setBusy(value) {
      busy = value;
      for (const button of owned) {
        button.disabled = value;
        button.setAttribute("aria-busy", String(value));
        button.title = value ? busyLabel : tooltip;
      }
    }

    function receiveState(state) {
      if (disposed || !state?.generation) return;
      if (!generation) generation = state.generation;
      if (state.phase === "reloading") {
        setBusy(true);
        showStatus(busyLabel);
      } else if (state.phase === "error") {
        setBusy(false);
        showStatus(`\u91cd\u8f7d\u5931\u8d25\uff1a${state.error || "\u8bf7\u91cd\u8bd5"}`, true);
      } else if (state.phase === "ready" && state.generation !== generation && !navigating) {
        navigating = true;
        // Drop renderer caches too. Home does not silently resume the old thread.
        win.location.replace(win.__codexBrowserBasePath || "/");
      }
    }

    async function reload() {
      if (busy || disposed) return;
      setBusy(true);
      showStatus(busyLabel);
      try { receiveState(await submit()); }
      catch (error) {
        if (disposed) return;
        setBusy(false);
        showStatus(`\u91cd\u8f7d\u672a\u5b8c\u6210\uff1a${error.message}`, true);
      }
    }

    function update() {
      frame = null;
      if (disposed) return;
      for (const button of owned) if (!button.isConnected) owned.delete(button);
      // The public sidebar trigger survives locale changes. Its toolbar owns
      // back/forward controls; the clone copies presentation, never React handlers.
      for (const trigger of doc.querySelectorAll("button[data-app-shell-sidebar-trigger]")) {
        const wrapper = trigger.parentElement;
        const toolbar = wrapper?.tagName === "SPAN" ? wrapper.parentElement : wrapper;
        if (!toolbar || toolbar.querySelector("[data-cli-reload]")) continue;
        const button = doc.createElement("button");
        button.className = trigger.className;
        button.classList.remove("group/sidebar-trigger");
        for (const name of ["data-color", "data-variant", "data-squircle", "data-uniform", "data-size", "data-icon-size"]) {
          if (trigger.hasAttribute(name)) button.setAttribute(name, trigger.getAttribute(name));
        }
        button.type = "button";
        button.dataset.cliReload = "";
        button.setAttribute("aria-label", label);
        button.title = tooltip;
        const inner = doc.createElement("span");
        inner.className = trigger.firstElementChild?.className || "";
        button.append(inner);
        button.addEventListener("click", reload);
        owned.add(button);
        toolbar.append(button);
        setIcon(button);
      }
      setBusy(busy);
    }

    const onState = event => receiveState(event.detail);
    win.addEventListener("codex:cli-runtime-state", onState);
    const observer = new win.MutationObserver(records => {
      // Ignore streamed text changes; only shell additions/removals can remount
      // this toolbar. Never rescan the entire conversation on each output token.
      if (!records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
        node.nodeType === 1 && (node.matches?.("[data-app-shell-sidebar-trigger], [data-cli-reload]") ||
          node.querySelector?.("[data-app-shell-sidebar-trigger], [data-cli-reload]"))))) return;
      if (frame === null) frame = win.requestAnimationFrame(update);
    });
    const mount = () => { update(); observer.observe(doc.body, { childList: true, subtree: true }); };
    const onVisible = () => {
      if (doc.visibilityState !== "visible") return;
      if (frame !== null) win.cancelAnimationFrame(frame);
      update();
    };
    doc.addEventListener("visibilitychange", onVisible);
    if (doc.body) mount();
    else doc.addEventListener("DOMContentLoaded", mount, { once: true });
    const controller = { receiveState, reload, iconReady: iconPromise, dispose() {
      disposed = true;
      observer.disconnect();
      win.removeEventListener("codex:cli-runtime-state", onState);
      doc.removeEventListener("DOMContentLoaded", mount);
      doc.removeEventListener("visibilitychange", onVisible);
      if (frame !== null) win.cancelAnimationFrame(frame);
      for (const button of owned) button.remove();
      status?.remove();
      if (win.__codexBrowserConfigurationReload === controller) delete win.__codexBrowserConfigurationReload;
    } };
    win.__codexBrowserConfigurationReload = controller;
    return controller;
  }

  if (typeof module === "object" && module.exports) module.exports = { createReloadClient, install };
  else install(window, document);
})();
