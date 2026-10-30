const fs = require("node:fs");
const path = require("node:path");

function readJsonLines(filePath) {
  if (!fs.existsSync(filePath)) return [];
  return fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

function classify(entry) {
  const message = String(entry.error?.message || entry.error?.error || "").toLowerCase();
  if (/token_revoked|rate limit|usage|403 forbidden|401/.test(message)) return "upstream-account-or-auth";
  if (/invalid request|unknown variant|invalid remote plugin id|deserialized without a base path/.test(message)) {
    return "cli-schema-or-version-compatibility";
  }
  if (/outside the browser reuse workspace|path is required|path does not exist|absolute path/.test(message)) {
    return "bridge-path-validation";
  }
  if (/not loaded|already has an active writer|forked history|archived|thread not found/.test(message)) {
    return "cli-thread-state";
  }
  if (entry.kind === "host-fetch" && entry.status === 501) return "unsupported-host-capability";
  return entry.kind === "rpc-transport" ? "bridge-transport" : "other-cli-or-bridge-error";
}

function summarize({ logDirectory = path.resolve(__dirname, "..", "logs") } = {}) {
  const errors = readJsonLines(path.join(logDirectory, "bridge-request-errors.jsonl"));
  const requests = readJsonLines(path.join(logDirectory, "bridge-request-log.jsonl"));
  const byClass = new Map();
  const byKey = new Map();
  for (const entry of errors) {
    const category = classify(entry);
    byClass.set(category, (byClass.get(category) || 0) + 1);
    const key = `${entry.kind || "unknown"}:${entry.key || "unknown"}`;
    const current = byKey.get(key) || { key, count: 0, classes: {}, samples: [] };
    current.count += 1;
    current.classes[category] = (current.classes[category] || 0) + 1;
    if (current.samples.length < 2 && entry.error?.message) {
      current.samples.push(String(entry.error.message).slice(0, 240));
    }
    byKey.set(key, current);
  }
  const unhandled = requests.filter(entry => entry.category === "unhandled");
  const unhandledCounts = new Map();
  for (const entry of unhandled) {
    unhandledCounts.set(entry.key, (unhandledCounts.get(entry.key) || 0) + 1);
  }
  return {
    generatedAt: new Date().toISOString(),
    logDirectory,
    totals: { errors: errors.length, requests: requests.length, unhandled: unhandled.length },
    classes: [...byClass.entries()].sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count })),
    topErrors: [...byKey.values()].sort((a, b) => b.count - a.count).slice(0, 40),
    unhandledKeys: [...unhandledCounts.entries()].sort((a, b) => b[1] - a[1])
      .map(([key, count]) => ({ key, count }))
  };
}

if (require.main === module) {
  const logDirectory = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  process.stdout.write(`${JSON.stringify(summarize({ logDirectory }), null, 2)}\n`);
}

module.exports = { classify, summarize };
