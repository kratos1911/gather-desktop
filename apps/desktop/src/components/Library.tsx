import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  LibraryClient,
  LibraryClientError,
  isImageMedia,
  type LibrarySource,
  type ProcessingStatus,
  type SearchWindow,
} from "../services/libraryClient";
import { LibraryWorkspace } from "../services/libraryWorkspace";
import { connectBrowserCapture } from "../services/browserCapture";
import { openSavedOriginal } from "../services/openSavedOriginal";
import { bookmarkAddress, matchesBookmark, openBookmark, supportsBookmarkCapture, videoPlatform } from "../services/bookmarks";
import {
  libraryEndpoint,
  connectedPilot,
} from "../services/pilotConfiguration";
import { PILOT_EMAILS, signInPilot } from "../services/pilotAuth";
import { MODEL_MESSAGES } from "../services/modelAvailability";
import { publicTrial, supportEmail } from "../services/trialConfiguration";
import {
  checkTrialAccess,
  requestPasswordReset,
  signInPublic,
  signInRenewable,
  signUpPublic,
  type TrialAccess,
} from "../services/publicAuth";
import {
  forgetSession,
  RememberedSession,
  supportsRememberedSession,
} from "../services/rememberedSession";
import { TextFileImport } from "./TextFileImport";
import BookmarkForm from "./BookmarkForm";
import SourceTags from "./SourceTags";
import { ModelConnection } from "./ModelConnection";
import { PolicyPage, type PolicyKind } from "./PolicyPage";
import AppUpdate from "./AppUpdate";
import "./Library.css";

const messages: Record<string, string> = {
  ...MODEL_MESSAGES,
  trial_storage_exhausted:
    "Your trial storage is full. Delete an unneeded file and finish its cleanup before saving another.",
  source_quota_exceeded:
    "Your library has reached its limit. Delete an unneeded item and finish its cleanup to free a slot.",
  bookmark_invalid: "Enter a public HTTP or HTTPS address.",
  bookmark_disabled: "Saving links is unavailable on this server.",
  bookmark_open_failed: "Gather couldn’t open the link in your browser.",
  tag_invalid: "Enter a tag of up to 48 characters.",
  tag_limit: "Remove a tag to add another.",
  bookmark_page_unavailable: "The link is saved. Gather couldn’t read the page text.",
  bookmark_index_failed: "The link is saved. Gathering the page text didn’t finish. You can try again.",
  trial_access_denied:
    "Confirm your email before signing in. The trial may also be full or closed.",
  trial_status_unavailable:
    "Gather could not check your access. Try again or sign in again.",
  signup_failed:
    "Account creation could not finish. Check your details or try again later.",
  reset_request_failed:
    "Gather couldn’t request a reset email. Check your connection and try again in a minute.",
  signup_age: "Gather’s public trial is available to people aged 18 and over.",
  upload_size: publicTrial
    ? "Choose a PDF or DOCX up to 2 MiB, an image up to 1 MiB, or text up to 64 KiB."
    : "Choose a file up to 64 KiB.",
  network_unavailable:
    "The library is unreachable. Check your connection, then retry the same action.",
  service_unavailable:
    "The service could not finish this action. Try again after checking the connection.",
  library_unavailable:
    "Your saved library could not load. Refresh to try again; your files have not been removed.",
  busy: "Another action is finishing. Please wait before trying again.",
  timeout:
    "This action reached its deadline. If you were saving a file, use Retry same import to avoid duplicates.",
  session_required:
    "Your session is unavailable. Sign out, then sign in again.",
  pilot_signin_failed:
    "Sign-in failed. Check your account password, then try again.",
  remembered_session_expired: "Your saved sign-in expired. Sign in again.",
  remembered_session_unavailable:
    "Gather couldn’t restore your sign-in. Check your connection and try again.",
  remembered_session_storage:
    "Windows couldn’t update your saved sign-in. Try again.",
  forget_session_failed:
    "Gather closed your library, but Windows couldn’t remove your saved sign-in. Try forgetting it again before closing Gather.",
  session_changed: "Your saved sign-in changed. Sign in again.",
  source_unavailable:
    "This saved version is no longer available. Refresh your library to see its current state.",
  original_save_failed:
    "Gather could not save a copy in Downloads. Check that the folder is available and try again.",
  original_saved_without_viewer:
    "The file is in Downloads → Gather. Open it there with an app that supports this format.",
  processing_not_eligible:
    "This attempt cannot resume yet. Refresh first; the job may be active, complete, waiting, or outside automatic processing.",
  cleanup_pending:
    "The file is hidden from search. Cleanup is still pending; use Finish cleanup to retry.",
  access_denied:
    "File import is not enabled by this server. Use the configured private Gather build.",
  invalid_request:
    "The file or request was rejected. Check the supported format, 64 KiB size limit and three-passage budget.",
  cancelled: "Request cancelled. A submitted file may still have been saved.",
  docx_invalid:
    "The DOCX archive could not be safely parsed. Choose the original Word document.",
  docx_archive_limit:
    "This DOCX archive exceeds the expanded-size or structure limits. No partial document was saved.",
  docx_active_content:
    "This DOCX contains macros, an unsafe relationship or active content that this pilot rejects.",
  docx_unsupported_content:
    "This DOCX uses unsupported objects, fields or tracked changes. Use a plain main-body document.",
  docx_text_required: "No searchable main-body paragraph text was found.",
  docx_text_limit:
    "Extracted DOCX text exceeds 64 KiB. No partial document was saved.",
  docx_paragraph_limit:
    "This pilot accepts at most 128 nonempty extracted paragraphs.",
  docx_invalid_output:
    "DOCX validation failed. The document was not published.",
  docx_size: publicTrial
    ? "Choose a nonempty DOCX of at most 2 MiB."
    : "Choose a nonempty DOCX of at most 64 KiB.",
  image_size: publicTrial
    ? "Choose a nonempty PNG/JPEG image of at most 1 MiB."
    : "Choose a nonempty PNG/JPEG image of at most 64 KiB.",
  image_invalid:
    "This image could not be safely decoded. Choose an original PNG or JPEG.",
  image_dimensions:
    "This pilot accepts images of at most one megapixel and 4,096 pixels per side.",
  image_animated: "Choose a single image. Animated images are unsupported.",
  image_text_required:
    "No readable text was found. Try a clear image of printed English text. Photo object search is not enabled.",
  image_text_limit: "The image contains more text than this OCR pilot accepts.",
  image_region_limit: "The image exceeds the 128 text-region limit.",
  image_invalid_output:
    "OCR validation failed. No partial image result was published.",
  image_parser_unavailable: "Image OCR is unavailable on this server.",
  image_busy: "Another document is being checked. Wait before trying again.",
  image_timeout: "OCR reached its deadline. It was not retried automatically.",
  image_cancelled: "Image processing was cancelled.",
  docx_busy: "Another document is being checked. Wait before trying again.",
  docx_timeout:
    "DOCX extraction reached its deadline. It was not retried automatically.",
  docx_parser_unavailable: "DOCX extraction is unavailable on this server.",
  pdf_encrypted:
    "Password-protected PDFs are unsupported. Choose an unencrypted PDF you have permission to use.",
  pdf_text_required:
    "Every PDF page must have selectable text. Scanned or empty pages are unsupported in this first PDF pilot.",
  pdf_active_content:
    "This PDF contains forms or active actions that this pilot does not support.",
  pdf_page_limit: "This pilot accepts PDFs with at most 20 pages.",
  pdf_text_limit:
    "Extracted PDF text exceeds 64 KiB. No partial document was saved.",
  pdf_stream_limit:
    "A PDF content stream exceeds the processing limit. No partial document was saved.",
  pdf_invalid:
    "The PDF could not be safely parsed. Choose a valid PDF with selectable text.",
  pdf_invalid_output: "PDF validation failed. The file was not published.",
  pdf_size: publicTrial
    ? "Choose a nonempty PDF of at most 2 MiB."
    : "Choose a nonempty PDF of at most 64 KiB.",
  pdf_timeout:
    "PDF extraction reached its deadline. It was not retried automatically.",
  pdf_busy: "Another PDF is being checked. Wait before trying again.",
  pdf_parser_unavailable:
    "PDF extraction is unavailable on this server. TXT and Markdown remain available.",
};
const filters = [
  "Everything",
  "PDFs",
  "Word documents",
  "Images",
  "Markdown",
  "Text files",
  "Links",
] as const;
type Filter = (typeof filters)[number];
type Panel = "import" | "bookmark" | "settings" | PolicyKind | null;

