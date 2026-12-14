(() => {
  const heightProperty = "--codex-browser-viewport-height";

  // Use the renderer's toggle so the sidebar state and accessibility labels
  // always agree. The scrim is a pseudo-element of the workspace itself.
  function dismissDrawer(event) {
    const target = event.target;
    const workspace = target.closest?.("[data-app-shell-workspace]");
    if (!workspace || !workspace.matches("[data-app-shell-sidebar-open=true] [data-app-shell-workspace]")) return;
    const scrim = target === workspace;
    const destination = target.closest("nav [data-thread-title-trigger] button, nav [data-sidebar-destination], " +
      "nav [data-codex-tab-conversation-drop-target] > button");
    if (!scrim && !destination) return;
    if (!window.matchMedia("(max-width: 767px), (pointer: coarse) and (max-width: 1024px)").matches) return;
    const trigger = workspace.querySelector('[data-app-shell-sidebar-trigger][aria-expanded="true"]');
    if (trigger) requestAnimationFrame(() => {
      if (trigger.isConnected && trigger.getAttribute("aria-expanded") === "true") trigger.click();
    });
  }

  // Desktop windows do not need the mobile viewport synchronization path.
  // Keeping this gate cheap avoids a root-height write on every desktop resize.
  function isCompactDevice(win) {
    return Number(win.innerWidth) <= 767 ||
      win.matchMedia?.("(pointer: coarse)")?.matches === true;
  }

  function measureViewport(win) {
    const visual = win.visualViewport;
    const layoutHeight = Number(win.innerHeight);
    const visualHeight = Number(visual?.height);
    const scale = Number(visual?.scale ?? 1);
    // Pinch zoom changes the visual viewport without changing layout. Resizing
    // the app in that state would fight the user's zoom and move the controls.
    const pinched = Number.isFinite(scale) && Math.abs(scale - 1) > 0.02;
    const height = !pinched && Number.isFinite(visualHeight) && visualHeight > 0
      ? Math.min(layoutHeight, visualHeight)
      : layoutHeight;
    // A landscape phone can be wider than the desktop sidebar breakpoint.
    const compactDevice = Number(win.innerWidth) <= 767 ||
      win.matchMedia?.("(pointer: coarse)")?.matches === true;
    return {
      height: Number.isFinite(height) && height > 0 ? height : null,
      pinched,
      compact: compactDevice && height <= 480,
      veryShort: compactDevice && height <= 320
    };
  }

  function installViewport(win, doc) {
    win.__codexBrowserViewport?.dispose();
    const root = doc.documentElement;
    let frame = null;
    let previous = {};
    let active = false;
    const detailedListeners = [];
    const mediaQueries = [
      win.matchMedia?.("(max-width: 767px)"),
      win.matchMedia?.("(pointer: coarse)")
    ].filter(Boolean);
    const update = () => {
      frame = null;
      const next = measureViewport(win);
      const value = next.pinched || next.height === null ? null : `${next.height}px`;
      if (previous.value !== value) {
        // dvh remains the CSS fallback during pinch zoom or invalid measurements.
        if (value === null) root.style.removeProperty(heightProperty);
        else root.style.setProperty(heightProperty, value);
      }
      for (const [key, attribute] of [
        ["compact", "data-browser-compact-height"],
        ["veryShort", "data-browser-very-short-height"]
      ]) {
        if (previous[key] !== next[key]) root.toggleAttribute(attribute, next[key]);
      }
      previous = { ...next, value };
    };
    const schedule = () => {
      // Mobile toolbars and keyboards emit bursts of resize/scroll events.
      // One update per frame keeps the layout write bounded and avoids polling.
      if (frame === null) frame = win.requestAnimationFrame(update);
    };
    const addDetailedListeners = () => {
      doc.addEventListener?.("click", dismissDrawer, true);
      const listeners = [
        [win, "resize"], [win, "pageshow"],
        [win.visualViewport, "resize"], [win.visualViewport, "scroll"]
      ].filter(([target]) => target);
      for (const [target, event] of listeners) {
        target.addEventListener(event, schedule, { passive: true });
        detailedListeners.push([target, event]);
      }
    };

    const removeDetailedListeners = () => {
      doc.removeEventListener?.("click", dismissDrawer, true);
      for (const [target, event] of detailedListeners.splice(0)) {
        target.removeEventListener(event, schedule);
      }
    };

    const setActive = nextActive => {
      if (active === nextActive) return;
      active = nextActive;
      if (active) {
        root.toggleAttribute?.("data-codex-mobile-viewport", true);
        addDetailedListeners();
        update();
        return;
      }
      if (frame !== null) {
        win.cancelAnimationFrame(frame);
        frame = null;
      }
      removeDetailedListeners();
      root.style.removeProperty(heightProperty);
      root.toggleAttribute?.("data-codex-mobile-viewport", false);
      root.removeAttribute?.("data-browser-compact-height");
      root.removeAttribute?.("data-browser-very-short-height");
      previous = {};
    };

    // This is the only desktop resize listener. It only checks a breakpoint;
    // the expensive measurement path is installed after entering mobile mode.
    const supportsDeviceQueries = typeof win.matchMedia === "function";
    const gateResize = () => {
      const nextActive = isCompactDevice(win);
      // Older browsers cannot reliably identify a landscape touch device.
      // Once the mobile path is active, keep it until a capable browser can
      // positively classify the new viewport as desktop.
      if (supportsDeviceQueries || nextActive) setActive(nextActive);
    };
    win.addEventListener("resize", gateResize, { passive: true });
    const onMediaChange = () => setActive(isCompactDevice(win));
    for (const query of mediaQueries) {
      if (query.addEventListener) query.addEventListener("change", onMediaChange);
      else query.addListener?.(onMediaChange);
    }
    setActive(isCompactDevice(win));

    const controller = {
      getState: () => ({ ...previous, active }),
      dispose() {
        if (frame !== null) win.cancelAnimationFrame(frame);
        removeDetailedListeners();
        win.removeEventListener("resize", gateResize);
        for (const query of mediaQueries) {
          if (query.removeEventListener) query.removeEventListener("change", onMediaChange);
          else query.removeListener?.(onMediaChange);
        }
        root.style.removeProperty(heightProperty);
        root.toggleAttribute?.("data-codex-mobile-viewport", false);
        root.removeAttribute?.("data-browser-compact-height");
        root.removeAttribute?.("data-browser-very-short-height");
        if (win.__codexBrowserViewport === controller) delete win.__codexBrowserViewport;
      }
    };
    win.__codexBrowserViewport = controller;
    return controller;
  }

  // Export the same measurement and lifecycle logic for isolated Node tests.
  // In the served browser script, install before the renderer mounts its shell.
  if (typeof module === "object" && module.exports) {
    module.exports = { measureViewport, installViewport };
  } else {
    installViewport(window, document);
  }
})();
