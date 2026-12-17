export type NoteDraft = { text: string; id: string };
export type NoteDrafts = Record<string, NoteDraft>;

// Keep drafts only in component memory. A save must not remove a later edit.
export function removeSavedDraft(drafts: NoteDrafts, requestId: string, noteId: string): NoteDrafts {
  if (drafts[requestId]?.id !== noteId) return drafts;
  const next = { ...drafts };
  delete next[requestId];
  return next;
}
