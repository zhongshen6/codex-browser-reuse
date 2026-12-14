const fs = require("node:fs");
const path = require("node:path");
const { adaptCoreRenderer } = require("./core-extension-adapters");
const { adaptCurrentRenderer } = require("./renderer-current-adapter");

const FRONTEND_ROOT = "runtime/codex-frontend-26.917.9434/webview";
const NEXT_FRONTEND_ROOT = "runtime/codex-frontend-26.1120.6357.0/webview";
// The previous renderer remains available for rollback during migration.
const NEXT_FRONTEND = process.env.CODEX_BROWSER_NEXT_FRONTEND !== "0";
const PACKAGED_FRONTEND_ROOT = NEXT_FRONTEND ? NEXT_FRONTEND_ROOT : FRONTEND_ROOT;
// Private lazy-loaded conversation modules need the same adaptation path as
// startup bundles, including precompression and the unbuilt-response fallback.
const RENDERER_ASSET_TARGETS = {
  "app-initial-fc9a33fdda88.js": "initial",
  "app-primary-a7ff54c980af.js": "primary",
  "local-conversation-thread-d221045ad324.js": "thread",
  "local-conversation-turn-61877708586c.js": "turn"
};
// Pinned legacy entries are also used by the legacy adapter fixtures.
const BUILD_ASSETS = [
  "app-initial-fc9a33fdda88.js", "app-shared-dc8f183e4945.js",
  "app-primary-a7ff54c980af.js", "app-shared-fa570b9eb9dd.css",
  "app-initial-e8ceb32eb626.css", "app-primary-484df789f2f5.css",
  "zh-CN-6b83584f4688.js",
  "local-conversation-thread-d221045ad324.js", "local-conversation-turn-61877708586c.js"
];
// These modules determine served bytes; changes invalidate prepared output.
const BUILD_INPUTS = [
  "src/frontend-assets.js", "src/core-extension-adapters.js",
  "src/renderer-panel-adapter.js", "src/renderer-file-adapter.js",
  "src/renderer-attachment-adapter.js", "src/renderer-automation-adapter.js",
  "src/renderer-agent-import-adapter.js", "src/deployment.js",
  "src/renderer-message-edit-adapter.js",
  "tools/build-frontend.js"
];
const CORE_SWITCHES = [
  "disable-automations", "disable-agent-import", "right-panel",
  "file-previews", "browser-attachments", "message-history-edit"
];

// Take one configuration snapshot so all private adapters use the same switches.
// The build manifest records only switches that affect generated bundle bytes.
function buildContext(deployment, loader) {
  const { enabled } = loader.readConfig();
  // Runtime-only themes/plugins do not change these official bundle bytes.
  return {
    basePath: deployment.basePath,
    enabled: Object.fromEntries(CORE_SWITCHES.map(id => [id, enabled[`plugins/${id}`] === true]))
  };
}

function adaptBrowserRouter(source) {
  // Fail visibly after an official bundle update instead of losing navigation.
  const original = "a.current??=Q3e({initialEntries:n,initialIndex:r,v5Compat:!0});let o=a.current,[s,c]=Sd.useState({action:o.action,location:o.location}),l=Sd.useCallback(e=>{i===!1?c(e):Sd.startTransition(()=>c(e))},[i]);return Sd.useLayoutEffect(()=>o.listen(l),[o,l]),Sd.createElement(Q6e";
  const adapted = "a.current??=Q3e({initialEntries:window.__codexBrowserInitialRoute?[window.__codexBrowserInitialRoute]:n,initialIndex:r,v5Compat:!0});let o=a.current,[s,c]=Sd.useState({action:o.action,location:o.location}),l=Sd.useCallback(e=>{window.__codexBrowserRouteChanged?.(e.location,e.action);i===!1?c(e):Sd.startTransition(()=>c(e))},[i]);return Sd.useLayoutEffect(()=>{window.__codexBrowserNavigate=path=>o.replace(path);return()=>{delete window.__codexBrowserNavigate}},[o]),Sd.useLayoutEffect(()=>o.listen(l),[o,l]),Sd.createElement(Q6e";
  if (source.split(original).length !== 2) {
    throw new Error("Packaged memory router signature changed");
  }
  return source.replace(original, adapted);
}

function transformFrontend(filename, source, deployment, context) {
  const name = path.basename(filename);
  // Use the same adapters for manual builds and the plain-response fallback.
  const loader = { isEnabled: (group, id) => group === "plugins" && context.enabled[id] === true };
  if (name === BUILD_ASSETS[0]) source = adaptBrowserRouter(source);
  const target = RENDERER_ASSET_TARGETS[name];
  if (target) source = adaptCoreRenderer(loader, target, source);
  return deployment.rewriteResources(source);
}

// Discover nested lazy chunks on every build, including new renderer exports.
function rendererAssets(projectRoot, root) {
  const directory = path.join(projectRoot, root, "assets");
  return fs.readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(?:m?js|css)$/i.test(entry.name))
    .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .sort();
}

function versionedDeployment(deployment, version) {
  if (!version) return deployment;
  const assetBasePath = `${deployment.basePath}__v/${version}/`;
  // Only renderer resources use the version prefix. API and navigation paths
  // must still use the configured application mount.
  return { ...deployment, assetBasePath, rewriteResources(source) {
    return deployment.rewriteResources(source.replace(/(["'`(])\/assets\//g,
      (_, delimiter) => `${delimiter}${assetBasePath}assets/`));
  } };
}

const activeFrontendBuild = NEXT_FRONTEND ? {
  root: NEXT_FRONTEND_ROOT,
  directory: "runtime/frontend-build/current-static",
  inputs: ["src/frontend-assets.js", "src/renderer-current-adapter.js",
    "src/deployment.js", "tools/build-frontend.js"],
  discover: rendererAssets,
  transform: adaptCurrentRenderer
} : { root: FRONTEND_ROOT, discover: rendererAssets, directory: "runtime/frontend-build/legacy-static" };

module.exports = {
  NEXT_FRONTEND, PACKAGED_FRONTEND_ROOT, activeFrontendBuild, rendererAssets, versionedDeployment,
  FRONTEND_ROOT, RENDERER_ASSET_TARGETS, BUILD_ASSETS, BUILD_INPUTS, buildContext, transformFrontend
};
