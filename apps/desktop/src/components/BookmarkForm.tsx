import { useRef, useState, type FormEvent } from "react";
import { bookmarkAddress } from "../services/bookmarks";

export default function BookmarkForm({
  disabled,
  error,
  canIndex,
  onSave,
}: {
  disabled: boolean;
  error?: string;
  canIndex: boolean;
  onSave: (requestId: string, title: string, url: string, notes: string, index: boolean) => Promise<void>;
}) {
  const request = useRef<{ id: string; payload: string } | null>(null);
  const [message, setMessage] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get("title") ?? "").trim();
    const notes = String(fields.get("notes") ?? "").trim();
    let url: string;
    try {
      url = bookmarkAddress(String(fields.get("url") ?? "").trim()).href;
      if (new TextEncoder().encode(notes).length > 8192) throw new Error();
    } catch {
      setMessage("Enter a public web address and keep any notes under 8 KiB.");
      return;
    }
    setMessage("");
    const payload = JSON.stringify([title, url, notes]);
    if (request.current?.payload !== payload)
      request.current = { id: crypto.randomUUID(), payload };
    try {
      await onSave(request.current.id, title, url, notes, canIndex && fields.has("index"));
    } catch {
      setMessage("The link could not be saved. Try again.");
    }
  }

  return (
    <form className="bookmark-form" onSubmit={(event) => void save(event)}>
      <label htmlFor="bookmark-url">Web address</label>
      <input id="bookmark-url" name="url" type="url" required maxLength={4096} disabled={disabled} />
      <label htmlFor="bookmark-title">Title (optional)</label>
      <input id="bookmark-title" name="title" maxLength={500} disabled={disabled} />
      <label htmlFor="bookmark-notes">Notes (optional)</label>
      <textarea id="bookmark-notes" name="notes" rows={4} maxLength={2048} disabled={disabled} />
      {canIndex && (
        <>
          <label className="library-remember-sign-in">
            <input type="checkbox" name="index" defaultChecked disabled={disabled} />
            Index readable page text
          </label>
          <p>Indexing contacts the website from this device and saves a text snapshot in your private library. If the site can’t be read, you can still find the saved link by title and notes.</p>
        </>
      )}
      {(message || error) && <p role="alert">{message || error}</p>}
      <button className="add-file" disabled={disabled}>{disabled ? "Saving…" : "Save link"}</button>
    </form>
  );
}
