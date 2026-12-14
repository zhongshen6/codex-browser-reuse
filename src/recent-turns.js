const { randomUUID } = require("node:crypto");

// The renderer asks for five turns in descending order, using the same two
// opaque resume cursors. Keep only the position, never a copy of the history.
const PAGE = 100;
const MAX_AGE_MS = 15000;

function deferOutput(entry) {
  const { item } = entry;
  if (entry.outputDeferred || item.status !== "completed") return entry;
  if (item.type === "commandExecution" && item.aggregatedOutput != null) {
    return { ...entry, outputDeferred: true, item: { ...item, aggregatedOutput: null } };
  }
  // Only defer simple content the renderer knows how to fetch on expansion.
  const result = item.result;
  if (item.type === "mcpToolCall" && result?.content?.length &&
      result.structuredContent == null && result._meta == null) {
    return { ...entry, outputDeferred: true, item: { ...item, result: { ...result, content: [] } } };
  }
  return entry;
}

async function readTurn(state, params, rpc) {
  const read = async (cursor, limit) => {
    const response = await rpc({
      id: randomUUID(), method: "thread/items/list",
      params: { threadId: params.threadId, sortDirection: "desc", cursor, limit }
    });
    const page = response?.result;
    if (response?.error || !Array.isArray(page?.data) || !page.data.length ||
        page.data.length > limit || typeof page.backwardsCursor !== "string" ||
        (page.nextCursor !== null && (typeof page.nextCursor !== "string" || page.nextCursor === cursor))) {
      return null;
    }
    return page;
  };
  const page = await read(state.position, PAGE);
  if (!page || page.data.some(row => !row?.item?.id || !row.turnId)) return null;
  const boundary = page.data.findIndex(row => row.turnId !== params.turnId);
  const data = boundary < 0 ? page.data : page.data.slice(0, boundary);
  if (!data.length) return null;
  let position = page.nextCursor;
  let nextCursor = null;
  if (boundary >= 0) {
    // Never mix interleaved turns or skip the next expected turn.
    if (page.data.slice(boundary).some(row => row.turnId === params.turnId) ||
        (state.ids.length > 1 && page.data[boundary].turnId !== state.ids[1])) return null;
    if (state.ids.length > 1) {
      // Only the CLI can issue the exact cursor at a turn boundary.
      const prefix = await read(state.position, boundary);
      if (!prefix?.nextCursor || prefix.data.length !== boundary ||
          prefix.data.some((row, j) => row.item?.id !== data[j].item.id)) return null;
      position = prefix.nextCursor;
    }
  } else if (position) {
    // Exactly 100 items may end a turn. Peek one item ahead to distinguish
    // another page of the same turn from the start of the preceding turn.
    if (data.length !== PAGE) return null;
    const peek = await read(position, 1);
    const nextId = peek?.data[0]?.turnId;
    if (!nextId) return null;
    if (nextId === params.turnId) nextCursor = position;
    else if (state.ids.length > 1 && nextId !== state.ids[1]) return null;
  }
  if (!nextCursor && data.at(-1).item.type !== "userMessage") return null;
  return { position, result: { data: data.map(deferOutput), backwardsCursor: page.backwardsCursor, nextCursor } };
}

function createRecentTurns(defaultRpc, now = Date.now) {
  const sessions = new Map();
  return async function dispatch(request, session, rpc = defaultRpc) {
    const { method, params: p } = request;
    if (!session || !p?.threadId) return rpc(request);
    const state = sessions.get(session);
    if (method === "thread/resume") {
      // An older request finishing late cannot replace a newer snapshot.
      if (sessions.size >= 64) sessions.delete(sessions.keys().next().value);
      const pending = { threadId: p.threadId, until: now() + MAX_AGE_MS };
      sessions.set(session, pending);
      const response = await rpc(request);
      const result = response?.result;
      if (sessions.get(session) === pending && result?.thread?.id === p.threadId &&
          result.turnsBackwardsCursor && result.itemsBackwardsCursor) {
        Object.assign(pending, { turns: result.turnsBackwardsCursor, items: result.itemsBackwardsCursor,
          position: result.itemsBackwardsCursor, until: now() + MAX_AGE_MS });
      }
      return response;
    }
    if (!state || state.threadId !== p.threadId) return rpc(request);
    if (now() >= state.until || ["thread/revert", "thread/rollback", "thread/unsubscribe",
      "thread/delete", "turn/start"].includes(method)) {
      sessions.delete(session);
      return rpc(request);
    }
    if (!state.position || state.busy) return rpc(request);
    if (method === "thread/turns/list" && !state.ids && p.cursor === state.turns && p.limit === 5 &&
        p.itemsView === "notLoaded" && p.sortDirection === "desc") {
      const response = await rpc(request);
      const turns = response?.result?.data;
      if (Array.isArray(turns) && turns.length <= 5 && turns.every(turn => turn?.id)) {
        state.ids = turns.map(turn => turn.id);
      }
      return response;
    }
    // Only the resume snapshot or its exact continuation can advance.
    // Older turns, explicit output reads and new RPC shapes go to the CLI.
    if (method !== "thread/items/list" || !p.turnId || state.ids?.[0] !== p.turnId ||
        p.cursor !== (state.continuation ?? state.items) || p.limit !== PAGE || p.sortDirection !== "desc" ||
        p.deferOutput?.commandExecution !== true || p.deferOutput?.mcpToolCall !== true ||
        Object.keys(p.deferOutput).length !== 2 || Object.keys(p).length !== 6) return rpc(request);
    state.busy = true;
    const page = await readTurn(state, p, rpc).catch(() => null);
    if (sessions.get(session) !== state) return rpc(request);
    if (!page) {
      sessions.delete(session);
      return rpc(request);
    }
    state.continuation = page.result.nextCursor;
    if (!state.continuation) state.ids.shift();
    if (page.position && state.ids.length) {
      state.position = page.position;
      state.busy = false;
    } else sessions.delete(session);
    return { id: request.id, result: page.result };
  };
}

module.exports = { createRecentTurns };
