/** Session-scoped UI state. Consumers render text; no fixtures or credentials are stored here. */
import {
  LibraryClient,
  LibraryClientError,
  isImageMedia,
  type ImportReceipt,
  type PreparedImport,
  type ProcessingStatus,
  type SearchResult,
  type SourceText,
  type LibrarySource,
  type SavedOriginal,
  type SourcePage,
  type AnnotationSearch,
} from "./libraryClient";
import type { ModelStatus } from "./modelAvailability";
import { captureBookmarkPage } from "./bookmarks";

const MAX_LOCAL_IMAGE_PREVIEWS = 8;

type LocalImagePreview = {
  sourceId: string;
  versionId: string;
  title: string;
  src: string;
};

type LibraryCache = {
  readLibraryCache: () => Promise<SourcePage | null>;
  updateLibraryCache: (page: SourcePage | null) => void;
};

export type LibraryState = Readonly<{
  signedIn: boolean;
  busy: boolean;
  searching: boolean;
  error: string | null;
  pendingImport: PreparedImport | null;
  localImagePreviews: LocalImagePreview[];
  imported: ImportReceipt | null;
  processing: ProcessingStatus | null;
  results: SearchResult | null;
  annotationResults: SourcePage | null;
  annotationDetail: LibrarySource | null;
  searchTiming: Readonly<{ started: number; received: number }> | null;
  importTiming: Readonly<{
    started: number;
    accepted: number;
    ready?: number;
  }> | null;
  opened: SourceText | null;
  cleanupSourceId: string | null;
  cleanupSources: string[];
  cleanupEnabled: boolean;
  cleanedSourceId: string | null;
  modelStatus: ModelStatus | null;
  sources: LibrarySource[];
  nextCursor: string | null;
  libraryStatus: "idle" | "loading" | "ready" | "error";
  usingCachedLibrary: boolean;
  pdfEnabled: boolean;
  docxEnabled: boolean;
  imageEnabled: boolean;
  bookmarksEnabled: boolean;
  bookmarkIndexingEnabled: boolean;
  sourceTagsEnabled: boolean;
  itemAnnotationsEnabled: boolean;
  photoSearchEnabled: boolean;
  photoDescriptionsEnabled: boolean;
  searchPreviewsEnabled: boolean;
  keywordSearchEnabled: boolean;
  originalOpenEnabled: boolean;
  originalRevalidationEnabled: boolean;
}>;
const initial = (): LibraryState => ({
  signedIn: false,
  busy: false,
  searching: false,
  error: null,
  pendingImport: null,
  localImagePreviews: [],
  imported: null,
  processing: null,
  results: null,
  annotationResults: null,
  annotationDetail: null,
  searchTiming: null,
  importTiming: null,
  opened: null,
  cleanupSourceId: null,
  cleanupSources: [],
  cleanupEnabled: false,
  cleanedSourceId: null,
  modelStatus: null,
  sources: [],
  nextCursor: null,
  libraryStatus: "idle",
  usingCachedLibrary: false,
  pdfEnabled: false,
  docxEnabled: false,
  imageEnabled: false,
  bookmarksEnabled: false,
  bookmarkIndexingEnabled: false,
  sourceTagsEnabled: false,
  itemAnnotationsEnabled: false,
  photoSearchEnabled: false,
  photoDescriptionsEnabled: false,
  searchPreviewsEnabled: false,
  keywordSearchEnabled: false,
  originalOpenEnabled: false,
  originalRevalidationEnabled: false,
});

export class LibraryWorkspace {
  private state = initial();
  private listeners = new Set<() => void>();
  private generation = 0;
  private request: AbortController | null = null;
  private discardedSearch: AbortController | null = null;
  private importUncertain = false;
  private cache?: LibraryCache;
  private firstPage: SourcePage | null = null;
  constructor(private readonly client: LibraryClient) {}
  getSnapshot = (): LibraryState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(value: Partial<LibraryState>) {
    this.state = Object.freeze({ ...this.state, ...value });
    this.listeners.forEach((listener) => listener());
  }
  setSession(token: string | null, resolveToken?: () => Promise<string>, cache?: LibraryCache) {
    this.client.setSession(token, resolveToken);
    this.request?.abort();
    this.discardedSearch = null;
    this.generation++;
    this.importUncertain = false;
    this.cache = token ? cache : undefined;
    this.firstPage = null;
    this.state = initial();
    this.update({ signedIn: token !== null });
  }
  cancel() {
    this.request?.abort();
  }
  dispose() {
    this.setSession(null);
    this.listeners.clear();
  }

