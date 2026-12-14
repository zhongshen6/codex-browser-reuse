const path = require("node:path");

// Identify private entry points by the packaged build, not by scanning every
// lazy module for loosely matching minified names.
const PRIMARY_CHUNK = "49792.d8d33ace73.js";
const ROUTES_CHUNK = "886197.c743fd93b0.js";
const THREAD_CHUNK = "728869.3fb9466725.js";
const TURN_CHUNK = "761057.71d417d957.js";
const ROOT_CHUNK = "31059.112d89d68d.js";
const targets = new Set([PRIMARY_CHUNK, ROUTES_CHUNK, THREAD_CHUNK, TURN_CHUNK, ROOT_CHUNK]);

function replaceOnce(source, signature, replacement) {
  const offset = source.indexOf(signature);
  if (offset < 0 || source.indexOf(signature, offset + signature.length) !== -1) {
    throw new Error("Current renderer adapter signature changed: " + signature);
  }
  return source.replace(signature, replacement);
}

function adaptCurrentRenderer(filename, source, deployment) {
  const name = path.basename(filename);
  if (name === PRIMARY_CHUNK) {
    // Observe the service registry after the official RPC handshake. Missing
    // methods can be detected at lookup even when the renderer never calls them.
    source = replaceOnce(source,
      '(0,V.setAppHost)((0,$.o)(K)),(0,V.setAppServices)(await V.appHost.services),await (0,s.y5)',
      '(0,V.setAppHost)((0,$.o)(K));const browserServices=await V.appHost.services;(0,V.setAppServices)(window.__codexFrontendAudit?.watchServices(browserServices)??browserServices),await (0,s.y5)');
    // Expose the official local manager and bind it to the renderer's app scope.
    source = replaceOnce(source, 'function K(){return!1}function $(e,t)',
      'function K(e){return e==="local"}function $(e,t)');
    source = replaceOnce(source, 'function W(e){var t;let n,r,u,w,O,L,U,G,F,H,j=',
      'function W(e){window.__codexBrowserBindManager?.(e);var t;let n,r,u,w,O,L,U,G,F,H,j=');
    source = replaceOnce(source, 'tH5d:(function(e,t,n){n.d(t,{v6:',
      'tH5d:(function(e,t,n){n.d(t,{browserManager:()=>((scope,host,owner)=>{e9(scope,host);return new r.gR(()=>scope.get(e5,host),"client",owner)}),v6:');
    // The local CLI owns archival. This browser host has no desktop worktree
    // cleanup queue, so both operations can proceed straight to the CLI.
    source = replaceOnce(source, 'pendingThreadArchives:{async add(e,{cwd:n,cleanupWorktree:r})',
      'pendingThreadArchives:t==="local"?{async add(){},async remove(){}}:{async add(e,{cwd:n,cleanupWorktree:r})');
    // Populate the renderer's display fallback from the CLI preview without
    // turning it into a saved name or interfering with later title generation.
    source = replaceOnce(source, 'f&&(e.title=f),e.originator=l.originator',
      'f?(e.title=f):"local"===s&&(e.fallbackSearchTitle??=(0,tl.Vm)(l,tl.wp)??void 0),e.originator=l.originator');
    source = replaceOnce(source, 'title:f||null,originator:l.originator',
      'title:f||null,fallbackSearchTitle:!f&&"local"===s?(0,tl.Vm)(l,tl.wp)??void 0:void 0,originator:l.originator');
    // The host can register the local manager before the route bootstraps.
    // Initialize the paged summary list on its first live refresh either way.
    source = replaceOnce(source, 'let a=("expanded"===t||r)&&i>50,s=this.params.host.readThreadListOriginators',
      'let a=("expanded"===t||r||("local"===this.params.hostId&&!this.fetchedRecentConversations))&&i>50,s=this.params.host.readThreadListOriginators');
  }
  if (name === ROOT_CHUNK) {
    source = replaceOnce(source, 'l.__codexRoot=(0,n.createRoot)(a)',
      'l.__codexRoot=(0,n.createRoot)(a,window.__codexFrontendAudit?.reactOptions)');
  }
  if (name === ROUTES_CHUNK) {
    // Report navigation after the official memory router has committed it.
    source = replaceOnce(source, "{key:q,pathname:G,search:B,state:H}=(0,j.zy)()",
      "{key:q,pathname:G,search:B,hash:browserHash,state:H}=(0,j.zy)()");
    source = replaceOnce(source, "pW.O.routeChanged(L,G,X)},[q,G,X,L])",
      "pW.O.routeChanged(L,G,X),window.__codexBrowserRouteChanged?.({pathname:G,search:B,hash:browserHash})},[q,G,X,L,B,browserHash])");
  }
  if (name === THREAD_CHUNK || name === TURN_CHUNK) {
    // The same plugin enables the edit action and the existing submission flag.
    // Keep the renderer's ownership, active-turn and CLI version checks.
    const gate = name === THREAD_CHUNK ? 'ee=(0,ea.Zj)("1937538638")' : 'ej=(0,ef.Zj)("1937538638")';
    const host = name === THREAD_CHUNK ? "d" : "v";
    source = replaceOnce(source, gate, `${gate}||(${host}==="local"&&window.__codexBrowserEarlierMessageEdit===true)`);
  }
  // Rspack prefixes both lazy scripts and CSS with this runtime field.
  return deployment.rewriteResources(source).replace(
    /\b([\w$]+)\.p="\/"(?=,\1\.j=)/g,
    (_match, runtime) => `${runtime}.p=${JSON.stringify(deployment.assetBasePath || deployment.basePath)}`
  );
}

module.exports = { currentRendererTargets: targets, adaptCurrentRenderer };