function Icon({
  kind,
}: {
  kind: "add" | "grid" | "settings" | "search" | "close";
}) {
  const paths = {
    add: "M12 5v14M5 12h14",
    grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
    settings: "M4 7h16M4 17h16M9 4v6M16 14v6",
    search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M16 16l5 5",
    close: "M6 6l12 12M18 6 6 18",
  };
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[kind]} />
    </svg>
  );
}

/** Native modal focus containment and Escape handling, with focus restored on close. */
function PanelDialog({
  title,
  children,
  dismiss,
  reader = false,
  compact = false,
  detail = false,
}: {
  title: string;
  children: ReactNode;
  dismiss: () => void;
  reader?: boolean;
  compact?: boolean;
  detail?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`library-dialog${reader ? " library-reader" : ""}${compact ? " library-dialog-compact" : ""}${detail ? " library-item-detail" : ""}`}
      aria-labelledby="library-panel-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header className="dialog-heading">
        <h2 id="library-panel-title">{title}</h2>
        <button
          className="icon-button"
          aria-label={`Close ${title}`}
          onClick={dismiss}
        >
          <Icon kind="close" />
        </button>
      </header>
      <div className="dialog-content">{children}</div>
    </dialog>
  );
}

function fileType(title: string) {
  if (/\.(png|jpe?g)$/i.test(title)) return "Images";
  if (/\.docx$/i.test(title)) return "Word documents";
  if (/\.pdf$/i.test(title)) return "PDFs";
  return /\.(md|markdown)$/i.test(title) ? "Markdown" : "Text files";
}
function fileLabel(title: string) {
  if (fileType(title) === "Images")
    return /\.png$/i.test(title) ? "PNG" : "JPEG";
  if (fileType(title) === "Word documents") return "DOCX";
  if (fileType(title) === "PDFs") return "PDF";
  return fileType(title) === "Markdown" ? "MD" : "TXT";
}
function matches(title: string, filter: Filter) {
  return filter === "Everything" || fileType(title) === filter;
}

function documentWords(value: string) {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}
const CARD_EXCERPT_LIMIT = 144;

function resultExcerpt(text: string, query = "", limit = 240) {
  const excerpt = text.replace(/\s+/gu, " ").trim();
  const points = Array.from(excerpt);
  if (points.length <= limit) return excerpt;

  const phrase = query.replace(/\s+/gu, " ").trim();
  const match = phrase
    ? new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu").exec(
        excerpt,
      )
    : null;
  // For semantic hits with no literal phrase, use the start of the ranked window.
  const matchStart = match
    ? Array.from(excerpt.slice(0, match.index)).length
    : 0;
  let start = Math.max(0, matchStart - 32);
  if (start > 0 && points[start - 1] !== " " && points[start] !== " ") {
    const boundary = points.indexOf(" ", start);
    if (boundary >= start && boundary < matchStart) start = boundary + 1;
  }
  const prefix = start > 0 ? "…" : "";
  const end = start + limit - prefix.length;
  const suffix = end < points.length ? "…" : "";
  const snippet = points
    .slice(start, end - suffix.length)
    .join("")
    .trim();
  const wordEnd = snippet.lastIndexOf(" ");
  const visible =
    suffix && wordEnd > snippet.length - 20
      ? snippet.slice(0, wordEnd)
      : snippet;
  return prefix + visible + suffix;
}

function photoForVersion(
  source: LibrarySource | undefined,
  versionId: string | null | undefined,
) {
  return versionId != null && source?.published_version_id === versionId
    ? source.photo
    : undefined;
}

function bookmarkExcerpt(source: LibrarySource) {
  return source.bookmark?.insights?.summary ||
    source.bookmark?.social?.caption.trim() || source.preview || source.bookmark?.notes || "";
}

function CardPreview({
  photo,
  onThumbnailLoad,
  children,
}: {
  photo?: LibrarySource["photo"];
  onThumbnailLoad?: () => void;
  children: ReactNode;
}) {
  return (
    <span className={photo ? "card-preview with-thumbnail" : "card-preview"}>
      {photo && (
        <img
          className="photo-thumbnail"
          alt=""
          width="80"
          height="68"
          loading={onThumbnailLoad ? "eager" : "lazy"}
          decoding="async"
          src={`data:image/jpeg;base64,${photo.thumbnail_base64}`}
          onLoad={onThumbnailLoad}
        />
      )}
      <span className="card-preview-copy">{children}</span>
    </span>
  );
}
function resultCitation(hit: SearchWindow) {
  if (hit.photo_description) return "Generated photo description";
  const location = hit.ocr_regions
    ? `OCR regions ${hit.ocr_regions.join(", ")}`
    : hit.paragraphs
      ? `Paragraphs ${hit.paragraphs.join(", ")}`
      : hit.pages
        ? `Pages ${hit.pages.join(", ")}`
        : null;
  const offsets = `${hit.start}–${hit.end}`;
  return location
    ? `${location} · extracted characters ${offsets}`
    : `Characters ${offsets}`;
}
function processingLabel(
  status: Pick<
    LibrarySource,
    "state" | "attempts" | "error_code" | "can_resume" | "processing_health"
  >,
) {
  if (status.processing_health === "scheduled")
    return status.attempts
      ? "Automatic retry scheduled"
      : "Queued for processing";
  if (status.processing_health === "capacity")
    return "Waiting for processing capacity";
  if (status.processing_health === "quota")
    return "Allowance reached · resumes after reset";
  if (
    status.processing_health === "exhausted" ||
    (status.state === "failed" && status.attempts === 3)
  )
    return "Processing failed · attempt limit reached";
  if (
    status.processing_health === "interrupted" ||
    (status.state === "processing" && status.can_resume)
  )
    return status.can_resume
      ? "Processing interrupted · ready to resume"
      : "Processing interrupted · recovery unavailable";
  if (status.state === "processing") return "Processing";
  if (status.state === "queued" && status.attempts)
    return status.can_resume === false
      ? "Waiting before recovery is available"
      : "Waiting for explicit recovery";
  if (status.state === "failed") return "Processing failed";
  if (status.state === "queued") return "Queued for processing";
  if (status.state === "ready") return "Ready to search";
  return "No published text";
}

function statusLabel(source: LibrarySource) {
  const replacement =
    source.published_version_id &&
    source.published_version_id !== source.processing_version_id;
  if (replacement && source.processing_health)
    return `Saved version available · ${processingLabel(source).toLowerCase()}`;
  if (replacement)
    return `Saved version available · replacement ${source.state ?? "pending"}`;
  if (source.published_version_id) return "Ready to search";
  return processingLabel(source);
}

function processingActively(source: LibrarySource | ProcessingStatus) {
  return !source.can_resume && (
    source.processing_health === "active" ||
    source.processing_health === "scheduled" ||
    (!source.processing_health &&
      (source.state === "processing" ||
        (source.state === "queued" && !source.attempts)))
  );
}

function BookmarkCard({
  source,
  busy,
  onOpen,
  onDelete,
  onIndex,
  onRead,
}: {
  source: LibrarySource;
  busy: boolean;
  onOpen: (url: string) => void;
  onDelete: () => void;
  onIndex?: () => void;
  onRead?: () => void;
}) {
  if (!source.bookmark) return null;
  const { url } = source.bookmark;
  const excerpt = resultExcerpt(bookmarkExcerpt(source), "", CARD_EXCERPT_LIMIT);
  return (
    <li className="saved-card published">
      <div className="card-meta">
        <span>LINK</span>
        <small title={url}>{bookmarkAddress(url).hostname}</small>
      </div>
      <button className="card-open" disabled={busy} onClick={() => onRead ? onRead() : onOpen(url)}>
        <span className="card-title" role="heading" aria-level={2} title={source.title}>{source.title}</span>
        <span className={`inline-progress ${source.published_version_id ? "ready-label" : "pending-label"}`}>
          {processingActively(source) && <span className="loading-ring" aria-hidden="true" />}
          {source.published_version_id ? "Page text searchable"
            : source.job_id ? processingLabel(source) : "Link saved"}
        </span>
        {excerpt && <span className="result-excerpt library-card-excerpt">{excerpt}</span>}
      </button>
      <div className="card-actions">
        <button className="quiet-button" disabled={busy} onClick={() => onOpen(url)}>
          Open link
        </button>
        {onRead && <button className="quiet-button" disabled={busy} onClick={onRead}>{source.published_version_id ? "Preview snapshot" : "Details"}</button>}
        {onIndex && <button className="quiet-button" disabled={busy} onClick={onIndex}>Index page</button>}
        <button className="quiet-button danger-text" disabled={busy}
          aria-label={`Delete ${source.title}`} onClick={onDelete}>
          Delete
        </button>
      </div>
    </li>
  );
}