  private async perform<T>(
    action: (signal: AbortSignal) => Promise<T>,
    commit: (result: T) => void,
    failed?: () => void,
    searching = false,
  ): Promise<void> {
    if (this.state.busy) throw new LibraryClientError("busy");
    if (!this.state.signedIn) throw new LibraryClientError("session_required");
    const controller = new AbortController(),
      generation = this.generation;
    this.request = controller;
    this.update({ busy: true, error: null, ...(searching ? { searching: true } : {}) });
    try {
      const value = await action(controller.signal);
      if (generation === this.generation && !controller.signal.aborted)
        commit(value);
    } catch (error) {
      if (generation === this.generation && this.discardedSearch !== controller) {
        this.update({
          error:
            error instanceof LibraryClientError
              ? error.code
              : "operation_failed",
        });
        failed?.();
      }
    } finally {
      if (generation === this.generation) {
        this.request = null;
        this.discardedSearch = null;
        this.update({ busy: false, ...(searching ? { searching: false } : {}) });
      }
    }
  }

  async importText(
    title: string,
    bytes: Uint8Array,
    media: PreparedImport["media"],
    confirmCloudStorage = false,
    requestId?: string,
  ): Promise<void> {
    if (this.state.busy) throw new LibraryClientError("busy");
    if (this.state.pendingImport)
      throw new LibraryClientError("pending_import_requires_resolution");
    const prepared = this.client.prepareImport(
      title,
      bytes,
      media,
      undefined,
      confirmCloudStorage,
      requestId,
    );
    this.importUncertain = false;
    this.update({ pendingImport: prepared });
    await this.retryImport();
  }
  async retryImport(): Promise<void> {
    const prepared = this.state.pendingImport;
    if (!prepared) throw new LibraryClientError("no_pending_import");
    const started = performance.now();
    await this.perform(
      (signal) => this.client.importText(prepared, signal),
      (receipt) => {
        this.importUncertain = false;
        const previews = this.state.localImagePreviews.filter(
          (preview) => preview.sourceId !== receipt.source_id,
        );
        if (isImageMedia(prepared.media)) {
          previews.unshift({
            sourceId: receipt.source_id,
            versionId: receipt.version_id,
            title: prepared.title,
            src: `data:${prepared.media};base64,${prepared.content_base64}`,
          });
        }
        this.update({
          pendingImport: null,
          localImagePreviews: previews.slice(0, MAX_LOCAL_IMAGE_PREVIEWS),
          imported: receipt,
          processing: null,
          importTiming: { started, accepted: performance.now() },
        });
      },
      () => {
        // A first, definite pre-admission refusal can be corrected. Never
        // discard an ID after an earlier ambiguous send, even if a retry is refused.
        if (
          !this.importUncertain &&
          [
            "invalid_request",
            "access_denied",
            "session_required",
            "busy",
            "trial_storage_exhausted",
            "source_quota_exceeded",
            "image_size",
            "image_invalid",
            "image_dimensions",
            "image_animated",
            "image_text_required",
            "image_text_limit",
            "image_region_limit",
            "image_invalid_output",
            "image_parser_unavailable",
            "image_busy",
            "image_timeout",
            "docx_size",
            "docx_invalid",
            "docx_invalid_output",
            "docx_archive_limit",
            "docx_active_content",
            "docx_unsupported_content",
            "docx_text_required",
            "docx_text_limit",
            "docx_paragraph_limit",
            "docx_parser_unavailable",
            "docx_busy",
            "docx_timeout",
            "pdf_size",
            "pdf_invalid",
            "pdf_invalid_output",
            "pdf_encrypted",
            "pdf_active_content",
            "pdf_page_limit",
            "pdf_text_required",
            "pdf_stream_limit",
            "pdf_text_limit",
            "pdf_parser_unavailable",
            "pdf_busy",
            "pdf_timeout",
          ].includes(this.state.error ?? "")
        ) {
          this.update({ pendingImport: null });
        } else {
          this.importUncertain = true;
        }
      },
    );
  }
  async refreshStatus(): Promise<void> {
    const source = this.state.imported;
    if (!source) throw new LibraryClientError("no_imported_source");
    await this.perform(
      (signal) => this.client.status(source.source_id, signal),
      (rows) => {
        const processing =
          rows.find(
            (row) =>
              row.job_id === source.job_id &&
              row.version_id === source.version_id,
          ) ?? null;
        this.update({
          processing,
          ...(processing?.state === "ready" &&
          this.state.importTiming &&
          this.state.importTiming.ready === undefined
            ? {
                importTiming: {
                  ...this.state.importTiming,
                  ready: performance.now(),
                },
              }
            : {}),
          // Reuse the owned status read so recovery never uses an older
          // attempt from the initial library page. Ready still reloads the
          // publication metadata instead of guessing its active version.
          sources: this.state.sources.map((row) =>
            processing &&
            processing.state !== "ready" &&
            row.state !== "ready" &&
            row.source_id === source.source_id &&
            row.job_id === processing.job_id &&
            row.processing_version_id === processing.version_id &&
            processing.attempts >= (row.attempts ?? 0)
              ? {
                  ...row,
                  state: processing.state,
                  attempts: processing.attempts,
                  error_code: processing.error_code,
                  processing_health: processing.processing_health,
                  ...(processing.can_resume === undefined
                    ? {}
                    : { can_resume: processing.can_resume }),
                }
              : row,
          ),
        });
      },
    );
  }
  async process(
    sourceId: string,
    jobId: string,
    attempts: number,
  ): Promise<boolean> {
    const generation = this.generation;
    let rejected = false;
    let acceptedResult = false;
    await this.perform(
      (signal) => this.client.process(sourceId, jobId, attempts, signal),
      (accepted) => {
        acceptedResult = accepted;
        rejected = !accepted;
        const target = this.state.sources.find(
          (row) => row.source_id === sourceId && row.job_id === jobId,
        );
        const resumed = target?.processing_version_id
          ? {
              source_id: sourceId,
              job_id: jobId,
              version_id: target.processing_version_id,
              automatic_processing: true,
            }
          : this.state.imported?.job_id === jobId
            ? { ...this.state.imported }
            : null;
        this.update({
          error: null,
          ...(accepted && resumed
            ? {
                imported: resumed,
                processing: null,
              }
            : {}),
        });
      },
    );
    // A lease/job may change after rendering. Refresh metadata, never replay
    // processing or keep a misleading actionable card after a refusal.
    if (rejected && generation === this.generation && this.state.signedIn)
      await this.loadSources();
    return acceptedResult;
  }

