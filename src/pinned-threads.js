const { randomUUID } = require("node:crypto");

// Reserved section shared by the official desktop host and app-server.
const PINNED_SECTION_ID = "01984de2-8f74-7c91-a3b2-5c5e937cf318";
const unique = values => [...new Set(values)];

function createPinnedThreads({ rpc, readLegacy, updateLegacy }) {
  let pendingWrite = Promise.resolve();

  async function cli(method, params) {
    const reply = await rpc({ id: "pins-" + randomUUID(), method, params });
    if (reply.error) {
      throw Object.assign(new Error(reply.error.message), { rpcError: reply.error, status: 502 });
    }
    return reply.result;
  }

  async function listPages(method, params) {
    const rows = [];
    const seen = new Set();
    let cursor = null;
    do {
      const page = await cli(method, { ...params, cursor, limit: 100 });
      if (!Array.isArray(page?.data)) throw new Error("Invalid app-server page");
      rows.push(...page.data);
      cursor = page.nextCursor;
      if (cursor != null && seen.has(cursor)) throw new Error("Repeated app-server cursor");
      seen.add(cursor);
    } while (cursor != null);
    return rows;
  }

  async function readSections() {
    try {
      return await listPages("threadSection/list", {});
    } catch (error) {
      // Older binaries lack this protocol. Connection errors must still surface.
      if (error.rpcError?.code === -32601 ||
          /unknown variant .threadSection\/list./i.test(error.rpcError?.message || "")) return null;
      throw error;
    }
  }

  async function sectionThreadIds(sectionId) {
    const rows = await listPages("thread/list", {
      sectionId, sortKey: "section_position", useStateDbOnly: true, modelProviders: []
    });
    return rows.map(row => row.id);
  }

  function checkId(value) {
    if (typeof value !== "string" || !value.trim()) throw new Error("A thread or section ID is required");
    return value;
  }

  async function move(threadId, sectionId, beforeThreadId) {
    await cli("thread/section/move", {
      threadId: checkId(threadId), sectionId, beforeThreadId: beforeThreadId ?? null
    });
  }

  async function getThreadSection(threadId) {
    const result = await cli("thread/read", { threadId: checkId(threadId), includeTurns: false });
    if (!result?.thread) throw new Error("App server did not return the thread");
    return result.thread.section?.id ?? null;
  }

  function setLegacy({ threadId, pinned, beforeThreadId }) {
    updateLegacy(ids => {
      const next = ids.filter(id => id !== threadId);
      if (pinned) {
        const anchor = next.indexOf(beforeThreadId);
        next.splice(anchor < 0 ? next.length : anchor, 0, threadId);
      }
      return next;
    });
  }

  async function handle(operation, params) {
    const { hostId, threadId, pinned, useAppServerPins, beforeThreadId, movedThreadId, replacePlacement,
      threadIds, sectionId, previousSectionId, threadIdToMove, name } = params;
    if (hostId != null && hostId !== "local") {
      throw Object.assign(new Error("Only the local app server is available"), { status: 501 });
    }
    // Legacy callers and the browser's global-state query share the same store.
    const needsSections = operation === "listSections" ||
      (useAppServerPins && ["list", "set", "setOrder"].includes(operation));
    const sections = needsSections ? await readSections() : null;
    const serverPins = sections?.some(section => section.id === PINNED_SECTION_ID);
    switch (operation) {
      case "list": {
        const ordered = serverPins ? await sectionThreadIds(PINNED_SECTION_ID) : [];
        const legacy = readLegacy();
        const ids = unique([...ordered, ...(serverPins ? legacy.filter(id => !id.startsWith("task_")) : legacy)]);
        return { threadIds: ids, serverOrderedThreadIds: ordered, threadIdsByHostId: { local: ids } };
      }
      case "set": {
        checkId(threadId);
        if (typeof pinned !== "boolean") throw new Error("pinned must be a boolean");
        if (!serverPins) {
          setLegacy(params);
        } else if (pinned) {
          if (threadId === beforeThreadId) return { success: false };
          const ordered = await sectionThreadIds(PINNED_SECTION_ID);
          if (ordered.includes(threadId) && !replacePlacement && beforeThreadId == null) {
            return { success: false };
          }
          await move(threadId, PINNED_SECTION_ID, ordered.includes(beforeThreadId) ? beforeThreadId : null);
          setLegacy({ threadId, pinned: false });
        } else {
          // Unpin must preserve membership in another section.
          if (await getThreadSection(threadId) === PINNED_SECTION_ID) await move(threadId, null);
          setLegacy({ threadId, pinned: false });
        }
        return { success: true };
      }
      case "setOrder": {
        if (!Array.isArray(threadIds)) throw new Error("threadIds must be an array");
        const requested = unique(threadIds.map(checkId));
        if (serverPins && movedThreadId != null) {
          const ordered = await sectionThreadIds(PINNED_SECTION_ID);
          if (movedThreadId !== beforeThreadId) {
            const legacy = readLegacy();
            // An existing legacy pin can join the CLI section when dragged.
            if (!ordered.includes(movedThreadId) && !legacy.includes(movedThreadId)) return { success: false };
            if (!legacy.includes(movedThreadId) || !legacy.includes(beforeThreadId)) {
              await move(movedThreadId, PINNED_SECTION_ID, ordered.includes(beforeThreadId) ? beforeThreadId : null);
              setLegacy({ threadId: movedThreadId, pinned: false });
            }
          }
        }
        updateLegacy(ids => {
          const visible = requested.filter(id => !serverPins || ids.includes(id));
          // Legacy full replacement is used when transferring a thread. For a
          // mixed list retain any pins that were outside the visible selection.
          if (!serverPins) return visible;
          const selected = new Set(visible);
          let index = 0;
          return ids.map(id => selected.has(id) ? visible[index++] : id);
        });
        return { success: true };
      }
      case "listSections":
        if (sections === null) return { hostIds: [], sections: [] };
        return { hostIds: ["local"], sections: sections.filter(section => section.id !== PINNED_SECTION_ID)
          .map(({ id, name: sectionName }) => ({ id, name: sectionName, hostId: "local" })) };
      case "listSectionThreadIds": return sectionThreadIds(checkId(sectionId));
      case "setThreadSection":
        if (previousSectionId != null && await getThreadSection(threadId) !== previousSectionId) {
          return { success: false };
        }
        await move(threadId, sectionId == null ? null : checkId(sectionId), beforeThreadId);
        setLegacy({ threadId, pinned: false });
        return { success: true };
      case "createSection": {
        const { section } = await cli("threadSection/create", { name });
        if (threadIdToMove != null) {
          try {
            if (previousSectionId != null && await getThreadSection(threadIdToMove) !== previousSectionId) {
              throw new Error("Thread changed sections");
            }
            await move(threadIdToMove, section.id);
          } catch (error) {
            // Undo creation if the renderer requested one action that moves a thread.
            await cli("threadSection/delete", { sectionId: section.id });
            throw error;
          }
          setLegacy({ threadId: threadIdToMove, pinned: false });
        }
        return section;
      }
      case "updateSection":
      case "deleteSection":
        if (sectionId === PINNED_SECTION_ID) throw new Error("Cannot modify the built-in pinned section");
        await cli(operation === "updateSection" ? "threadSection/update" : "threadSection/delete",
          { sectionId: checkId(sectionId), ...(operation === "updateSection" ? { name } : {}) });
        return {};
      default: throw Object.assign(new Error("Unsupported thread section operation"), { status: 501 });
    }
  }

  return (operation, params = {}) => {
    if (["list", "listSections", "listSectionThreadIds"].includes(operation)) {
      return pendingWrite.then(() => handle(operation, params));
    }
    const result = pendingWrite.then(() => handle(operation, params));
    // Serialize read-modify-write operations across browser clients.
    pendingWrite = result.catch(() => {});
    return result;
  };
}

module.exports = { createPinnedThreads, PINNED_SECTION_ID };
