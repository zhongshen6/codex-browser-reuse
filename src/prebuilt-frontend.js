const fs = require("node:fs");
const path = require("node:path");
const { BUILD_INPUTS, FRONTEND_ROOT } = require("./frontend-assets");

const BUILD_DIRECTORY = "runtime/frontend-build";
// Compression settings are independent of the hash of the decoded bytes.
const BROTLI_QUALITY = 11;

function fileStamp(filename) {
  const stat = fs.statSync(filename);
  if (!stat.isFile()) throw new Error(`Not a regular file: ${filename}`);
  // Metadata checks avoid hashing megabytes of JavaScript on every request.
  return { size: stat.size, mtimeMs: stat.mtimeMs };
}

function sameStamp(left, right) {
  return left?.size === right?.size && left?.mtimeMs === right?.mtimeMs;
}

function createPrebuiltFrontend(projectRoot, build = {}) {
  const rendererRoot = build.root || FRONTEND_ROOT;
  const inputs = build.inputs || BUILD_INPUTS;
  const directory = path.join(projectRoot, build.directory || BUILD_DIRECTORY);
  const manifestPath = path.join(directory, "manifest.json");
  let lastStamp;
  let manifest;

  function version(context) {
    try {
      const stamp = fileStamp(manifestPath);
      // A manual rebuild becomes visible without restarting the HTTP process.
      if (!sameStamp(stamp, lastStamp)) {
        manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        lastStamp = stamp;
      }
      if (manifest.format !== 2 || !/^[a-f0-9]{24}$/.test(manifest.version) ||
          JSON.stringify(manifest.context) !== JSON.stringify(context)) return null;
      for (const input of inputs) {
        if (!sameStamp(manifest.inputs[input], fileStamp(path.join(projectRoot, input)))) return null;
      }
      return manifest.version;
    } catch { return null; }
  }

  function filesFor(filename, sourceStat) {
    try {
      // Relative identities allow moving the complete project directory.
      const relative = path.relative(projectRoot, filename).split(path.sep).join("/");
      if (!relative.startsWith(`${rendererRoot}/assets/`)) return null;
      const entry = manifest.assets[relative];
      if (!entry || !sameStamp(entry.input, sourceStat)) return null;
      const files = {};
      // Missing compressed variants are negotiable; missing plain output is not.
      for (const [encoding, artifact] of Object.entries(entry.files)) {
        // The manifest cannot escape its output directory or expose arbitrary files.
        if (!["identity", "gzip", "br"].includes(encoding) ||
            !/^[a-f0-9]{64}\.(?:raw|gz|br)$/.test(artifact.name)) return null;
        const output = path.join(directory, artifact.name);
        try {
          const stat = fs.statSync(output);
          if (stat.isFile() && stat.size === artifact.size) files[encoding] = { filename: output, stat };
        } catch {}
      }
      return files.identity ? files : null;
    } catch {
      // Missing, invalid or stale builds never trigger runtime compression.
      return null;
    }
  }

  function complete(names, context) {
    // Validate the shared build inputs once, not once per chunk at startup.
    if (!version(context) || manifest.brotliQuality !== BROTLI_QUALITY ||
        !names.length || Object.keys(manifest.assets || {}).length !== names.length) return false;
    return names.every(name => {
      const filename = path.join(projectRoot, rendererRoot, "assets", name);
      const files = filesFor(filename, fs.statSync(filename, { throwIfNoEntry: false }));
      return files?.identity && files.gzip && files.br;
    });
  }
  function lookup(filename, sourceStat, context) {
    return version(context) ? filesFor(filename, sourceStat) : null;
  }
  return { lookup, version, complete };
}

module.exports = { BUILD_DIRECTORY, BROTLI_QUALITY, fileStamp, sameStamp, createPrebuiltFrontend };
