const path = require("node:path");
const { lstat } = require("node:fs/promises");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");

const ignoredDirectories = [".git", ".gradle", ".idea", ".kotlin", ".next", ".turbo", ".venv",
  "build", "coverage", "dist", "node_modules", "out", "target", "vendor"];
const fileFlags = ["--hidden", "--no-config", "--no-follow",
  ...ignoredDirectories.flatMap(name => ["--iglob", "!**/" + name + "/**"])];

function parseMasks(value) {
  const masks = [];
  let start = 0;
  let braces = 0;
  let brackets = false;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (escaped) escaped = false;
    else if (char === "\\") escaped = true;
    else if (char === "[") brackets = true;
    else if (char === "]") brackets = false;
    else if (!brackets && char === "{") braces++;
    else if (!brackets && char === "}") braces--;
    else if (!brackets && !braces && char === ",") {
      masks.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (braces || brackets || escaped) throw Object.assign(new Error("Invalid file mask"), { code: "invalid-file-mask" });
  masks.push(value.slice(start).trim());
  return masks.filter(Boolean).sort((a, b) => Number(a.startsWith("!")) - Number(b.startsWith("!")));
}

function searchMatch(root, line) {
  const entry = JSON.parse(line);
  if (entry.type !== "match") return null;
  const { path: file, lines, line_number: lineNumber, submatches } = entry.data;
  if (!file.text || !lines.text || !submatches.length) return null;
  const cleaned = lines.text.replace(/\r?\n$/, "");
  const bytes = Buffer.from(cleaned);
  // ripgrep offsets are UTF-8 byte offsets. The renderer indexes UTF-16.
  const ranges = submatches.slice(0, 32).map(({ start, end }) => ({
    start: bytes.subarray(0, start).toString().length,
    end: bytes.subarray(0, end).toString().length
  }));
  const first = ranges[0].start;
  let start = cleaned.length <= 512 ? 0 : Math.max(0, first - 24);
  if (/[\uDC00-\uDFFF]/u.test(cleaned[start])) start--;
  const prefix = start > 0 ? "\u2026" : "";
  let end = Math.min(cleaned.length, start + 511 - prefix.length);
  if (/[\uD800-\uDBFF]/u.test(cleaned[end - 1])) end--;
  const matchedPath = path.resolve(root, file.text);
  return { path: matchedPath, root, relativePath: path.relative(root, matchedPath).split(path.sep).join("/"),
    line: lineNumber, column: first + 1, preview: prefix + cleaned.slice(start, end) + (end < cleaned.length ? "\u2026" : ""),
    matchRanges: ranges.filter(range => range.start < end)
      .map(range => ({ start: range.start - start + prefix.length, end: Math.min(range.end, end) - start + prefix.length })) };
}

function startRipgrep(executable, args, root, signal) {
  const child = spawn(executable, args, { cwd: root, signal, windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  let childError;
  child.stderr.setEncoding("utf8").on("data", data => { stderr = (stderr + data).slice(0, 2048); });
  child.on("error", error => { childError = error; });
  const done = new Promise(resolve => {
    child.on("close", code => resolve({ code, stderr, error: childError }));
  });
  return { child, done };
}

async function* workspaceSearch({ executable, resolvePath, operation, params, signal }) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  try {
    if (params?.hostId !== "local") {
      yield { type: "error", code: "unsupported-host" };
      return;
    }
    if (!Array.isArray(params.roots) || !params.roots.length || params.roots.length > 20 ||
        params.roots.some(root => typeof root !== "string" || root.length > 4096)) {
      throw new Error("Invalid search roots");
    }
    const roots = [...new Set(params.roots.map(root => resolvePath(root, { mustExist: true })))];
    const recent = operation === "recentFiles";
    const files = new Map();
    const { query, fileMask = "" } = params;
    if (!recent && (typeof query !== "string" || !query.trim() || query.length > 256 ||
        typeof fileMask !== "string" || fileMask.length > 256 || /[\0\r\n]/.test(query + fileMask))) {
      throw new Error("Invalid search input");
    }
    const flags = recent ? [...fileFlags, "--files", "--sortr", "modified", "--null", "--", "."]
      : ["--json", "--line-buffered", "--fixed-strings", "--smart-case", "--no-ignore-dot", "--max-filesize", "10M",
        ...parseMasks(fileMask).map(mask => "--glob=" + mask), ...fileFlags, "--", query, "."];

    let matches = 0;
    for (const root of roots) {
      deadline.throwIfAborted();
      const { child, done } = startRipgrep(executable, flags, root, deadline);
      try {
        if (recent) {
          // Keep only the first twenty paths from each modification-ordered root.
          let tail = "";
          let count = 0;
          child.stdout.setEncoding("utf8");
          for await (const chunk of child.stdout) {
            const names = (tail + chunk).split("\0");
            tail = names.pop();
            for (const name of names.slice(0, 20 - count)) {
              const target = path.resolve(root, name);
              const stat = await lstat(target).catch(error => {
                if (error.code === "ENOENT") return null;
                throw error;
              });
              if (stat?.isFile()) files.set(target, { path: target, updatedAt: stat.mtimeMs });
              count++;
            }
            if (count >= 20) { child.kill(); break; }
          }
          if (count >= 20) continue;
        } else {
          const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
          for await (const line of lines) {
            deadline.throwIfAborted();
            const match = searchMatch(root, line);
            if (!match) continue;
            yield { type: "match", match };
            if (++matches >= 100) {
              yield { type: "done", limited: true };
              return;
            }
          }
        }
        const { code, stderr, error } = await done;
        deadline.throwIfAborted();
        if (error?.code === "ENOENT") {
          yield { type: "error", code: "missing-ripgrep" };
          return;
        }
        if (error || (code !== 0 && code !== 1)) {
          yield { type: "error", code: /error parsing glob/i.test(stderr) ? "invalid-file-mask" : "search-failed" };
          return;
        }
      } finally {
        if (child.exitCode === null) child.kill();
        // Wait for the process to release its working directory on Windows.
        await done;
      }
    }
    if (recent) yield { type: "files", files: [...files.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20) };
    else yield { type: "done", limited: false };
  } catch (error) {
    if (!signal.aborted) {
      yield { type: "error", code: error.code === "invalid-file-mask" ? error.code : "search-failed" };
    }
  }
}

module.exports = { workspaceSearch };
