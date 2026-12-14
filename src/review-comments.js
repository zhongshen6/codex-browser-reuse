const { randomUUID } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");

function reviewCommentKey(comment) {
  if (comment.localPullRequestDiscussionUrl) return comment.localPullRequestDiscussionUrl;
  const { path, side, line, start_line = line, start_side = side } = comment.position;
  const range = start_side === side ? [Math.min(start_line, line), Math.max(start_line, line)] :
    [start_side, start_line, side, line];
  const body = comment.localPullRequestRootBody ?? comment.content
    .filter(item => item.content_type === "text").map(item => item.text).join("");
  return JSON.stringify([comment.localWorkspaceRoot, comment.localPullRequestReviewKey, path, side, range, body]);
}

function createReviewComments() {
  // These stores match the desktop host's process lifetime. Nothing goes into a chat file.
  const attachments = new Map();
  const reviews = new Map();
  let revision = 0;
  const read = threadId => ({ comments: attachments.get(threadId) ?? [], revision, editId: null });
  function commit(threadId, comments, editId = randomUUID()) {
    if (comments.length) attachments.set(threadId, comments);
    else attachments.delete(threadId);
    return { comments, revision: ++revision, editId };
  }

  return {
    read,
    edit(threadId, edit) {
      const original = read(threadId).comments;
      const next = [...original];
      for (const removed of edit.removed) {
        const index = next.findIndex(comment => isDeepStrictEqual(comment, removed));
        // A concurrent deletion makes a replacement stale, but pure deletes are idempotent.
        if (index === -1 && edit.added.length) return { ...read(threadId), editId: edit.id };
        if (index !== -1) next.splice(index, 1);
      }
      for (const { comment, index } of edit.added) next.splice(index, 0, comment);
      return commit(threadId, next, edit.id);
    },
    transfer(from, to) {
      if (from === to || !attachments.has(from)) return [];
      return [
        { conversationId: to, snapshot: commit(to, attachments.get(from)) },
        { conversationId: from, snapshot: commit(from, []) }
      ];
    },
    removeReviewThread(threadId, reviewKey) {
      const updates = [];
      for (const [conversationId, comments] of attachments) {
        const remaining = comments.filter(comment => comment.reviewThreadId !== threadId ||
          (reviewKey != null && comment.localPullRequestReviewKey !== reviewKey));
        if (remaining.length !== comments.length) updates.push({ conversationId, snapshot: commit(conversationId, remaining) });
      }
      return updates;
    },
    readReview(threadId) {
      return reviews.get(threadId) ?? { comments: [], revision: 0 };
    },
    appendReview(threadId, comments) {
      const current = this.readReview(threadId);
      const seen = new Set(current.comments.map(reviewCommentKey));
      const next = [...current.comments];
      for (const comment of comments) {
        const key = reviewCommentKey(comment);
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(comment);
      }
      if (next.length === current.comments.length) return current;
      const snapshot = { comments: next, revision: ++revision };
      reviews.set(threadId, snapshot);
      return snapshot;
    }
  };
}

module.exports = { createReviewComments };
