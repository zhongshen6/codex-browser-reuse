# Editing Earlier Messages

The `message-history-edit` core adapter backports the official desktop app's
`allowEarlierMessages` flow from 26.1106.6628 into the pinned 26.917.9434 renderer.
It uses the existing official inline editor and conversation coordinator.

## Behavior

- Completed earlier user turns expose the same edit action as the latest turn.
- Sending an edit reverts history before the selected turn, then starts a new
  turn with the edited text. Subsequent turns are removed from active history.
- This does not undo commands or filesystem changes made by those turns.
- Paginated history uses `thread/revert` with `beforeTurnId`. Complete history
  uses the existing `thread/rollback` path with the number of affected turns.
- Running conversations and read-only views retain the existing edit guards.
- Attachment input and permission handling remain owned by the official code.
- Image-only turns can receive replacement text without dropping image input.
- A successful revert or rollback clears the thread's old notification replay
  entries, so refreshing cannot reconstruct turns removed from CLI history.

## Configuration And Build

The adapter is enabled by default. Set `plugins.message-history-edit` to `false`
in `extensions/config.json` to restore the packaged renderer's latest-turn policy.
Rebuild using `runtime/node/node.exe tools/build-frontend.js`, then refresh the
browser. Startup also rebuilds stale prepared assets automatically.

This feature needs private module closures, so its implementation lives in
`src/renderer-message-edit-adapter.js`. The extension manifest is a feature
switch, not a browser runtime injection. Exported official files are unchanged.
All signature checks fail explicitly after an incompatible frontend update.

The initial bundle and both lazy conversation modules share the same adapters
for prebuilt compressed resources and plain HTTP fallback responses. Installing
this adapter initially requires a backend restart to load the new asset routing.

## Verification

`tests/message-history-edit.test.js` executes the actual adapted coordinator
against mocked CLI boundaries. It covers earlier and latest turns, paginated
revert, complete-history rollback, synthetic turns, followers, running and
read-only guards, missing turns, attachment retention, CLI failures and disabling
the adapter. The static-resource tests also round-trip all prepared encodings.
