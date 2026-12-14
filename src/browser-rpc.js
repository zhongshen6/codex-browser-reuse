const path = require("node:path");
const { randomUUID } = require("node:crypto");

function watchPath(value, root) {
  // The app://fs/@fs/ prefix and a leading slash on Windows drive paths
  // belong to the renderer. Preserve native paths including UNC shares.
  if (value.startsWith("app://fs/@fs/")) value = decodeURIComponent(value.slice("app://fs/@fs/".length));
  if (/^\/[a-z]:[\\/]/i.test(value)) return value.slice(1);
  if (/^[a-z][\w+.-]*:/i.test(value) || path.isAbsolute(value)) return value;
  if (typeof root !== "string" || !path.isAbsolute(root) || !value.trim()) return value;
  return path.resolve(root, value);
}

async function adaptBrowserRpc({ request, hostId, watchRoot }, rpc) {
  const params = request?.params;
  if (!params || (hostId && hostId !== "local")) return request;
  if (request.method === "fs/watch" && typeof params.path === "string") {
    const target = watchPath(params.path, watchRoot);
    return target === params.path ? request : { ...request, params: { ...params, path: target } };
  }
  if (request.method !== "plugin/read" || !params.remoteMarketplaceName ||
      params.marketplacePath || typeof params.pluginName !== "string" ||
      /^[a-zA-Z0-9_~-]+$/.test(params.pluginName)) return request;

  // The desktop picker may pass a qualified plugin id or a display name.
  // Resolve against the CLI catalog, never strip arbitrary punctuation or
  // fall back to another marketplace with a similarly named plugin.
  const list = await rpc({ method: "plugin/list", id: `plugin-alias-${randomUUID()}`,
    params: { forceRefetch: false } });
  if (list.error) return request;
  const entries = (list.result?.marketplaces ?? []).filter(market => !market.path && market.name === params.remoteMarketplaceName)
    .flatMap(market => market.plugins);
  const matches = entries.filter(plugin => [plugin.id, plugin.name, plugin.interface?.displayName,
    `${plugin.name}@${params.remoteMarketplaceName}`, plugin.remotePluginId && `${plugin.remotePluginId}@${params.remoteMarketplaceName}`]
    .includes(params.pluginName));
  if (matches.length !== 1 || !matches[0].remotePluginId ||
      !/^[a-zA-Z0-9_~-]+$/.test(matches[0].remotePluginId)) return request;
  return { ...request, params: { ...params, pluginName: matches[0].remotePluginId } };
}

module.exports = { adaptBrowserRpc };
