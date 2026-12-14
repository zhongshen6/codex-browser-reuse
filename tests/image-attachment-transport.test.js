const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function fixture() {
  const source = fs.readFileSync(path.join(__dirname, "../src/bridge.js"), "utf8");
  const start = source.indexOf("            async persistImageFileToTemp(");
  const end = source.indexOf("            async countFolderFiles(", start);
  assert.ok(start >= 0 && end > start);
  const uploads = [];
  // Run the real service with a fake HTTP endpoint, without writing user files.
  const service = vm.runInNewContext(`({ ${source.slice(start, end)} })`, {
    Uint8Array, ArrayBuffer, btoa,
    fetch: async (route, options) => {
      uploads.push({ route, ...JSON.parse(options.body) });
      return { ok: true, json: async () => ({ path: "test-image.png" }) };
    }
  });
  return { service, uploads };
}

test("image transport preserves each byte from renderer streams and existing byte buffers", async () => {
  const { service, uploads } = fixture();
  const input = Uint8Array.of(0, 137, 255, 13, 10, 128);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(input.subarray(0, 2));
      controller.enqueue(input.subarray(2));
      controller.close();
    }
  });
  for (const bytes of [stream, input, input.buffer]) {
    assert.equal(await service.persistImageFileToTemp({ bytes, mimeType: "image/png" }), "test-image.png");
    const upload = uploads.at(-1);
    assert.equal(upload.route, "/__bridge/image-attachment");
    assert.equal(upload.mimeType, "image/png");
    assert.deepEqual(Buffer.from(upload.dataBase64, "base64"), Buffer.from(input));
  }
});

test("image transport rejects empty streams and cancels oversized uploads", async () => {
  const { service, uploads } = fixture();
  const empty = new ReadableStream({ start(controller) { controller.close(); } });
  await assert.rejects(service.persistImageFileToTemp({ bytes: empty }), /empty/);
  let cancelled = false;
  const oversized = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(16 * 1024 * 1024 + 1)); },
    cancel() { cancelled = true; }
  });
  await assert.rejects(service.persistImageFileToTemp({ bytes: oversized }), /too large/);
  assert.equal(cancelled, true);
  assert.equal(uploads.length, 0);
});

test("sent-image preview reads files from the explicitly local environment", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/bridge.js"), "utf8");
  const start = source.indexOf("            async readBinary(");
  const end = source.indexOf("            async getThumbnailDataUrl(", start);
  assert.ok(start >= 0 && end > start);
  const reads = [];
  const service = vm.runInNewContext(`({ ${source.slice(start, end)} })`, {
    localFileRequest: async (...args) => {
      reads.push(args);
      return { dataBase64: "aW1hZ2U=", mimeType: "image/png" };
    }
  });
  const input = { path: "C:/attachments/example.png", hostId: "local", environmentId: "local", maxBytes: 16 };
  const image = await service.readBinary(input);
  assert.equal(image.contentsBase64, "aW1hZ2U=");
  assert.equal(image.mimeType, "image/png");
  assert.equal(reads[0][0], "read");
  assert.equal(reads[0][1], input.path);
  assert.equal(reads[0][2].representation, "base64");
  assert.equal(reads[0][2].maxBytes, 16);
  // Other environments and scoped reads cannot silently fall back to local paths.
  await assert.rejects(service.readBinary({ ...input, environmentId: "remote" }), /Only local/);
  await assert.rejects(service.readBinary({ ...input, followSymlinks: false }), /Scoped/);
  assert.equal(reads.length, 1);
});
