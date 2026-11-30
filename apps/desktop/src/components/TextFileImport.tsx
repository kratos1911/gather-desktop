import { useEffect, useRef, useState } from "react";
import { LibraryClientError } from "../services/libraryClient";
import { readTextFile, type SelectedTextFile } from "../services/textFile";
import { publicTrial } from "../services/trialConfiguration";

const messages: Record<string, string> = {
  file_type: "Choose a TXT or Markdown file (.txt, .md or .markdown).",
  file_size: publicTrial
    ? "Use PDF or DOCX up to 2 MiB, PNG/JPEG up to 1 MiB, or UTF-8 text up to 64 KiB."
    : "Choose a nonempty file no larger than 64 KiB.",
  file_encoding: "Save this file as UTF-8, then select it again.",
  file_controls: "This file contains binary or unsupported control characters.",
  file_empty: "This file has no searchable text.",
  file_read_failed: "The file could not be read. Select it again.",
  cancelled: "File reading cancelled.",
  file_docx_invalid:
    "This is not a DOCX archive. Choose an original .docx file.",
  file_image_invalid:
    "Choose a single PNG/JPEG image of at most one megapixel and 64 KiB. Animation is unsupported.",
  file_pdf_invalid:
    "This file does not have a valid PDF header and trailer. Choose the original PDF file.",
};

export function TextFileImport({
  disabled,
  onSave,
  allowPdf = false,
  allowDocx = false,
  allowImages = false,
  allowPhotoSearch = false,
}: {
  disabled: boolean;
  allowPdf?: boolean;
  allowDocx?: boolean;
  allowImages?: boolean;
  allowPhotoSearch?: boolean;
  onSave: (file: SelectedTextFile) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState<SelectedTextFile | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function choose(file: File | undefined) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSelected(null);
    setConfirmed(false);
    setError(null);
    setReading(!!file);
    if (!file) return;
    try {
      const result = await readTextFile(
        file,
        controller.signal,
        allowPdf,
        allowDocx,
        allowImages,
      );
      if (!controller.signal.aborted) setSelected(result);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof LibraryClientError
            ? failure.code
            : "file_read_failed",
        );
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }
  async function save() {
    if (!selected || !confirmed || disabled || saving || reading) return;
    setSaving(true);
    setError(null);
    try {
      if (await onSave(selected)) {
        setSelected(null);
        setConfirmed(false);
        if (input.current) input.current.value = "";
      }
    } catch {
      setError("file_save_failed");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="text-file-import">
      <label htmlFor="pilot-text-file">
        {allowImages
          ? "Choose an image or supported document"
          : allowDocx
            ? allowPdf
              ? "Choose a DOCX, PDF, TXT or Markdown file"
              : "Choose a DOCX, TXT or Markdown file"
            : allowPdf
              ? "Choose a PDF, TXT or Markdown file"
              : "Choose a TXT or Markdown file"}
      </label>
      <input
        id="pilot-text-file"
        ref={input}
        type="file"
        accept={
          (allowImages ? ".png,.jpg,.jpeg,image/png,image/jpeg," : "") +
          (allowDocx
            ? ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document," +
              (allowPdf ? ".pdf,application/pdf," : "") +
              ".txt,.md,.markdown,text/plain,text/markdown"
            : allowPdf
              ? ".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown"
              : ".txt,.md,.markdown,text/plain,text/markdown")
        }
        disabled={disabled || saving}
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      <p>
        {publicTrial ? "Public trial. " : "Private testing only. "}
        {allowImages && (allowPhotoSearch ? "PNG/JPEG, " : "PNG/JPEG printed English text, ")}
        {allowDocx
          ? allowPdf
            ? "DOCX body text, PDF with selectable text or UTF-8 text,"
            : "DOCX body text or UTF-8 text,"
          : allowPdf
            ? "PDF with selectable text, or UTF-8 text,"
            : "UTF-8,"}{" "}
        {publicTrial
          ? "up to 2 MiB for PDF/DOCX, 1 MiB for images, and 64 KiB for text."
          : "at most 64 KiB."}{" "}
        Choosing a file reads it locally; nothing is uploaded until you confirm
        and save.
      </p>
      {reading && <p role="status">Reading selected file locally…</p>}
      {selected && (
        <>
          <p>
            Selected: <strong>{selected.title}</strong> ·{" "}
            {selected.bytes.byteLength} bytes
          </p>
          <div
            className="paper text-file-preview"
            aria-label={
              selected.previewImage
                ? "Local image review"
                : selected.media.endsWith("wordprocessingml.document")
                  ? "Local Word document review"
                  : selected.media === "application/pdf"
                    ? "Local PDF review"
                    : "Local plain-text preview"
            }
          >
            {selected.preview}
            {selected.previewImage && (
              <img
                className="saved-image"
                src={selected.previewImage}
                alt={`Selected image: ${selected.title}`}
              />
            )}
          </div>
          {selected.previewTruncated && (
            <p>
              Preview shortened. Saving preserves the complete validated file.
            </p>
          )}
          <p>
            Saving sends the original file and filename to Gather’s Supabase
            database in Sydney. An automatic-mode server then sends text to the
            private CPU model in Mumbai for indexing; search also uses that
            model. Model calls count toward the pilot budget. Content stays
            stored after disconnect. Delete hides it immediately; the app
            confirms cleanup only after the server removes stored data.
            Unfinished cleanup remains available to retry. The pilot accepts
            only files that fit three processing passages.
            {selected.media.endsWith("wordprocessingml.document") &&
              " DOCX extraction includes main-body and table paragraph text, labelled by extracted paragraph number. It does not reproduce Word page layout, images, headers, footers or comments. Macros, embedded objects, tracked changes and unsupported active content are rejected; links are never followed."}
            {selected.media === "application/pdf" &&
              " PDFs may have at most 20 pages, each with selectable text. Encrypted, scanned, empty-page and active-content PDFs are unsupported. The reader shows extracted text with page numbers, not original page artwork."}
          </p>
          {(selected.media === "image/png" || selected.media === "image/jpeg") && (
            <p>
              {allowPhotoSearch
                ? "Gather processes the image in Mumbai to create a thumbnail and detect supported visual labels and readable text. Photos can be saved without readable text."
                : "Image decoding and OCR run in Gather’s API in Mumbai. Only recognized text is sent to the embedding model."}
            </p>
          )}
          <label className="text-file-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={disabled || saving}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            I have permission to use this nonsensitive file and understand the
            cloud storage and cleanup described above.
          </label>
          <button
            className="pilot-action"
            disabled={!confirmed || disabled || saving || reading}
            onClick={() => void save()}
          >
            Save selected file
          </button>
        </>
      )}
      {error && (
        <p role="alert">
          {messages[error] ??
            "Saving could not complete. Check the import status before trying a different file."}
        </p>
      )}
    </div>
  );
}
