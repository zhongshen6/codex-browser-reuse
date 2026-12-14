/*
 * File input and clipboard snapshot adapted from LibreChat (MIT).
 * Copyright (c) 2026 LibreChat. See docs/licenses/LibreChat-MIT.txt.
 * Upstream commit and adaptation scope: docs/attachments.md.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.__codexBrowserAttachments = factory(root);
})(typeof window === "object" ? window : globalThis, function createBrowserAttachments(host) {
  const MAX_BYTES = 16 * 1024 * 1024;
  let activePicker = null;

  function clipboardFiles(clipboardData) {
    if (!clipboardData) return [];
    const files = Array.from(clipboardData.files || []);
    // Some providers expose file items without populating the FileList.
    if (!files.length) {
      for (const item of Array.from(clipboardData.items || [])) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    const copiedFiles = [];
    // LibreChat's handlePaste copies File objects before asynchronous routing.
    // Preserve display names here; the official registry supplies unique directories.
    for (const file of files) {
      const newFile = new host.File([file], file.name, {
        type: file.type,
        lastModified: file.lastModified
      });
      copiedFiles.push(newFile);
    }
    return copiedFiles;
  }

  function snapshotTransfer(clipboardData) {
    // Only the file collector consumes this snapshot. Text stays on the original event.
    return { files: clipboardFiles(clipboardData), items: [] };
  }

  function validateFile(file) {
    if (!file || !Number.isFinite(file.size) || file.size < 0) {
      throw new Error("Unable to read attachment");
    }
    if (file.size > MAX_BYTES) throw new Error("Attachment exceeds the 16 MiB limit");
  }

  function pickFiles({ accept, allowMultiple = true, imagesOnly = false } = {}) {
    activePicker?.();
    return new Promise((resolve, reject) => {
      // Adapted from LibreChat's FileUpload component, without its React dependency.
      const input = host.document.createElement("input");
      input.multiple = allowMultiple;
      input.type = "file";
      input.style.display = "none";
      input.accept = accept?.join(",") || (imagesOnly ? "image/*" : "");
      input.setAttribute("data-browser-attachment-picker", "");
      let settled = false;
      let focusTimer;
      const finish = (files, error) => {
        if (settled) return;
        settled = true;
        host.clearTimeout(focusTimer);
        host.removeEventListener("focus", onFocus);
        input.remove();
        if (activePicker === cancel) activePicker = null;
        error ? reject(error) : resolve(files);
      };
      const cancel = () => finish([]);
      const onFocus = () => {
        // Older browsers lack input's cancel event. Give their change event time to run.
        if (!("oncancel" in input)) {
          focusTimer = host.setTimeout(() => finish(Array.from(input.files || [])), 500);
        }
      };
      input.addEventListener("change", () => {
        const files = Array.from(input.files || []);
        input.value = "";
        finish(files);
      }, { once: true });
      input.addEventListener("cancel", cancel, { once: true });
      host.addEventListener("focus", onFocus);
      activePicker = cancel;
      host.document.body.append(input);
      // Do not await RPC/network work before this call: Android requires user activation.
      try { input.click(); } catch (error) { finish([], error); }
    });
  }

  async function pickHostFiles({ kind, acceptedFileExtensions, allowMultiple = true, imagesOnly = false } = {},
    { directory, request }) {
    // A directory in the desktop protocol is a backend path, not a browser upload.
    if (kind === "directory") {
      const selected = host.prompt("\u8bf7\u8f93\u5165\u540e\u7aef\u7535\u8111\u4e0a\u7684\u6587\u4ef6\u5939\u7edd\u5bf9\u8def\u5f84", "");
      const root = selected?.trim().replace(/^"(.+)"$/, "$1");
      if (!root) return [];
      const folder = await request("stat", root);
      if (folder.kind !== "directory") throw new Error("Expected a directory");
      const sep = folder.path.includes("\\") ? "\\" : "/";
      return [{ label: folder.name || folder.path, fsPath: folder.path,
        path: folder.path.replace(/[\\/]$/, "") + sep }];
    }
    const accept = imagesOnly ? ["image/*"] : acceptedFileExtensions?.map(ext => `.${ext.replace(/^\./, "")}`);
    const files = await pickFiles({ accept, allowMultiple, imagesOnly });
    for (const file of files) {
      validateFile(file);
      if (!file.name || /[\\/:]/.test(file.name) || /^\.+$/.test(file.name)) throw new Error("Invalid attachment name");
    }
    const result = [];
    // Preserve selection order and bound memory to one encoded file. A fresh
    // directory per file keeps duplicate names intact in the official composer.
    for (const file of files) {
      const target = `${directory}/${host.crypto.randomUUID()}/${file.name}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      const saved = await request("write", target, { dataBase64: host.btoa(binary) });
      result.push({ label: file.name, fsPath: saved.path, path: saved.path });
    }
    return result;
  }

  async function requireImagePath(pendingPath) {
    const filePath = await pendingPath;
    // A preview data URL is not proof that the CLI can access the image.
    if (typeof filePath !== "string" || !filePath) throw new Error("Unable to save image attachment");
    return filePath;
  }

  return { MAX_BYTES, clipboardFiles, snapshotTransfer, validateFile, pickFiles, pickHostFiles, requireImagePath };
});
