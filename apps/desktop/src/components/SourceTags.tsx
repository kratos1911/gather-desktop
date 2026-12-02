import { useState } from "react";
import type { LibrarySource } from "../services/libraryClient";
import { videoPlatform } from "../services/bookmarks";

const common = new Set([
  "about", "after", "also", "been", "before", "being", "from", "have", "here",
  "into", "more", "other", "over", "some", "such", "than", "that", "their",
  "there", "these", "they", "this", "those", "upon", "were", "what", "when",
  "where", "which", "while", "will", "with", "would", "your",
]);

function suggestions(source: LibrarySource): string[] {
  const video = source.bookmark ? videoPlatform(source.bookmark.url) : null;
  if (video)
    return [video, video === "Instagram" ? "Reel" : "Video", ...(source.bookmark?.social?.tags ?? [])];
  if (source.photo?.labels.length) return source.photo.labels;
  const format = /\.(pdf|docx|md|markdown|txt|png|jpe?g)$/i.exec(source.title)?.[1]?.toUpperCase();
  const terms = (source.document_terms ?? []).filter((word) => word.length >= 4 && !common.has(word) && /\p{L}/u.test(word));
  return [format ?? (source.kind === "bookmark" ? "Link" : "Document"), ...terms.slice(0, 5)];
}

export default function SourceTags({
  source,
  busy,
  onChange,
}: {
  source: LibrarySource;
  busy: boolean;
  onChange: (label: string, add: boolean) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const saved = source.tags ?? [];
  const seen = new Set(saved.map((label) => label.toLowerCase()));
  const automatic = suggestions(source).filter((label) => {
    const key = label.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return (
    <section className="source-tags" aria-labelledby="source-tags-heading">
      <h3 id="source-tags-heading">Tags</h3>
      <div className="tag-list">
        {saved.map((tag) => (
          <span key={tag} className="source-tag source-tag-saved">
            {tag}
            <button type="button" disabled={busy} aria-label={`Remove tag ${tag}`}
              onClick={() => void onChange(tag, false)}>×</button>
          </span>
        ))}
        {automatic.map((tag) => <span className="source-tag" key={tag}>{tag}</span>)}
      </div>
      <form className="tag-entry" onSubmit={async (event) => {
        event.preventDefault();
        const value = draft.trim();
        if (value && await onChange(value, true)) setDraft("");
      }}>
        <label htmlFor="tag-input" className="sr-only">Add a tag</label>
        <input id="tag-input" placeholder="Add a tag" value={draft}
          maxLength={48} disabled={busy || saved.length >= 16} onChange={(event) => setDraft(event.target.value)} />
        <button className="quiet-button" disabled={busy || !draft.trim() || saved.length >= 16}>Add</button>
      </form>
      {saved.length >= 16 && <small>Remove a tag to add another.</small>}
    </section>
  );
}
