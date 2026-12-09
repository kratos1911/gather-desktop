import { useId, useState } from "react";

export default function ItemNotes({ notes, busy, onSave }: {
  notes: string;
  busy: boolean;
  onSave: (draft: string, expected: string) => Promise<{ notes: string; saved: boolean } | null>;
}) {
  const id = useId();
  const [draft, setDraft] = useState(notes);
  const [expected, setExpected] = useState(notes);
  const [message, setMessage] = useState("");
  const [latest, setLatest] = useState<string | null>(null);
  const tooLong = Array.from(draft).length > 2048;

  return (
    <form className="item-notes" onSubmit={async (event) => {
      event.preventDefault();
      if (busy || tooLong || latest !== null || draft === expected) return;
      setMessage("");
      const receipt = await onSave(draft, expected);
      if (!receipt) return;
      if (receipt.saved) {
        setExpected(receipt.notes);
        setDraft(receipt.notes);
        setMessage("Note saved");
      } else {
        setLatest(receipt.notes);
        setMessage("This note changed elsewhere. Use the latest note or keep your draft before saving.");
      }
    }}>
      <label htmlFor={id}>Notes</label>
      <textarea id={id} rows={4} placeholder="Add a note to find this later"
        value={draft} disabled={busy} onChange={(event) => {
          setDraft(event.target.value);
          if (latest === null) setMessage("");
        }} />
      <div className="item-note-actions">
        <button className="quiet-button" disabled={busy || tooLong || latest !== null || draft === expected}>Save note</button>
      </div>
      {tooLong && <p role="alert">Use 2,048 characters or fewer.</p>}
      {message && <p role="status">{message}</p>}
      {latest !== null && (
        <div className="item-note-actions">
          <button className="quiet-button" type="button" onClick={() => {
            setDraft(latest);
            setExpected(latest);
            setLatest(null);
            setMessage("");
          }}>Use latest note</button>
          <button className="quiet-button" type="button" onClick={() => {
            setExpected(latest);
            setLatest(null);
            setMessage("");
          }}>Keep my draft</button>
        </div>
      )}
    </form>
  );
}
