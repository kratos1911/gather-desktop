/** Local, bounded file preparation only. No network or persistence. */
import {
  LibraryClientError,
  DOCX_MEDIA,
  imageDataURL,
  validImageBytes,
  type DocumentMedia,
} from "./libraryClient";
import { uploadLimit } from "./trialConfiguration";

export const MAX_TEXT_FILE_BYTES = 65536;
export type SelectedTextFile = Readonly<{
  title: string;
  media: DocumentMedia;
  bytes: Uint8Array;
  preview: string;
  previewTruncated: boolean;
  previewImage?: string;
}>;

function hasControls(value: string, allowLayout = false): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (
      (code < 32 && !(allowLayout && [9, 10, 13].includes(code))) ||
      (code >= 127 && code <= 159)
    )
      return true;
  }
  return false;
}

export async function readTextFile(
  file: File,
  signal: AbortSignal,
  allowPdf = false,
  allowDocx = false,
  allowImages = false,
): Promise<SelectedTextFile> {
  if (signal.aborted) throw new LibraryClientError("cancelled");
  const media = /\.pdf$/i.test(file.name)
    ? "application/pdf"
    : /\.docx$/i.test(file.name)
      ? DOCX_MEDIA
      : /\.png$/i.test(file.name)
        ? "image/png"
        : /\.jpe?g$/i.test(file.name)
          ? "image/jpeg"
          : /\.txt$/i.test(file.name)
            ? "text/plain"
            : "text/markdown";
  const maximum = uploadLimit(media);
  if (
    !file.name ||
    Array.from(file.name).length > 500 ||
    hasControls(file.name) ||
    file.name.includes("/") ||
    file.name.includes("\\") ||
    !(
      /\.(txt|md|markdown)$/i.test(file.name) ||
      (allowPdf && /\.pdf$/i.test(file.name)) ||
      (allowDocx && /\.docx$/i.test(file.name)) ||
      (allowImages && /\.(png|jpe?g)$/i.test(file.name))
    )
  )
    throw new LibraryClientError("file_type");
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > maximum)
    throw new LibraryClientError("file_size");
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    const cleanup = () => {
      signal.removeEventListener("abort", abort);
    };
    const abort = () => reader.abort();
    reader.onload = () => {
      cleanup();
      if (signal.aborted) return reject(new LibraryClientError("cancelled"));
      if (
        !(reader.result instanceof ArrayBuffer) ||
        reader.result.byteLength !== file.size ||
        reader.result.byteLength > maximum
      )
        return reject(new LibraryClientError("file_size"));
      resolve(new Uint8Array(reader.result));
    };
    reader.onerror = () => {
      cleanup();
      reject(new LibraryClientError("file_read_failed"));
    };
    reader.onabort = () => {
      cleanup();
      reject(new LibraryClientError("cancelled"));
    };
    signal.addEventListener("abort", abort, { once: true });
    // Bound the actual read as well as the metadata check.
    reader.readAsArrayBuffer(file.slice(0, maximum + 1));
  });
  if (signal.aborted) throw new LibraryClientError("cancelled");
  if (/\.(png|jpe?g)$/i.test(file.name)) {
    const media = /\.png$/i.test(file.name) ? "image/png" : "image/jpeg";
    if (!validImageBytes(bytes, media))
      throw new LibraryClientError("file_image_invalid");
    return Object.freeze({
      title: file.name,
      media,
      bytes,
      previewTruncated: false,
      preview:
        "Image selected locally. After you confirm and save, Gather will read printed English text using OCR. Object and scene search is not enabled.",
      previewImage: imageDataURL(media, bytes),
    });
  }
  if (/\.docx$/i.test(file.name)) {
    if (String.fromCharCode(...bytes.slice(0, 4)) !== "PK\x03\x04")
      throw new LibraryClientError("file_docx_invalid");
    return Object.freeze({
      title: file.name,
      media: DOCX_MEDIA,
      bytes,
      preview:
        "Word document selected locally. Gather will validate the archive and extract body-text paragraphs after you confirm and save. This is not an extracted-text preview.",
      previewTruncated: false,
    });
  }
  if (/\.pdf$/i.test(file.name)) {
    const header = String.fromCharCode(...bytes.slice(0, 9));
    const tail = String.fromCharCode(...bytes.slice(-1024));
    if (
      !/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(header) ||
      !/%%EOF[\t\n\f\r ]*$/.test(tail)
    )
      throw new LibraryClientError("file_pdf_invalid");
    return Object.freeze({
      title: file.name,
      media: "application/pdf",
      bytes,
      preview:
        "PDF selected locally. Text and page references will be extracted by Gather after you confirm and save. This is not an extracted-text preview.",
      previewTruncated: false,
    });
  }
  let body: string;
  try {
    body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw new LibraryClientError("file_encoding");
  }
  if (hasControls(body, true)) throw new LibraryClientError("file_controls");
  // Match the backend whitespace policy after removing only leading BOMs.
  if (
    /^[\t\n\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/u.test(
      body.replace(/^\uFEFF+/u, ""),
    )
  )
    throw new LibraryClientError("file_empty");
  const points = Array.from(body);
  return Object.freeze({
    title: file.name,
    media: /\.txt$/i.test(file.name) ? "text/plain" : "text/markdown",
    bytes,
    preview: points.slice(0, 2400).join(""),
    previewTruncated: points.length > 2400,
  });
}
