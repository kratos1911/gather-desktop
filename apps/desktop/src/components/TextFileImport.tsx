import { useEffect, useRef, useState } from "react";
import { LibraryClientError } from "../services/libraryClient";
import { readTextFile, type SelectedTextFile } from "../services/textFile";
import { publicTrial } from "../services/trialConfiguration";

const messages: Record<string, string> = {
  file_type: "Choose one of the supported file types.",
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
    "Choose a single PNG or JPEG image up to one megapixel.",
  file_pdf_invalid:
    "This file does not have a valid PDF header and trailer. Choose the original PDF file.",
};

export function TextFileImport({
  disabled,
  onSave,
  allowPdf = false,
  allowDocx = false,
  allowImages = false,
}: {
  disabled: boolean;
  allowPdf?: boolean;
  allowDocx?: boolean;
  allowImages?: boolean;
  onSave: (file: SelectedTextFile) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState<SelectedTextFile | null>(null);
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
    if (!selected || disabled || saving || reading) return;
    setSaving(true);
    setError(null);
    try {
      if (await onSave(selected)) {
        setSelected(null);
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
        aria-describedby="file-upload-note"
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
      <p id="file-upload-note">
        Saving uploads the file to your private cloud library for search.
        {allowImages && " Gather may generate a short description of an image to help you find it."}
      </p>
      {error && (
        <p role="alert">
          {messages[error] ??
            "Saving could not complete. Check the import status before trying a different file."}
        </p>
      )}
      <button
        className="pilot-action"
        disabled={!selected || disabled || saving || reading}
        onClick={() => void save()}
      >
        {reading || saving ? <span className="loading-ring" aria-hidden="true" /> : null}
        {reading ? "Checking file…" : saving ? "Saving…" : "Save selected file"}
      </button>
    </div>
  );
}
