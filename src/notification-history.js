// A reverted thread is rehydrated from CLI history. Its previous notification
// stream must not recreate discarded turns when a browser reconnects at zero.
function pruneThreadNotifications(entries, threadId) {
  if (typeof threadId !== "string" || !threadId) return 0;
  const originalLength = entries.length;
  let write = 0;
  for (const entry of entries) {
    const params = entry.message?.params;
    const owner = params?.threadId ?? params?.conversationId ?? params?.thread?.id;
    // Match the event owner, never IDs embedded in message text or tool output.
    // Preserve other threads, global events and their original sequence values.
    if (owner !== threadId) entries[write++] = entry;
  }
  entries.length = write;
  return originalLength - write;
}

module.exports = { pruneThreadNotifications };