  /** Bounded metadata refreshes only. Never submit/retry inference in a timer. */
  watchImport(): () => void {
    const source = this.state.imported;
    if (!source?.automatic_processing) return () => {};
    const generation = this.generation;
    let remaining = 30;
    const deadline = Date.now() + 300000;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const elapsed = Date.now() - (deadline - 300000);
      timer = setTimeout(
        () => void tick(),
        elapsed < 12000 ? 2500 : elapsed < 45000 ? 5000 : 10000,
      );
    };
    const tick = async () => {
      if (
        stopped ||
        generation !== this.generation ||
        this.state.imported?.job_id !== source.job_id ||
        remaining-- <= 0 ||
        Date.now() >= deadline
      )
        return;
      if (this.state.busy) {
        schedule();
        return;
      }
      await this.refreshStatus();
      if (
        stopped ||
        generation !== this.generation ||
        this.state.imported?.job_id !== source.job_id
      )
        return;
      const status = this.state.processing;
      if (this.state.error === "busy") {
        schedule();
        return;
      }
      if (
        this.state.error ||
        !status ||
        status.state === "ready" ||
        status.state === "failed" ||
        status.state === "cancelled" ||
        status.processing_health === "capacity" ||
        status.processing_health === "quota" ||
        status.processing_health === "exhausted" ||
        status.processing_health === "interrupted" ||
        (status.state === "queued" &&
          status.attempts > 0 &&
          status.processing_health !== "scheduled")
      )
        return;
      schedule();
    };
    timer = setTimeout(() => void tick(), 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
  async checkModel(): Promise<void> {
    await this.perform(
      (signal) => this.client.modelStatus(signal),
      (modelStatus) => this.update({ modelStatus }),
    );
  }
  async loadSources(append = false, preloaded?: (signal: AbortSignal) => Promise<SourcePage>,
    cachedPage?: Promise<SourcePage | null>): Promise<void> {
    if (this.state.busy) throw new LibraryClientError("busy");
    if (!this.state.signedIn) throw new LibraryClientError("session_required");
    const cursor = append ? this.state.nextCursor : null;
    if (append && cursor === null) return;
    const cache = this.cache;
    const restorePreview = this.state.libraryStatus === "idle";
    const generation = this.generation;
    const preview = restorePreview ? cachedPage ?? cache?.readLibraryCache() : undefined;
    const previous = this.firstPage;
    this.update({
      libraryStatus: "loading",
      ...(append || this.state.usingCachedLibrary
        ? {}
        : {
            nextCursor: null,
            opened: null,
            results: null,
            annotationResults: null,
            annotationDetail: null,
          }),
    });
    await this.perform(
      (signal) => {
        if (preview) {
          void preview.then((page) => {
            if (!page?.items.length || signal.aborted || generation !== this.generation || this.request?.signal !== signal ||
                this.state.libraryStatus !== "loading") return;
            this.update({
              sources: page.items,
              usingCachedLibrary: true,
              bookmarksEnabled: page.bookmarks_enabled === true,
              pdfEnabled: page.pdf_enabled === true,
              docxEnabled: page.docx_enabled === true,
              imageEnabled: page.image_enabled === true,
            });
          });
        }
        if (preloaded) return preloaded(signal);
        if (append) return this.client.listSources(cursor, signal);
        return preview
          ? preview.then((page) => this.client.syncSources(page, signal))
          : this.client.syncSources(previous, signal);
      },
      (page) => {
        const existing = append ? this.state.sources : [];
        const known = new Set(existing.map((source) => source.source_id));
        const pageById = new Map(page.items.map((source) => [source.source_id, source]));
        const pending = page.items.find(
          (source) =>
            source.job_id &&
            source.processing_version_id &&
            ["active", "scheduled"].includes(source.processing_health ?? ""),
        );
        this.update({
          localImagePreviews: this.state.localImagePreviews.filter((preview) => {
            const source = pageById.get(preview.sourceId);
            if (!source) return append;
            if (source.published_version_id === preview.versionId) return !source.photo;
            return source.processing_version_id === preview.versionId;
          }),
          sources: [
            ...existing,
            ...page.items.filter((source) => !known.has(source.source_id)),
          ],
          nextCursor: page.next_cursor,
          libraryStatus: "ready",
          usingCachedLibrary: false,
          cleanupSources: page.cleanup_source_ids ?? [],
          cleanupEnabled: page.cleanup_source_ids !== undefined,
          pdfEnabled: page.pdf_enabled === true,
          docxEnabled: page.docx_enabled === true,
          imageEnabled: page.image_enabled === true,
          bookmarksEnabled: page.bookmarks_enabled === true,
          bookmarkIndexingEnabled: page.bookmark_indexing_enabled === true,
          sourceTagsEnabled: page.source_tags_enabled === true,
          itemAnnotationsEnabled: page.item_annotations_enabled === true,
          photoSearchEnabled: page.image_enabled === true && page.photo_search_enabled === true,
          photoDescriptionsEnabled: page.photo_descriptions_enabled === true,
          searchPreviewsEnabled: page.search_previews_enabled === true,
          keywordSearchEnabled: page.keyword_search_enabled === true,
          originalOpenEnabled: page.original_open_enabled === true,
          originalRevalidationEnabled:
            page.original_revalidation_enabled === true,
          ...(pending && pending.job_id !== this.state.imported?.job_id
            ? {
                imported: {
                  source_id: pending.source_id,
                  job_id: pending.job_id!,
                  version_id: pending.processing_version_id!,
                  automatic_processing: true,
                },
                processing: null,
                importTiming: null,
              }
            : {}),
        });
        if (!append) {
          this.firstPage = page;
          cache?.updateLibraryCache(page);
        }
      },
      () => {
        const denied = ["access_denied", "authentication_required", "session_required",
          "session_changed", "remembered_session_expired", "trial_access_denied"]
          .includes(this.state.error ?? "");
        if (denied) {
          this.firstPage = null;
          cache?.updateLibraryCache(null);
        }
        this.update({
          libraryStatus: "error",
          ...(denied || (!append && !this.state.usingCachedLibrary)
            ? { sources: [], usingCachedLibrary: false } : {}),
        });
      },
    );
  }
  async saveBookmark(requestId: string, title: string, url: string, notes: string) {
    let saved: string | null = null;
    await this.perform(
      (signal) => this.client.saveBookmark(requestId, title, url, notes, signal),
      (sourceId) => { saved = sourceId; },
    );
    return saved;
  }
  async changeTag(sourceId: string, label: string, add: boolean): Promise<boolean> {
    let updated = false;
    await this.perform((signal) => this.client.changeTag(sourceId, label, add, signal), (tags) => {
      updated = true;
      this.updateItem(sourceId, (source) => ({ ...source, tags }));
    });
    return updated;
  }
  private updateItem(sourceId: string, change: (source: LibrarySource) => LibrarySource) {
    this.cache?.updateLibraryCache(null);
    const update = (source: LibrarySource) => source.source_id === sourceId ? change(source) : source;
    const page = this.state.annotationResults;
    this.update({
      sources: this.state.sources.map(update),
      annotationResults: page && { ...page, items: page.items.map(update) },
      annotationDetail: this.state.annotationDetail && update(this.state.annotationDetail),
    });
  }

  async saveItemNotes(sourceId: string, notes: string, expected: string):
    Promise<{ notes: string; saved: boolean } | null> {
    let receipt: Awaited<ReturnType<LibraryClient["saveItemNotes"]>> | null = null;
    await this.perform((signal) => this.client.saveItemNotes(sourceId, notes, expected, signal), (saved) => {
      receipt = saved;
      this.updateItem(sourceId, (source) => ({
        ...source,
        notes: saved.notes,
        ...(source.bookmark ? { bookmark: { ...source.bookmark, notes: saved.notes } } : {}),
      }));
    });
    return receipt;
  }

  async loadAnnotationDetail(sourceId: string) {
    await this.perform(async (signal) => {
      const page = await this.client.listSources(null, signal, { sourceId });
      if (page.items.length > 1 || (page.items[0] && page.items[0].source_id !== sourceId))
        throw new LibraryClientError("invalid_response");
      return page.items[0] ?? null;
    }, (item) => this.update({ annotationDetail: item }));
  }
  async indexBookmark(sourceId: string, url: string): Promise<boolean> {
    let queued = false;
    await this.perform(
      async (signal) => {
        let page;
        try {
          page = await captureBookmarkPage(url);
        } catch {
          throw new LibraryClientError("bookmark_page_unavailable");
        }
        if (signal.aborted) throw new LibraryClientError("cancelled");
        return this.client.indexBookmark(sourceId, page, signal);
      },
      (imported) => {
        queued = true;
        this.update({ imported, processing: null, importTiming: null });
      },
    );
    return queued;
  }
  async search(query: string, annotations?: AnnotationSearch, contentAllowed = true,
    keywordOnly = false): Promise<void> {
    // Clear previous results immediately; do not display old hits under a new query.
    if (this.state.busy) throw new LibraryClientError("busy");
    if (!this.state.signedIn) throw new LibraryClientError("session_required");
    const started = performance.now();
    const generation = this.generation;
    const exactQuery =
      /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(query) &&
      query.trim().split(/\s+/).length <= 3;
    this.update({
      results: null,
      annotationResults: null,
      annotationDetail: null,
      opened: null,
      searchTiming: null,
    });
    await this.perform(
      async (signal) => {
        if (annotations && this.state.itemAnnotationsEnabled) {
          const found = await this.client.listSources(null, signal, annotations);
          if (!contentAllowed || (found.items.length && !keywordOnly)) return found;
          if (generation === this.generation && !signal.aborted) {
            this.update({ annotationResults: found });
          }
        }
        let matches: SearchResult | null = null;
        if (this.state.keywordSearchEnabled && !query.trimEnd().endsWith("?")) {
          try {
            matches = this.state.photoDescriptionsEnabled
              ? await this.client.search(query, signal, true, true, true)
              : await this.client.search(query, signal, true, true);
          } catch (error) {
            if (
              keywordOnly ||
              signal.aborted ||
              (error instanceof LibraryClientError &&
                [
                  "authentication_required",
                  "session_unavailable",
                  "session_changed",
                  "remembered_session_expired",
                  "remembered_session_storage",
                  "remembered_session_unavailable",
                  "trial_access_denied",
                ].includes(error.code))
            )
              throw error;
          }
          if (
            matches?.windows.length &&
            generation === this.generation &&
            !signal.aborted
          ) {
            this.update({
              results: matches,
              searchTiming: { started, received: performance.now() },
            });
            if (exactQuery || keywordOnly) return matches;
          }
        }
        if (keywordOnly)
          return matches ?? {
            version: "search-previews-v1", windows: [], utf8_bytes: 0, omitted_sources: [],
          };
        const results = this.state.photoDescriptionsEnabled
          ? await this.client.search(query, signal, this.state.searchPreviewsEnabled, false, true)
          : await this.client.search(query, signal, this.state.searchPreviewsEnabled);
        return results.windows.length
          ? results
          : matches?.windows.length
            ? matches
            : results;
      },
      (results) =>
        this.update({
          results: "items" in results ? null : results,
          annotationResults: "items" in results ? results : this.state.annotationResults,
          searchTiming: this.state.searchTiming ?? {
            started,
            received: performance.now(),
          },
        }),
      undefined,
      true,
    );
  }
  clearSearch(): void {
    if (this.state.busy && !this.state.searching) throw new LibraryClientError("busy");
    if (this.state.searching && this.request) {
      this.discardedSearch = this.request;
      this.request.abort();
    }
    this.update({
      results: null,
      annotationResults: null,
      annotationDetail: null,
      opened: null,
      error: null,
      searchTiming: null,
    });
  }
  async loadMoreAnnotationResults(annotations: AnnotationSearch) {
    const previous = this.state.annotationResults;
    if (!previous?.next_cursor) return;
    await this.perform((signal) => this.client.listSources(previous.next_cursor, signal, annotations), (page) => {
      const seen = new Set(previous.items.map((source) => source.source_id));
      this.update({ annotationResults: {
        ...page,
        items: [...previous.items, ...page.items.filter((source) => !seen.has(source.source_id))],
      } });
    }, undefined, true);
  }
  closeSource(): void {
    this.update({ opened: null });
  }
  async open(sourceId: string, versionId: string): Promise<void> {
    if (this.state.busy) throw new LibraryClientError("busy");
    this.update({ opened: null });
    await this.perform(
      (signal) => this.client.open(sourceId, versionId, signal),
      (opened) =>
        this.update({ opened, error: opened ? null : "source_unavailable" }),
    );
  }
  async openOriginal(
    sourceId: string,
    versionId: string,
    deliver: (file: SavedOriginal) => Promise<void>,
  ): Promise<boolean> {
    let opened = false;
    const started = performance.now();
    await this.perform(
      async (signal) => {
        const original = await this.client.original(
          sourceId,
          versionId,
          signal,
          this.state.originalRevalidationEnabled,
        );
        if (signal.aborted) throw new LibraryClientError("cancelled");
        if (!original) throw new LibraryClientError("source_unavailable");
        await deliver(original);
      },
      () => {
        opened = true;
        performance.clearMeasures("gather-open-original");
        performance.measure("gather-open-original", { start: started });
      },
    );
    return opened;
  }
  async delete(sourceId: string): Promise<void> {
    const generation = this.generation;
    let hidden = false;
    await this.perform(
      (signal) => this.client.delete(sourceId, signal),
      (deleted) => {
        if (!deleted) {
          this.update({ error: "source_unavailable" });
          return;
        }
        this.cache?.updateLibraryCache(null);
        // Discard affected result set (byte/citation totals cannot be left stale).
        hidden = true;
        const annotationPage = this.state.annotationResults;
        this.update({
          cleanupSourceId: sourceId,
          cleanedSourceId: null,
          cleanupSources: [
            ...new Set([...this.state.cleanupSources, sourceId]),
          ],
          sources: this.state.sources.filter(
            (source) => source.source_id !== sourceId,
          ),
          localImagePreviews: this.state.localImagePreviews.filter(
            (preview) => preview.sourceId !== sourceId,
          ),
          annotationResults: annotationPage && {
            ...annotationPage, items: annotationPage.items.filter((source) => source.source_id !== sourceId),
          },
          annotationDetail: this.state.annotationDetail?.source_id === sourceId
            ? null : this.state.annotationDetail,
          results: this.state.results?.windows.some(
            (w) => w.source_id === sourceId,
          )
            ? null
            : this.state.results,
          opened:
            this.state.opened?.source_id === sourceId
              ? null
              : this.state.opened,
          imported:
            this.state.imported?.source_id === sourceId
              ? null
              : this.state.imported,
          processing:
            this.state.imported?.source_id === sourceId
              ? null
              : this.state.processing,
        });
      },
    );
    if (hidden && generation === this.generation && this.state.cleanupEnabled)
      await this.finishCleanup(sourceId);
  }

  async finishCleanup(sourceId: string): Promise<void> {
    await this.perform(
      (signal) => this.client.cleanup(sourceId, signal),
      (complete) => {
        if (!complete) {
          this.update({ error: "cleanup_pending" });
          return;
        }
        this.update({
          cleanupSources: this.state.cleanupSources.filter(
            (id) => id !== sourceId,
          ),
          cleanupSourceId:
            this.state.cleanupSourceId === sourceId
              ? null
              : this.state.cleanupSourceId,
          cleanedSourceId: sourceId,
        });
      },
    );
  }
}