export default function Library() {
  const canRemember = connectedPilot && supportsRememberedSession();
  const [workspace] = useState(() => {
    const endpoint = libraryEndpoint();
    return new LibraryWorkspace(
      new LibraryClient(endpoint.url, {
        allowLoopback: endpoint.allowLoopback,
      }),
    );
  });
  const state = useSyncExternalStore(
    workspace.subscribe,
    workspace.getSnapshot,
  );
  const [email, setEmail] = useState<string>(
    publicTrial ? "" : PILOT_EMAILS[0],
  );
  const [registering, setRegistering] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [birthDate, setBirthDate] = useState("");
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [restoring, setRestoring] = useState(canRemember);
  const [keepSignedIn, setKeepSignedIn] = useState(false);
  const [trial, setTrial] = useState<TrialAccess | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const photoQueryStarted = useRef<{ query: string; at: number } | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("Everything");
  const [readerPage, setReaderPage] = useState<number | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    sourceId: string;
    versionId: string | null;
    search: boolean;
  } | null>(null);
  const [openingOriginal, setOpeningOriginal] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [deleting, setDeleting] = useState<{
    source_id: string;
    title: string;
    kind?: LibrarySource["kind"];
  } | null>(null);
  const password = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const auth = useRef<AbortController | null>(null);
  const remembered = useRef<RememberedSession | null>(null);
  const trialToken = useRef<string | null>(null);
  const signInStarted = useRef<number | null>(null);
  const epoch = useRef(0);
  const refreshedJob = useRef<string | null>(null);
  const key = import.meta.env.VITE_GATHER_PILOT_PUBLIC_KEY as
    string | undefined;
  const textFiles =
    connectedPilot || import.meta.env.VITE_GATHER_PILOT_TEXT_FILES === "1";
  const searchTiming = state.results ? state.searchTiming : null;
  const importTiming = state.importTiming;
  useLayoutEffect(() => {
    if (state.libraryStatus !== "ready" || signInStarted.current === null)
      return;
    performance.clearMeasures("gather-sign-in-to-library");
    performance.measure("gather-sign-in-to-library", {
      start: signInStarted.current,
    });
    signInStarted.current = null;
  }, [state.libraryStatus]);
  useLayoutEffect(() => {
    if (!importTiming) return;
    performance.clearMeasures("gather-upload-to-accepted");
    performance.measure("gather-upload-to-accepted", {
      start: importTiming.started,
      end: importTiming.accepted,
    });
    if (importTiming.ready !== undefined) {
      performance.clearMeasures("gather-upload-to-searchable");
      performance.measure("gather-upload-to-searchable", {
        start: importTiming.started,
      });
    }
  }, [importTiming]);
  useLayoutEffect(() => {
    if (!searchTiming || typeof performance.measure !== "function") return;
    const end = performance.now();
    for (const [name, start] of [
      ["gather-search-to-results", searchTiming.started],
      ["gather-search-render", searchTiming.received],
    ] as const) {
      performance.clearMeasures(name);
      performance.measure(name, { start, end });
    }
    return () => {
      performance.clearMeasures("gather-search-to-results");
      performance.clearMeasures("gather-search-render");
    };
  }, [searchTiming]);
  useLayoutEffect(() => {
    if (state.searching || !searchTiming) return;
    performance.clearMeasures("gather-search-complete");
    performance.measure("gather-search-complete", {
      start: searchTiming.started,
    });
  }, [state.searching, searchTiming]);
  useEffect(
    () => () => {
      epoch.current++;
      auth.current?.abort();
      remembered.current?.stop();
      workspace.dispose();
    },
    [workspace],
  );
  useEffect(() => workspace.watchImport(), [workspace, state.imported]);
  useEffect(() => {
    if (!state.signedIn || !supportsBookmarkCapture()) return;
    const started = epoch.current;
    return connectBrowserCapture(workspace, () => epoch.current === started);
  }, [workspace, state.signedIn]);
  useEffect(() => {
    if (
      (state.opened?.pages ||
        state.opened?.paragraphs ||
        state.opened?.regions) &&
      readerPage
    )
      document
        .getElementById(
          `${state.opened?.regions ? "ocr-region" : state.opened?.paragraphs ? "docx-paragraph" : "pdf-page"}-${readerPage}`,
        )
        ?.scrollIntoView?.({ block: "start" });
  }, [state.opened, readerPage]);
  useEffect(() => {
    const job = state.imported;
    if (
      !state.busy &&
      job &&
      state.processing?.state === "ready" &&
      state.processing.version_id === job.version_id &&
      refreshedJob.current !== job.job_id
    ) {
      refreshedJob.current = job.job_id;
      void workspace.loadSources();
    }
  }, [workspace, state.busy, state.imported, state.processing]);
  function act(work: () => Promise<void>) {
    const started = epoch.current;
    setLocalError(null);
    void work().catch((error) => {
      if (started === epoch.current)
        setLocalError(
          error instanceof LibraryClientError ? error.code : "operation_failed",
        );
    });
  }
  const establishSession = useCallback(
    async (
      token: string,
      access: TrialAccess | null,
      saved: RememberedSession | null,
    ) => {
      remembered.current?.stop();
      remembered.current = saved;
      trialToken.current = publicTrial ? token : null;
      setTrial(access);
      if (!access || access.state === "active" || access.state === "pilot") {
        workspace.setSession(token, saved?.accessToken);
        await workspace.loadSources();
      }
    },
    [workspace],
  );
  const restoreSession = useCallback(async () => {
    if (!canRemember || !key) {
      setRestoring(false);
      return;
    }
    const controller = new AbortController();
    auth.current?.abort();
    auth.current = controller;
    const started = ++epoch.current;
    const current = () =>
      !controller.signal.aborted && epoch.current === started;
    setRestoring(true);
    setLocalError(null);
    try {
      const saved = await RememberedSession.restore(
        key,
        publicTrial,
        controller.signal,
      );
      if (!saved || !current()) return;
      const token = await saved.accessToken();
      const access = publicTrial
        ? await checkTrialAccess(token, key, controller.signal)
        : null;
      if (!current()) return;
      setEmail(saved.email);
      setKeepSignedIn(true);
      await establishSession(token, access, saved);
    } catch (error) {
      if (current())
        setLocalError(
          error instanceof LibraryClientError &&
            error.code !== "trial_status_unavailable"
            ? error.code
            : "remembered_session_unavailable",
        );
    } finally {
      if (current()) setRestoring(false);
    }
  }, [canRemember, key, establishSession]);
  useEffect(() => {
    if (canRemember) void restoreSession();
  }, [canRemember, restoreSession]);

  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (!key || signingIn || restoring) return;
    const value = password.current?.value ?? "";
    if (password.current) password.current.value = "";
    const controller = new AbortController();
    auth.current?.abort();
    auth.current = controller;
    const started = ++epoch.current;
    setSigningIn(true);
    setLocalError(null);
    setAuthMessage(null);
    signInStarted.current =
      !recovering && !registering ? performance.now() : null;
    try {
      if (publicTrial && recovering) {
        await requestPasswordReset(email, key, controller.signal);
        if (!controller.signal.aborted && epoch.current === started)
          setAuthMessage(
            "If an account exists for that email, you’ll receive a password reset link.",
          );
        return;
      }
      if (publicTrial && registering) {
        await signUpPublic(email, value, birthDate, key, controller.signal);
        if (!controller.signal.aborted && epoch.current === started) {
          setRegistering(false);
          setBirthDate("");
          setAuthMessage(
            "Check your email for the verification link, then return to Gather and sign in with your password.",
          );
        }
        return;
      }
      const session =
        canRemember && keepSignedIn
          ? await signInRenewable(email, value, key, controller.signal, publicTrial)
          : null;
      const token = session?.accessToken ??
        await (publicTrial ? signInPublic : signInPilot)(
          email, value, key, controller.signal,
        );
      const access = publicTrial
        ? await checkTrialAccess(token, key, controller.signal)
        : null;
      if (controller.signal.aborted || epoch.current !== started) return;
      const saved = session
        ? await RememberedSession.save(session, key, publicTrial)
        : null;
      if (canRemember && !saved) await forgetSession();
      if (!controller.signal.aborted && epoch.current === started)
        await establishSession(token, access, saved);
    } catch (error) {
      if (!controller.signal.aborted && epoch.current === started)
        setLocalError(
          error instanceof LibraryClientError
            ? error.code
            : "pilot_signin_failed",
        );
    } finally {
      if (!controller.signal.aborted && epoch.current === started)
        setSigningIn(false);
    }
  }
  const clearLibrary = useCallback(() => {
    signInStarted.current = null;
    for (const name of [
      "gather-sign-in-to-library",
      "gather-upload-to-accepted",
      "gather-upload-to-searchable",
      "gather-search-complete",
    ])
      performance.clearMeasures(name);
    workspace.setSession(null);
    setPanel(null);
    setDeleting(null);
    setPreviewTarget(null);
    setOpeningOriginal(false);
    setQuery("");
    setSubmitted(null);
    setFilter("Everything");
    refreshedJob.current = null;
  }, [workspace]);
  useEffect(() => {
    if (trial?.state !== "active") return;
    const timer = window.setTimeout(() => {
      clearLibrary();
      setTrial({ state: "expired" });
    }, trial.remainingMs);
    return () => window.clearTimeout(timer);
  }, [trial, clearLibrary]);
  async function logout() {
    const started = ++epoch.current;
    auth.current?.abort();
    remembered.current?.stop();
    remembered.current = null;
    trialToken.current = null;
    setTrial(null);
    clearLibrary();
    setLocalError(null);
    setKeepSignedIn(false);
    setRestoring(false);
    if (canRemember) {
      setSigningIn(true);
      try {
        await forgetSession();
      } catch {
        if (epoch.current === started) setLocalError("forget_session_failed");
      }
    }
    if (epoch.current === started) setSigningIn(false);
  }
  async function refreshTrial(requestExtension: boolean) {
    const token = trialToken.current;
    if (!key || !token || signingIn) return;
    const controller = new AbortController();
    auth.current?.abort();
    auth.current = controller;
    const started = ++epoch.current;
    setSigningIn(true);
    setLocalError(null);
    try {
      const currentToken = await remembered.current?.accessToken() ?? token;
      if (controller.signal.aborted || epoch.current !== started) return;
      const access = await checkTrialAccess(
        currentToken,
        key,
        controller.signal,
        requestExtension,
      );
      if (controller.signal.aborted || epoch.current !== started) return;
      setTrial(access);
      if (access.state === "active" || access.state === "pilot") {
        workspace.setSession(currentToken, remembered.current?.accessToken);
        await workspace.loadSources();
      }
    } catch (error) {
      if (!controller.signal.aborted && epoch.current === started)
        setLocalError(
          error instanceof LibraryClientError
            ? error.code
            : "trial_status_unavailable",
        );
    } finally {
      if (!controller.signal.aborted && epoch.current === started)
        setSigningIn(false);
    }
  }
  function everything() {
    if (state.busy) return;
    workspace.clearSearch();
    setPreviewTarget(null);
    setQuery("");
    setSubmitted(null);
    setFilter("Everything");
    setLocalError(null);
  }
  const readyImport =
    state.processing?.state === "ready" &&
    state.processing.version_id === state.imported?.version_id;
  const knownEmpty =
    !readyImport &&
    state.libraryStatus === "ready" &&
    !state.nextCursor &&
    state.sources.every((source) => !source.published_version_id);
  const error = localError ?? state.error;
  const showImportStatus = state.imported && !readyImport && !state.busy &&
    (!state.imported.automatic_processing ||
      !state.sources.some((source) => source.job_id === state.imported?.job_id));
  const notice = (
    <>
      {state.busy && (
        <div className="inline-progress request-progress">
          {panel === "import" ? <span className="sr-only" role="status">Saving file</span> : (
            <span className="inline-progress" role="status">
              <span className="loading-ring" aria-hidden="true" />
              Working…
            </span>
          )}
          <button className="quiet-button" aria-label="Cancel request" onClick={() => workspace.cancel()}>
            Cancel
          </button>
        </div>
      )}
      {error && (
        <p className="library-notice library-error" role="alert">
          {messages[error] ??
            "This action could not finish. Check Connection & account before trying again."}
        </p>
      )}
    </>
  );
  const grouped = new Map<string, SearchWindow>();
  for (const hit of state.results?.windows ?? []) {
    const id = `${hit.source_id}/${hit.version_id}`;
    const previous = grouped.get(id);
    if (!previous || hit.seed_rank < previous.seed_rank) grouped.set(id, hit);
  }
  const sourceById = new Map(state.sources.map((source) => [source.source_id, source]));
  const results = [...grouped.values()].filter((hit) =>
    sourceById.get(hit.source_id)?.kind === "bookmark"
      ? filter === "Everything" || filter === "Links"
      : matches(hit.title, filter),
  );
  const sources = state.sources.filter((source) =>
    source.kind === "bookmark"
    ? filter === "Everything" || filter === "Links"
      : matches(source.title, filter),
  );
  const canIndexBookmark = state.bookmarkIndexingEnabled && supportsBookmarkCapture();
  const bookmarkOnlySearch =
    (filter === "Links" && !sources.some((source) => source.published_version_id) && !state.nextCursor)
    || (state.bookmarksEnabled && knownEmpty);
  const bookmarkMatches = sources.filter((source) =>
    source.bookmark && matchesBookmark(source.bookmark, source.title, query, [
      ...(source.document_terms ?? []), ...(source.tags ?? []).flatMap(documentWords),
    ]),
  );
  const showBookmarkMatches = bookmarkMatches.length > 0;
  function openBookmarkAddress(url: string) {
    act(async () => {
      try {
        await openBookmark(url);
      } catch {
        throw new LibraryClientError("bookmark_open_failed");
      }
    });
  }
  async function indexBookmark(sourceId: string, url: string) {
    const started = epoch.current;
    if (await workspace.indexBookmark(sourceId, url) && started === epoch.current)
      await workspace.loadSources();
  }
  function bookmarkCard(source: LibrarySource) {
    return (
      <BookmarkCard key={source.source_id} source={source} busy={state.busy}
        onDelete={() => setDeleting(source)} onOpen={openBookmarkAddress}
        onRead={source.published_version_id || state.sourceTagsEnabled
          ? () => showPreview(source.source_id, source.published_version_id, false) : undefined}
        onIndex={canIndexBookmark && !source.job_id && source.bookmark?.url.startsWith("https:")
          ? () => act(() => indexBookmark(source.source_id, source.bookmark!.url)) : undefined}
      />
    );
  }
  const documentIndex = useMemo(
    () =>
      state.sources
        .filter(
          (source) =>
            source.kind === "file" &&
            ((source.tags?.length ?? 0) > 0 ||
              (source.published_version_id && (source.document_terms !== undefined ||
                /\.(pdf|docx|txt|md|markdown)$/i.test(source.title)))),
        )
        .map((source) => ({
          source,
          terms: [
            ...new Set([
              ...documentWords(source.title),
              ...(source.tags ?? []).flatMap(documentWords),
              ...(source.document_terms ?? documentWords(source.preview ?? "")),
            ]),
          ],
        })),
    [state.sources],
  );
  const queryWords = documentWords(query);
  const documentMatches =
    state.signedIn && queryWords.join("").length >= 2
      ? documentIndex
          .filter(
            ({ source, terms }) =>
              matches(source.title, filter) &&
              queryWords.every((word) =>
                terms.some((term) => term.startsWith(word)),
              ),
          )
          .slice(0, 8)
      : [];
  const documentMatchCount = documentMatches.length;
  useLayoutEffect(() => {
    const started = photoQueryStarted.current;
    if (
      !documentMatchCount ||
      started?.query !== query ||
      typeof performance.measure !== "function"
    )
      return;
    performance.clearMeasures("gather-document-query-to-result");
    performance.measure("gather-document-query-to-result", {
      start: started.at,
    });
  }, [documentMatchCount, query]);
  const photoPhrase = query.trim().toLowerCase().replace(/\s+/g, " ");
  const photoLabelQuery = /^(?:2|two) (?:people|persons|men|women)$/.test(photoPhrase)
    ? "two people"
    : photoPhrase;
  const photoTerms = documentWords(query).filter((word) => word.length > 2);
  const photoMatches =
    state.signedIn &&
    photoPhrase &&
    (filter === "Everything" || filter === "Images")
      ? state.sources.filter(({ photo }) => {
          if (!photo) return false;
          if (photo.labels.some((label) => label.toLowerCase().startsWith(photoLabelQuery))) return true;
          const words = documentWords(photo.description ?? "");
          return photoTerms.length > 0 && photoTerms.every((term) =>
            words.some((word) => word.startsWith(term)),
          );
        })
      : [];
  const photoOnlySearch = photoMatches.length > 0 &&
    (filter === "Images" || photoLabelQuery === "two people");
  const localOnlySearch = bookmarkOnlySearch || photoOnlySearch;
  const showResults = state.results !== null || (localOnlySearch && submitted !== null);
  const previewHit = previewTarget?.search
    ? grouped.get(`${previewTarget.sourceId}/${previewTarget.versionId}`)
    : undefined;
  const previewSource =
    previewTarget && !previewTarget.search
      ? state.sources.find(
          (file) =>
            file.source_id === previewTarget.sourceId &&
            file.published_version_id === previewTarget.versionId,
        )
      : undefined;
  const previewFile = previewHit ?? previewSource;
  const detailSource = previewTarget ? sourceById.get(previewTarget.sourceId) : undefined;
  const previewVersion = previewTarget?.versionId;
  const previewBookmark = detailSource?.bookmark;
  const previewPlatform = previewBookmark ? videoPlatform(previewBookmark.url) : null;
  const bookmarkVersion = detailSource?.published_version_id === previewVersion ? previewBookmark : undefined;
  const bookmarkSummary = resultExcerpt(bookmarkVersion?.insights?.summary ?? "");
  const previewPhoto = photoForVersion(detailSource, previewVersion);
  const previewExcerpt = previewHit && !previewHit.photo_description
    ? resultExcerpt(previewHit.text, submitted ?? "")
    : bookmarkSummary ? ""
      : resultExcerpt(bookmarkVersion?.social?.caption.trim() || previewSource?.preview ||
          previewBookmark?.notes || "");
  const photoDescription = previewHit?.photo_description ? previewHit.text : previewPhoto?.description;
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (
        state.signedIn &&
        event.ctrlKey &&
        event.key.toLowerCase() === "k" &&
        !panel &&
        !state.opened &&
        !previewFile &&
        !deleting
      ) {
        event.preventDefault();
        search.current?.focus();
      }
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, [panel, state.signedIn, state.opened, previewFile, deleting]);

  function showPreview(
    sourceId: string,
    versionId: string | null,
    searchResult: boolean,
  ) {
    setOpeningOriginal(false);
    setPreviewTarget({ sourceId, versionId, search: searchResult });
  }

  return (
    <div
      className={
        state.signedIn ? "gather-library" : "gather-library signed-out"
      }
    >
      {state.signedIn && (
        <aside className="library-rail" aria-label="Workspace navigation">
          <button
            className="library-mark"
            aria-label="Gather library"
            disabled={state.busy}
            onClick={everything}
          >
            g<span>.</span>
          </button>
          <button
            className="rail-button selected"
            aria-label="Everything in your library"
            disabled={state.busy}
            onClick={everything}
          >
            <Icon kind="grid" />
          </button>
          <span className="rail-spacer" />
          <button
            className="rail-button"
            aria-label="Connection & account"
            onClick={() => setPanel("settings")}
          >
            <Icon kind="settings" />
          </button>
        </aside>
      )}
      <main className="library-main">
        <header className="library-topbar">
          <span className="library-wordmark">
            Gather<span>.</span>
          </span>
          {state.signedIn && (
            <nav aria-label="Library navigation">
              <button
                className="top-link current"
                disabled={state.busy}
                onClick={everything}
              >
                Everything
              </button>
              <button
                className="add-file"
                disabled={
                  !state.signedIn ||
                  state.busy ||
                  !!state.pendingImport ||
                  !textFiles
                }
                onClick={() => setPanel("import")}
              >
                <Icon kind="add" />
                Add file
              </button>
              {state.bookmarksEnabled && (
                <button className="top-link" disabled={state.busy || !!state.pendingImport}
                  onClick={() => setPanel("bookmark")}>
                  Save link
                </button>
              )}
            </nav>
          )}
        </header>
        <h1 className="sr-only">
          {state.signedIn ? "Your library" : "Sign in to Gather"}
        </h1>
        <AppUpdate
          disabled={
            signingIn ||
            state.busy ||
            !!state.pendingImport ||
            openingOriginal ||
            panel === "import" ||
            panel === "bookmark"
          }
        />
        {state.signedIn && (
          <>
            <form
              className="library-search"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  !state.signedIn ||
                  state.busy ||
                  !query.trim() ||
                  (!localOnlySearch && (knownEmpty ||
                    (!state.keywordSearchEnabled &&
                      state.modelStatus?.state === "model_budget_exhausted")))
                )
                  return;
                setSubmitted(query.trim());
                if (photoOnlySearch) workspace.clearSearch();
                if (!localOnlySearch) act(() => workspace.search(query.trim()));
              }}
            >
              <label className="sr-only" htmlFor="library-search">
                Search your library
              </label>
              <input
                id="library-search"
                ref={search}
                value={query}
                onChange={(event) => {
                  const value = event.target.value;
                  photoQueryStarted.current = {
                    query: value,
                    at: performance.now(),
                  };
                  setQuery(value);
                }}
                placeholder="Find what’s on your mind…"
                autoComplete="off"
                disabled={!state.signedIn || state.busy}
                maxLength={2000}
              />
              <button
                className="search-submit"
                aria-label="Search saved files"
                disabled={
                  !state.signedIn ||
                  state.busy ||
                  !query.trim() ||
                  (!localOnlySearch && (knownEmpty ||
                    (!state.keywordSearchEnabled &&
                      state.modelStatus?.state === "model_budget_exhausted")))
                }
              >
                <Icon kind="search" />
                <span>Search</span>
              </button>
            </form>
            {state.searching && (
              <p className="library-search-status" role="status">
                {state.results
                  ? "Showing keyword matches. Looking for related results…"
                  : "Searching your library. After idle, the search service can take up to a minute to start."}
              </p>
            )}
            <div className="library-controls">
              <div
                className="library-filters"
                role="group"
                aria-label="File types"
              >
                {filters
                  .filter(
                    (value) =>
                      (value !== "Links" || state.bookmarksEnabled) &&
                      (value !== "Images" ||
                        state.imageEnabled ||
                        state.sources.some((source) =>
                          /\.(png|jpe?g)$/i.test(source.title),
                        )) &&
                      (value !== "PDFs" ||
                        state.pdfEnabled ||
                        state.sources.some((source) =>
                          /\.pdf$/i.test(source.title),
                        )) &&
                      (value !== "Word documents" ||
                        state.docxEnabled ||
                        state.sources.some((source) =>
                          /\.docx$/i.test(source.title),
                        )),
                  )
                  .map((value) => (
                    <button
                      key={value}
                      className={
                        filter === value ? "filter-chip active" : "filter-chip"
                      }
                      aria-pressed={filter === value}
                      onClick={() => setFilter(value)}
                    >
                      {value}
                    </button>
                  ))}
              </div>
              {state.signedIn && (
                <button
                  className="quiet-button"
                  disabled={state.busy}
                  onClick={() => {
                    setSubmitted(null);
                    act(() => workspace.loadSources());
                  }}
                >
                  Refresh library
                </button>
              )}
            </div>
          </>
        )}
        {!panel && !deleting && !state.opened && !previewFile && notice}
        {authMessage && !state.signedIn && (
          <div className="library-notice library-update">
            <span role="status">{authMessage}</span>
            <button
              className="quiet-button"
              onClick={() => setAuthMessage(null)}
            >
              Dismiss
            </button>
          </div>
        )}
        {!state.signedIn && trial ? (
          <section
            className="library-welcome"
            aria-labelledby="trial-access-heading"
          >
            <div>
              <h2 id="trial-access-heading">
                {trial.state === "unavailable"
                  ? "Trial access unavailable"
                  : "Your trial has ended"}
              </h2>
              <p role="status">
                {trial.state === "pending"
                  ? "Your request is waiting for approval. Check back for access."
                  : trial.state === "unavailable"
                    ? "Gather could not grant access to this account."
                    : "Request another 24 hours of access to your library."}
              </p>
            </div>
            <div className="library-auth">
              {trial.state === "expired" && (
                <button
                  className="add-file"
                  disabled={signingIn}
                  onClick={() => void refreshTrial(true)}
                >
                  Request more access
                </button>
              )}
              <button
                className="quiet-button"
                disabled={signingIn}
                onClick={() => void refreshTrial(false)}
              >
                {signingIn ? "Checking…" : "Check access"}
              </button>
              <button className="quiet-button" onClick={() => void logout()}>
                Sign out
              </button>
            </div>
          </section>
        ) : !state.signedIn ? (
          <section
            className="library-welcome"
            aria-labelledby="welcome-heading"
          >
            <div>
              <h2 id="welcome-heading">
                A little less searching.
                <br />A lot more finding.
              </h2>
              <p>
                Your saved files, together in one quiet place.
                <br />
                Sign in to open your private library.
              </p>
            </div>
            <form
              className="library-auth"
              onSubmit={(event) => void login(event)}
            >
              <label htmlFor="library-account">Account</label>
              {publicTrial ? (
                <input
                  id="library-account"
                  type="email"
                  value={email}
                  required
                  autoComplete="email"
                  disabled={signingIn || restoring}
                  onChange={(event) => setEmail(event.target.value)}
                />
              ) : (
                <select
                  id="library-account"
                  value={email}
                  disabled={signingIn || restoring}
                  onChange={(event) => setEmail(event.target.value)}
                >
                  {PILOT_EMAILS.map((account) => (
                    <option key={account}>{account}</option>
                  ))}
                </select>
              )}
              {!recovering && (
                <>
                  <label htmlFor="library-password">Password</label>
                  <input
                    id="library-password"
                    ref={password}
                    type="password"
                    autoComplete={
                      registering ? "new-password" : "current-password"
                    }
                    minLength={registering ? 12 : undefined}
                    required
                    disabled={signingIn || restoring}
                  />
                </>
              )}
              {canRemember && !registering && !recovering && (
                <label className="library-remember-sign-in">
                  <input
                    type="checkbox"
                    checked={keepSignedIn}
                    disabled={signingIn || restoring}
                    onChange={(event) => setKeepSignedIn(event.target.checked)}
                  />
                  Keep me signed in on this device
                </label>
              )}
              {publicTrial && registering && (
                <>
                  <label htmlFor="library-birth-date">Date of birth</label>
                  <input
                    id="library-birth-date"
                    type="date"
                    value={birthDate}
                    required
                    disabled={signingIn}
                    onChange={(event) => setBirthDate(event.target.value)}
                  />
                  <small>
                    For ages 18+. The server checks eligibility and removes your
                    birthday from the new profile.
                  </small>
                </>
              )}
              <button className="add-file" disabled={signingIn || restoring || !key}>
                {restoring
                  ? "Restoring sign-in…"
                  : signingIn
                    ? "Please wait…"
                  : recovering
                    ? "Send reset link"
                    : registering
                      ? "Create account"
                      : "Sign in"}
              </button>
              {publicTrial && (
                <button
                  type="button"
                  className="quiet-button"
                  disabled={signingIn || restoring}
                  onClick={() => {
                    if (recovering) setRecovering(false);
                    else setRegistering(!registering);
                    setLocalError(null);
                    setAuthMessage(null);
                  }}
                >
                  {registering || recovering
                    ? "Back to sign in"
                    : "Create an account"}
                </button>
              )}
              {publicTrial && !registering && !recovering && (
                <button
                  type="button"
                  className="quiet-button"
                  disabled={signingIn || restoring}
                  onClick={() => {
                    setRecovering(true);
                    setLocalError(null);
                    setAuthMessage(null);
                  }}
                >
                  Forgot password?
                </button>
              )}
              {publicTrial && (
                <small>
                  Your 24-hour trial starts at your first confirmed sign-in.
                </small>
              )}
              {publicTrial && supportEmail && (
                <small>Account help · {supportEmail}</small>
              )}
              {!key && (
                <p role="status">
                  Public connection configuration is missing. Open the
                  configured private build.
                </p>
              )}
              {localError === "remembered_session_unavailable" && (
                <button
                  type="button"
                  className="quiet-button"
                  disabled={signingIn || restoring}
                  onClick={() => void restoreSession()}
                >
                  Try saved sign-in again
                </button>
              )}
              {localError === "forget_session_failed" && (
                <button type="button" className="quiet-button" onClick={() => void logout()}>
                  Forget saved sign-in
                </button>
              )}
            </form>
          </section>
        ) : (
          <>
            {photoMatches.length > 0 && (
              <section
                className="typeahead-matches"
                aria-label="Matching photos"
              >
                <h2>Matching photos</h2>
                <ul className="saved-grid">
                  {photoMatches.map((source) => (
                    <li
                      className="saved-card"
                      key={`${query}/${source.source_id}`}
                    >
                      <button
                        className="card-open"
                        disabled={state.busy}
                        aria-label={`Preview ${source.title}`}
                        onClick={() =>
                          showPreview(
                            source.source_id,
                            source.published_version_id!,
                            false,
                          )
                        }
                      >
                        <CardPreview
                          photo={photoForVersion(source, source.published_version_id)}
                          onThumbnailLoad={() => {
                            const started = photoQueryStarted.current;
                            if (
                              started?.query !== query ||
                              typeof performance.measure !== "function"
                            )
                              return;
                            photoQueryStarted.current = null;
                            performance.clearMeasures(
                              "gather-photo-query-to-thumbnail",
                            );
                            performance.measure(
                              "gather-photo-query-to-thumbnail",
                              { start: started.at },
                            );
                          }}
                        >
                          <span className="result-title">{source.title}</span>
                        </CardPreview>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {documentMatches.length > 0 && (
              <section
                className="typeahead-matches"
                aria-label="Matching documents"
              >
                <h2>Matching documents</h2>
                <ul className="saved-grid">
                  {documentMatches.map(({ source }) => (
                    <li className="saved-card" key={source.source_id}>
                      <button
                        className="card-open"
                        disabled={state.busy}
                        aria-label={`Preview ${source.title}`}
                        onClick={() =>
                          showPreview(
                            source.source_id,
                            source.published_version_id!,
                            false,
                          )
                        }
                      >
                        <span className="result-title">{source.title}</span>
                        <small className="result-citation">
                          {fileLabel(source.title)}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {showBookmarkMatches && (
              <section aria-labelledby="bookmark-matches-heading">
                <div className="library-summary">
                  <p id="bookmark-matches-heading">Matching links</p>
                </div>
                <ul className="saved-grid" aria-label="Matching links">
                  {bookmarkMatches.map(bookmarkCard)}
                </ul>
              </section>
            )}
            <div className="library-summary">
              <p>
                {showResults ? (
                  <>
                    Results for <strong>“{submitted}”</strong>
                  </>
                ) : (
                  "Your saved collection"
                )}
              </p>
              {showResults ? (
                <button
                  className="quiet-button"
                  disabled={state.busy}
                  onClick={everything}
                >
                  Back to everything
                </button>
              ) : (
                <span>
                  {state.libraryStatus === "ready"
                    ? `${state.sources.length}${state.nextCursor ? "+" : ""} saved ${state.bookmarksEnabled ? "items" : state.sources.length === 1 ? "file" : "files"}`
                    : state.libraryStatus === "loading"
                      ? "Loading…"
                      : "Library unavailable"}
                </span>
              )}
            </div>
            {state.libraryStatus === "loading" && (
              <p className="library-empty" role="status">
                Loading your saved files…
              </p>
            )}
            {state.libraryStatus === "error" && (
              <p className="library-empty" role="status">
                Your library could not load. Use Refresh library to try again.
              </p>
            )}
            <ul
              className="saved-grid"
              aria-label={showResults ? "Search results" : "Saved files"}
            >
              {showResults
                ? results.map((hit) => {
                    const excerpt = resultExcerpt(hit.text, submitted ?? "", CARD_EXCERPT_LIMIT);
                    const source = sourceById.get(hit.source_id);
                    return (
                      <li
                        className="saved-card result-card"
                        key={`${hit.source_id}/${hit.version_id}`}
                      >
                        <div className="card-meta">
                          <span>{source?.kind === "bookmark" ? "WEBPAGE" : fileLabel(hit.title)}</span>
                        </div>
                        <button
                          className="card-open result-preview-trigger"
                          disabled={state.busy}
                          aria-label={`Preview ${hit.title}`}
                          onClick={() =>
                            showPreview(hit.source_id, hit.version_id, true)
                          }
                        >
                          <CardPreview photo={photoForVersion(source, hit.version_id)}>
                            <span className="result-title" title={hit.title}>
                              {hit.title}
                            </span>
                            {excerpt && (
                              <span className="result-excerpt">{excerpt}</span>
                            )}
                            <small className="result-citation">
                              {resultCitation(hit)}
                            </small>
                          </CardPreview>
                        </button>
                        <div className="card-actions">
                          <button
                            className="quiet-button danger-text"
                            disabled={state.busy}
                            aria-label={`Delete ${hit.title}`}
                            onClick={() => setDeleting(hit)}
                          >
                            Delete
                          </button>
                        </div>
                      </li>
                    );
                  })
                : sources.filter((source) => !source.bookmark || !showBookmarkMatches).map((source) => source.bookmark ? bookmarkCard(source) : (
                    <li
                      className={`saved-card ${source.published_version_id ? "published" : "unpublished"}`}
                      key={source.source_id}
                    >
                      <div className="card-meta">
                        <span>{fileLabel(source.title)}</span>
                        <time dateTime={source.created_at}>
                          {new Date(source.created_at).toLocaleDateString(
                            undefined,
                            { month: "short", day: "numeric" },
                          )}
                        </time>
                      </div>
                      <button
                        className="card-open"
                        aria-label={`Preview ${source.title}`}
                        disabled={state.busy || (!source.published_version_id && !state.sourceTagsEnabled)}
                        onClick={() => {
                          if (source.published_version_id || state.sourceTagsEnabled)
                            showPreview(
                              source.source_id,
                              source.published_version_id,
                              false,
                            );
                        }}
                      >
                        <CardPreview photo={photoForVersion(source, source.published_version_id)}>
                          <span className="card-title" role="heading" aria-level={2} title={source.title}>{source.title}</span>
                          <span className={`inline-progress ${source.published_version_id ? "ready-label" : "pending-label"}`}>
                            {processingActively(source) && <span className="loading-ring" aria-hidden="true" />}
                            {statusLabel(source)}
                          </span>
                          {(source.preview || source.photo?.description) && (
                            <span className="result-excerpt library-card-excerpt">
                              {resultExcerpt(source.preview || source.photo?.description || "", "", CARD_EXCERPT_LIMIT)}
                            </span>
                          )}
                        </CardPreview>
                      </button>
                      {source.error_code && (
                        <p className="card-error">
                          Last attempt: {source.error_code}. {source.attempts}/3
                          attempts used.
                        </p>
                      )}
                      <div className="card-actions">
                        {source.job_id &&
                          source.attempts !== null &&
                          source.attempts < 3 &&
                          (source.can_resume === true ||
                            (source.can_resume === undefined &&
                              source.state === "queued" &&
                              source.attempts > 0)) && (
                            <button
                              className="quiet-button"
                              disabled={state.busy}
                              aria-label={`Resume processing ${source.title}`}
                              onClick={() =>
                                act(async () => {
                                  const accepted = await workspace.process(
                                    source.source_id,
                                    source.job_id!,
                                    source.attempts!,
                                  );
                                  if (
                                    accepted &&
                                    !workspace.getSnapshot().error
                                  )
                                    await workspace.loadSources();
                                })
                              }
                            >
                              Resume processing
                            </button>
                          )}
                        <button
                          className="quiet-button danger-text"
                          disabled={state.busy}
                          aria-label={`Delete ${source.title}`}
                          onClick={() => setDeleting(source)}
                        >
                          Delete
                        </button>
                      </div>
                    </li>
                  ))}
            </ul>
            {state.libraryStatus === "ready" &&
              !showBookmarkMatches &&
              !photoMatches.length &&
              !documentMatches.length &&
              !(showResults ? results.length : sources.length) && (
                <div className="library-empty" role="status">
                  <h2>
                    {showResults
                      ? "Nothing found this time."
                      : state.sources.length
                        ? "No files of this type yet."
                        : "Make room for your first find."}
                  </h2>
                  <p>
                    {showResults
                      ? "Try a different description, or check another file type."
                      : state.sources.length
                        ? "Choose Everything to see your other saved files."
                        : "Add a TXT or Markdown file. It will appear here while it processes."}
                  </p>
                </div>
              )}
            {knownEmpty && !state.sources.some((source) => source.bookmark) && (
              <p className="library-footnote">
                No published files to search yet. Search becomes available after
                processing; an empty library makes no model request.
              </p>
            )}
            {!showResults && state.nextCursor && (
              <button
                className="load-more"
                disabled={state.busy}
                onClick={() => act(() => workspace.loadSources(true))}
              >
                Load more files
              </button>
            )}
            {showImportStatus && (
              <div className="inline-progress request-progress">
                <span className="inline-progress" role="status">
                  {(!state.processing || processingActively(state.processing)) &&
                    <span className="loading-ring" aria-hidden="true" />}
                  {state.processing ? processingLabel(state.processing) : "Checking processing status…"}
                </span>
                <button
                  className="quiet-button"
                  disabled={state.busy}
                  onClick={() => act(() => workspace.refreshStatus())}
                >
                  Check status
                </button>
              </div>
            )}
            {state.pendingImport && !state.busy && (
              <div className="inline-progress request-progress">
                <span role="status">Save unconfirmed.</span>
                <button
                  className="quiet-button"
                  disabled={state.busy}
                  onClick={() =>
                    act(async () => {
                      await workspace.retryImport();
                      if (!workspace.getSnapshot().error)
                        await workspace.loadSources();
                    })
                  }
                >
                  Retry same import
                </button>
              </div>
            )}
            {state.cleanupSources.length > 0 && (
              <section className="cleanup-list" aria-label="Pending cleanup">
                <h2>Cleanup pending</h2>
                <p>
                  These files are hidden from search. Stored data removal is not
                  confirmed yet.
                </p>
                {state.cleanupSources.map((id) => (
                  <div key={id}>
                    <code>{id}</code>
                    <button
                      className="quiet-button"
                      disabled={state.busy || !state.cleanupEnabled}
                      onClick={() => act(() => workspace.finishCleanup(id))}
                    >
                      Finish cleanup
                    </button>
                  </div>
                ))}
              </section>
            )}
            {state.cleanedSourceId && (
              <p className="library-footnote" role="status">
                Deletion complete. Active stored text and derived data were
                removed; a minimal retry receipt prevents an old import from
                restoring them.
              </p>
            )}
          </>
        )}
        <footer className="library-bottom">
          <span>
            {state.signedIn
              ? `Private library · ${email}`
              : "Only what you choose to save."}
          </span>
          <button className="quiet-button" onClick={() => setPanel("privacy")}>
            Privacy & processing
          </button>
        </footer>
      </main>
      {panel && (
        <PanelDialog
          compact={panel === "import"}
          title={
            panel === "import"
              ? "Add to your library"
              : panel === "bookmark"
                ? "Save a link"
                : panel === "settings"
                ? "Connection & account"
                : "Gather information"
          }
          dismiss={() => setPanel(null)}
        >
          {panel === "import" ? (
            <TextFileImport
              allowPdf={state.pdfEnabled}
              allowDocx={state.docxEnabled}
              allowImages={state.imageEnabled}
              disabled={state.busy || !!state.pendingImport}
              onSave={async (file) => {
                const started = epoch.current;
                setLocalError(null);
                await workspace.importText(
                  file.title,
                  file.bytes,
                  file.media,
                  true,
                );
                if (started !== epoch.current) return false;
                if (workspace.getSnapshot().pendingImport) {
                  setPanel(null);
                  return false;
                }
                const saved =
                  !workspace.getSnapshot().error;
                if (saved) {
                  setPanel(null);
                  setSubmitted(null);
                  setFilter("Everything");
                  await workspace.loadSources();
                }
                return saved;
              }}
            />
          ) : panel === "bookmark" ? (
            <BookmarkForm disabled={state.busy} canIndex={canIndexBookmark}
              error={state.error ? messages[state.error] ?? "The link could not be saved. Try again." : undefined}
              onSave={async (requestId, title, url, notes, index) => {
                const started = epoch.current;
                setLocalError(null);
                const sourceId = await workspace.saveBookmark(requestId, title, url, notes);
                if (sourceId && started === epoch.current) {
                  setPanel(null);
                  setQuery("");
                  setSubmitted(null);
                  setFilter("Everything");
                  await workspace.loadSources();
                  if (index && url.startsWith("https:") && started === epoch.current)
                    await indexBookmark(sourceId, url);
                }
              }}
            />
          ) : panel === "settings" ? (
            <>
              <p className="library-footnote">
                {publicTrial
                  ? "Public trial · ages 18+"
                  : "Private testing · two existing accounts"}
              </p>
              {trial?.state === "active" && (
                <p>
                  Trial access ends {new Date(trial.expiresAt).toLocaleString()}
                  .
                </p>
              )}
              {state.imageEnabled && (
                <p>
                  {state.photoDescriptionsEnabled
                    ? "Gather generates descriptions for supported photos. Descriptions are saved with your photo and sent as text to the embedding service for search."
                    : state.photoSearchEnabled
                    ? "PNG/JPEG images up to one megapixel can be saved and searched by detected visual labels or readable English text."
                    : "PNG/JPEG images with printed English text are supported through OCR, up to one megapixel."}
                </p>
              )}
              <p>
                {state.docxEnabled
                  ? state.pdfEnabled
                    ? "DOCX, PDF, TXT and Markdown. Text files use UTF-8;"
                    : "DOCX, TXT and Markdown. Text files use UTF-8;"
                  : state.pdfEnabled
                    ? "PDF, TXT and Markdown. Text files use UTF-8;"
                    : "TXT and Markdown only, UTF-8,"}{" "}
                {publicTrial
                  ? "PDF/DOCX up to 2 MiB, images up to 1 MiB and text up to 64 KiB. Processing supports up to 16 passages. New trial accounts can save five files within their storage allowance."
                  : "up to 64 KiB and three processing passages per file. This pilot has two source slots per account."}
              </p>
              <p>
                Stored text and authentication use Supabase in Sydney.
                Embeddings use Gather’s CPU service in Mumbai. No model download
                is required.
              </p>
              <p>
                When query caching is enabled, Gather stores encrypted query
                embeddings in Upstash in Mumbai for up to 10 minutes. Cache hits
                reuse the embedding; document access is checked fresh. Cached
                query embeddings expire separately from deleted files.
              </p>
              {state.signedIn && (
                <>
                  <p>
                    Signed in as <strong>{email}</strong>
                  </p>
                  <button className="quiet-button" onClick={() => void logout()}>
                    Sign out
                  </button>
                  <ModelConnection
                    status={state.modelStatus}
                    busy={state.busy}
                    onCheck={() => act(() => workspace.checkModel())}
                  />
                </>
              )}
              <div className="settings-links">
                {(["privacy", "terms", "copyright"] as const).map((kind) => (
                  <button
                    className="quiet-button"
                    key={kind}
                    onClick={() => setPanel(kind)}
                  >
                    {kind === "terms"
                      ? "Pilot terms"
                      : kind === "copyright"
                        ? "Copyright"
                        : "Privacy"}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <PolicyPage kind={panel} />
          )}
          {notice}
        </PanelDialog>
      )}
      {previewFile && previewTarget && (
        <PanelDialog
          detail
          title={previewFile.title}
          dismiss={() => {
            if (openingOriginal && state.busy) workspace.cancel();
            setPreviewTarget(null);
          }}
        >
          <div className="item-detail-layout">
          <div className="item-detail-main">
          {previewPhoto && (
            <img
              className="photo-preview"
              alt={previewFile.title}
              width="128"
              height="128"
              decoding="async"
              src={`data:image/jpeg;base64,${previewPhoto.thumbnail_base64}`}
            />
          )}
          {photoDescription && (
            <>
              <p className="result-citation">Generated photo description</p>
              <p className="file-preview-excerpt">{photoDescription}</p>
            </>
          )}
          {previewPlatform && (
            <p className="item-detail-origin">{bookmarkVersion?.social?.creator || previewPlatform}</p>
          )}
          {bookmarkSummary && (
            <section className="bookmark-summary" aria-label="Link summary">
              <h3>{previewPlatform ? "Summary of public caption" : "Summary of saved page"}</h3>
              <p className="file-preview-excerpt">{bookmarkSummary}</p>
            </section>
          )}
          {previewExcerpt && previewExcerpt !== bookmarkSummary &&
            !previewHit?.photo_description && previewPhoto?.has_text !== false && (
            <p className="file-preview-excerpt">
              {previewExcerpt}
            </p>
          )}
          {!previewBookmark && !previewPhoto && !photoDescription && !previewExcerpt && (
            <p className="file-preview-excerpt">A short preview isn’t available for this file.</p>
          )}
          {previewHit && !previewHit.photo_description && (
            <p className="result-citation">{resultCitation(previewHit)}</p>
          )}
          {bookmarkVersion?.snapshot && (
            <p className="result-citation">
              Page snapshot saved {new Date(bookmarkVersion.snapshot.captured_at).toLocaleDateString()}
            </p>
          )}
          <div className="file-preview-actions">
            {previewBookmark && (
              <button className="add-file" disabled={state.busy}
                onClick={() => openBookmarkAddress(previewBookmark.url)}>Open link</button>
            )}
            {state.originalOpenEnabled && !previewBookmark && previewVersion && (
              <button
                className="add-file"
                disabled={state.busy}
                onClick={() => {
                  setOpeningOriginal(true);
                  act(async () => {
                    const started = epoch.current;
                    const opened = await workspace.openOriginal(
                      previewTarget.sourceId,
                      previewVersion,
                      openSavedOriginal,
                    );
                    if (opened && started === epoch.current)
                      setPreviewTarget(null);
                  });
                }}
              >
                {openingOriginal && state.busy ? "Opening…" : "Open original"}
              </button>
            )}
            {previewVersion && (previewPhoto
              ? previewPhoto.has_text : !previewHit?.photo_description) && (
              <button
                className={
                  state.originalOpenEnabled || previewBookmark ? "quiet-button" : "add-file"
                }
                disabled={state.busy}
                onClick={() => {
                  setReaderPage(
                    previewHit?.pages?.[0] ??
                      previewHit?.paragraphs?.[0] ??
                      previewHit?.ocr_regions?.[0] ??
                      null,
                  );
                  setPreviewTarget(null);
                  act(() =>
                    workspace.open(
                      previewTarget.sourceId,
                      previewVersion,
                    ),
                  );
                }}
              >
                {previewBookmark ? "Read snapshot" : "Read saved text"}
              </button>
            )}
          </div>
          </div>
          {detailSource && state.sourceTagsEnabled && (
            <aside className="item-detail-sidebar">
              <SourceTags key={detailSource.source_id} source={detailSource} busy={state.busy}
                libraryTags={state.sources.flatMap((source) => source.tags ?? [])}
                onChange={async (label, add) => {
                  const started = epoch.current;
                  setLocalError(null);
                  try {
                    return await workspace.changeTag(detailSource.source_id, label, add);
                  } catch (error) {
                    if (started === epoch.current)
                      setLocalError(error instanceof LibraryClientError ? error.code : "operation_failed");
                    return false;
                  }
                }} />
              {previewBookmark?.notes && previewExcerpt !== resultExcerpt(previewBookmark.notes) && (
                <div className="item-detail-note">
                  <h3>Notes</h3>
                  <p>{previewBookmark.notes}</p>
                </div>
              )}
            </aside>
          )}
          </div>
          {(openingOriginal || (detailSource && state.sourceTagsEnabled)) && notice}
        </PanelDialog>
      )}
      {state.opened && (
        <PanelDialog
          title={state.opened.title}
          reader
          dismiss={() => workspace.closeSource()}
        >
          <p className="reader-version">
            Exact published version ·{" "}
            {state.opened.regions
              ? "original image and OCR text"
              : "plain text"}
          </p>
          {isImageMedia(state.opened.media_type) &&
            state.opened.image_base64 && (
              <>
                <img
                  className="saved-image"
                  src={`data:${state.opened.media_type};base64,${state.opened.image_base64}`}
                  alt={`Saved original: ${state.opened.title}`}
                />
                <p className="library-footnote">
                  OCR can contain mistakes. Check the original image when a
                  detail matters.
                </p>
              </>
            )}
          <article className="saved-document" aria-label="Saved document text">
            {state.opened.regions
              ? state.opened.regions.map((region) => (
                  <section
                    className="pdf-page"
                    id={`ocr-region-${region.number}`}
                    key={region.number}
                  >
                    <h3>Text region {region.number}</h3>
                    <p>
                      {Array.from(state.opened!.body)
                        .slice(region.start, region.end)
                        .join("")}
                    </p>
                    <small>
                      OCR confidence score {region.confidence.toFixed(1)} / 100
                    </small>
                  </section>
                ))
              : (state.opened.pages ?? state.opened.paragraphs)
                ? (state.opened.pages ?? state.opened.paragraphs)!.map(
                    (page) => (
                      <section
                        className="pdf-page"
                        id={`${state.opened!.paragraphs ? "docx-paragraph" : "pdf-page"}-${page.number}`}
                        key={page.number}
                      >
                        <h3>
                          {state.opened!.paragraphs ? "Paragraph" : "Page"}{" "}
                          {page.number}
                        </h3>
                        <div>
                          {Array.from(state.opened!.body)
                            .slice(page.start, page.end)
                            .join("")}
                        </div>
                      </section>
                    ),
                  )
                : state.opened.body}
          </article>
          <div className="reader-actions">
            <button
              className="quiet-button danger-text"
              disabled={state.busy}
              onClick={() => {
                setDeleting(state.opened);
                workspace.closeSource();
              }}
            >
              Delete file
            </button>
          </div>
          {notice}
        </PanelDialog>
      )}
      {deleting && (
        <PanelDialog
          title={deleting.kind === "bookmark" ? "Delete this link?" : "Delete this file?"}
          dismiss={() => setDeleting(null)}
        >
          <p>
            <strong>{deleting.title}</strong> will disappear from search
            immediately. {deleting.kind === "bookmark"
              ? "Gather will remove the saved address and notes."
              : "Gather will then remove its stored text and derived data."} This cannot be undone.
          </p>
          <div className="delete-actions">
            <button
              className="quiet-button"
              disabled={state.busy}
              onClick={() => setDeleting(null)}
            >
              {deleting.kind === "bookmark" ? "Keep link" : "Keep file"}
            </button>
            <button
              className="add-file"
              disabled={state.busy}
              onClick={() =>
                act(async () => {
                  const started = epoch.current;
                  await workspace.delete(deleting.source_id);
                  if (started === epoch.current) setDeleting(null);
                })
              }
            >
              {deleting.kind === "bookmark" ? "Delete link permanently" : "Delete file permanently"}
            </button>
          </div>
          {notice}
        </PanelDialog>
      )}
    </div>
  );
}
