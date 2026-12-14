const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { createHash, randomUUID } = require("node:crypto");
const { promisify } = require("node:util");
const { loadDeployment } = require("../src/deployment");
const { createExtensionLoader } = require("../src/extension-loader");
const {
  FRONTEND_ROOT, BUILD_ASSETS, BUILD_INPUTS, buildContext, transformFrontend, activeFrontendBuild, versionedDeployment
} = require("../src/frontend-assets");
const { BUILD_DIRECTORY, BROTLI_QUALITY, fileStamp, sameStamp, createPrebuiltFrontend } = require("../src/prebuilt-frontend");

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

async function buildFrontend(projectRoot, { discover, assetNames = BUILD_ASSETS, transform = transformFrontend,
  root = FRONTEND_ROOT, directory = BUILD_DIRECTORY, inputs: inputNames = BUILD_INPUTS } = {}) {
  const deployment = loadDeployment(projectRoot);
  const loader = createExtensionLoader({
    root: path.join(projectRoot, "extensions"),
    configPath: path.join(projectRoot, "extensions/config.json")
  });
  const context = buildContext(deployment, loader);
  const output = path.join(projectRoot, directory);
  // Source metadata describes the local installation, not a frontend version.
  const inputs = Object.fromEntries(inputNames.map(name => [name, fileStamp(path.join(projectRoot, name))]));
  const assets = {};
  fs.mkdirSync(output, { recursive: true });
  if (discover) assetNames = discover(projectRoot, root);
  if (!assetNames.length) throw new Error("No renderer scripts or styles found");
  // Compute one stable URL namespace for the whole module graph. Relative
  // imports inherit it, including lazy chunks and stylesheet references.
  const digest = createHash("sha256").update(JSON.stringify({ root, context }));
  for (const name of inputNames) digest.update(fs.readFileSync(path.join(projectRoot, name)));
  for (const name of assetNames) {
    const relative = `${root}/assets/${name}`;
    const filename = path.join(projectRoot, relative);
    const input = fileStamp(filename);
    digest.update(JSON.stringify([name, input.size])).update(fs.readFileSync(filename));
    assets[relative] = { input };
  }
  const version = digest.digest("hex").slice(0, 24);
  const mount = versionedDeployment(deployment, discover ? version : null);
  const generated = new Map();
  async function prepare(body, hash) {
    // Reuse content-addressed artifacts across builds. Repair truncated codecs
    // based on the previous manifest, even when the source bytes are unchanged.
    const cached = previous.get(hash);
    if (cached && ["identity", "gzip", "br"].every(key => {
      const file = cached[key];
      return file && file.name === `${hash}.${{ identity: "raw", gzip: "gz", br: "br" }[key]}` &&
        fs.statSync(path.join(output, file.name), { throwIfNoEntry: false })?.size === file.size;
    })) return cached;
    const [gz, br] = await Promise.all([gzip(body, { level: 6 }), brotli(body, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY }
    })]);
    const files = {};
    for (const [encoding, extension, bytes] of [["identity", "raw", body], ["gzip", "gz", gz], ["br", "br", br]]) {
      const artifact = `${hash}.${extension}`;
      const temporary = path.join(output, `${artifact}.${randomUUID()}.tmp`);
      fs.writeFileSync(temporary, bytes);
      fs.renameSync(temporary, path.join(output, artifact));
      files[encoding] = { name: artifact, size: bytes.length };
    }
    return files;
  }
  const previous = new Map();
  try {
    const last = JSON.parse(fs.readFileSync(path.join(output, "manifest.json"), "utf8"));
    // Older manifests cannot establish the quality of their .br files.
    if (last.brotliQuality === BROTLI_QUALITY) {
      for (const { files } of Object.values(last.assets)) previous.set(files.identity.name.slice(0, 64), files);
    }
  } catch { /* First build or unreadable manifest. */ }
  async function buildAsset(name) {
    const relative = `${root}/assets/${name}`;
    const filename = path.join(projectRoot, relative);
    const body = Buffer.from(transform(name, fs.readFileSync(filename, "utf8"), mount, context), "utf8");
    const hash = createHash("sha256").update(body).digest("hex");
    if (!generated.has(hash)) generated.set(hash, prepare(body, hash));
    assets[relative].files = await generated.get(hash);
  }
  // Bound memory use even for exports with thousands of lazy chunks.
  const queue = assetNames.values();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const name of queue) await buildAsset(name);
  }));
  // Do not publish a build if someone changed its inputs while it was running.
  for (const [name, stamp] of Object.entries(inputs)) {
    if (!sameStamp(stamp, fileStamp(path.join(projectRoot, name)))) throw new Error(`Build input changed: ${name}`);
  }
  for (const [name, entry] of Object.entries(assets)) {
    if (!sameStamp(entry.input, fileStamp(path.join(projectRoot, name)))) throw new Error(`Asset changed: ${name}`);
  }
  if (JSON.stringify(context) !== JSON.stringify(buildContext(loadDeployment(projectRoot), loader))) {
    throw new Error("Frontend configuration changed during build");
  }
  const manifest = { format: 2, version, brotliQuality: BROTLI_QUALITY, context, inputs, assets };
  // Replacing this small index publishes every prepared resource as one build.
  const temporary = path.join(output, `manifest.${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, JSON.stringify(manifest) + "\n");
  fs.renameSync(temporary, path.join(output, "manifest.json"));
  // Delete only recognized artifacts inside this fixed build directory.
  const keep = new Set(["manifest.json", ...Object.values(assets).flatMap(entry =>
    Object.values(entry.files).map(file => file.name))]);
  for (const name of fs.readdirSync(output)) {
    if (/^[a-f0-9]{64}\.(raw|gz|br)$/.test(name) && !keep.has(name)) {
      fs.unlinkSync(path.join(output, name));
    }
  }
  return manifest;
}

async function ensureFrontendBuild(projectRoot, { build = buildFrontend, frontend } = {}) {
  const deployment = loadDeployment(projectRoot);
  const loader = createExtensionLoader({
    root: path.join(projectRoot, "extensions"),
    configPath: path.join(projectRoot, "extensions/config.json")
  });
  const context = buildContext(deployment, loader);
  // The reader uses relative paths and the same freshness rules as HTTP.
  const prepared = createPrebuiltFrontend(projectRoot, frontend);
  // One startup check covers every expected artifact, including missing codecs.
  const names = frontend?.discover?.(projectRoot, frontend.root) || frontend?.assetNames || BUILD_ASSETS;
  const current = prepared.complete(names, context);
  if (current) return { rebuilt: false };
  // Startup owns rebuilding; HTTP requests only read prepared files.
  await build(projectRoot, frontend);
  return { rebuilt: true };
}

if (require.main === module) {
  const projectRoot = path.resolve(__dirname, "..");
  // Manual rebuilds use the same implementation as startup's stale-build repair.
  buildFrontend(projectRoot, activeFrontendBuild).then(manifest => {
    const entries = Object.values(manifest.assets);
    const size = key => (entries.reduce((sum, entry) => sum + entry.files[key].size, 0) / 1e6).toFixed(1);
    console.log(`${entries.length} files (${manifest.version}): ${size("identity")} MB -> gzip ${size("gzip")} MB, br ${size("br")} MB`);
    console.log("Frontend build ready. No backend restart is required to read new artifacts.");
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { buildFrontend, ensureFrontendBuild };
