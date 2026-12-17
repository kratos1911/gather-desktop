import { useId, useRef, useState } from "react";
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
  const suggested = source.bookmark?.insights?.suggested_tags ?? [];
  if (video)
    return [...suggested, video, video === "Instagram" ? "Reel" : "Video",
      ...(source.bookmark?.social?.tags ?? [])];
  if (suggested.length) return suggested;
  if (source.photo?.suggested_tags !== undefined) return source.photo.suggested_tags;
  if (source.photo?.labels.length) return source.photo.labels;
  const format = /\.(pdf|docx|md|markdown|txt|png|jpe?g)$/i.exec(source.title)?.[1]?.toUpperCase();
  const terms = (source.document_terms ?? []).filter((word) => word.length >= 4 && !common.has(word) && /\p{L}/u.test(word));
  return [format ?? (source.kind === "bookmark" ? "Link" : "Document"), ...terms.slice(0, 5)];
}

export default function SourceTags({
  source,
  busy,
  libraryTags,
  onChange,
}: {
  source: LibrarySource;
  busy: boolean;
  libraryTags: string[];
  onChange: (label: string, add: boolean) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const optionsId = useId();
  const saved = source.tags ?? [];
  const savedKeys = new Set(saved.map((label) => label.toLowerCase()));
  const seen = new Set(savedKeys);
  const disabled = busy || saved.length >= 16;
  const prefix = draft.trim().toLowerCase();
  const reusable = new Map<string, string>();
  for (const tag of libraryTags) {
    const key = tag.toLowerCase();
    if (!savedKeys.has(key) && !reusable.has(key)) reusable.set(key, tag);
  }
  const completions = prefix ? [...reusable.values()]
    .filter((tag) => tag.toLowerCase().startsWith(prefix))
    .sort((a, b) => a.localeCompare(b)).slice(0, 8) : [];
  async function add(tag: string, restoreFocus = false) {
    if (await onChange(reusable.get(tag.toLowerCase()) ?? tag, true)) {
      setDraft("");
      if (restoreFocus) input.current?.focus();
    }
  }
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
      </div>
      {automatic.length > 0 && (
        <div className="tag-suggestions">
          <p>Suggested tags</p>
          <div className="tag-list">
            {automatic.map((tag) => (
              <button className="source-tag source-tag-suggestion" key={tag} type="button"
                disabled={disabled} aria-label={`Add suggested tag ${tag}`}
                onClick={() => void add(tag, true)}>
                <span aria-hidden="true">+</span> {tag}
              </button>
            ))}
          </div>
        </div>
      )}
      <form className="tag-entry" onSubmit={async (event) => {
        event.preventDefault();
        const value = draft.trim();
        if (!disabled && value && !savedKeys.has(prefix)) await add(value);
      }}>
        <label htmlFor="tag-input" className="sr-only">Add a tag</label>
        <input id="tag-input" ref={input} list={optionsId} autoComplete="off"
          placeholder="Add a tag" value={draft} maxLength={48} disabled={disabled}
          onChange={(event) => setDraft(event.target.value)} />
        <datalist id={optionsId}>
          {completions.map((tag) => <option key={tag} value={tag} />)}
        </datalist>
        <button className="quiet-button" disabled={disabled || !prefix || savedKeys.has(prefix)}>Add</button>
      </form>
      {saved.length >= 16 && <small>Remove a tag to add another.</small>}
    </section>
  );
}
