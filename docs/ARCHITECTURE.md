# Current architecture

Current behavior and boundaries, updated 5 November 2026.
[Prior architecture journal](history/2026-10-26/ARCHITECTURE-2026-10-26.md)
preserves earlier proposals/evidence. Status belongs in [MEMORY](MEMORY.md);
next implementation belongs in [TASKS](../TASKS.md).

## Components and trust boundaries

| Component | Role | Contract |
| --- | --- | --- |
| React/TypeScript in apps/desktop | One connected Library, HTTPS API and memory-only access tokens. The opt-in Windows sign-in stores a renewal token in Credential Manager | [Unified Library](UNIFIED_LIBRARY.md), [Windows sign-in](PUBLIC_TRIAL.md#keep-me-signed-in) |
| ASGI library API | Loopback operator mode or explicit Cloud Run startup; fixed Host/Origins, Auth before privileged work, bounded single-flight HTTP | [LIBRARY_API](LIBRARY_API.md), [Private delivery](PRIVATE_DESKTOP_DELIVERY.md) |
| Restricted DB transport | Fresh verified-user admission; bounded worker-only job-scoped helpers, transaction reset and separate heartbeat | [DATABASE_TRANSPORT](DATABASE_TRANSPORT.md), [performance](PROCESSING_SPEED.md) |
| Supabase Sydney | Auth, owned sources/versions, private originals/jobs/staging, publication and vector reads | [Hosted setup](HOSTED_SUPABASE_SETUP.md), [published reads](PUBLISHED_SEARCH.md) |
| Public trial gate | Confirmed enrollment starts a 24-hour access window. The Library, Data API, original storage and worker admission use the server window. Operator approval renews a pending request | [Public trial](PUBLIC_TRIAL.md#24-hour-access-and-extensions) |
| Worker / optional private dispatcher | New-import intent, exact-job claim, leases/cancellation, pinned model and atomic publication; explicit attempt-bound recovery | [Automatic processing](AUTOMATIC_PROCESSING.md), [coordinator](INGESTION_COORDINATOR.md), [exact claim](EXACT_JOB_CLAIM.md) |
| Native-text PDF / DOCX extractors | Shared bounded Linux extraction slot; separate original/text hashes, PDF pages or extracted DOCX paragraphs. Restricted hosted pilot | [PDF contract](PDF_IMPORT.md), [DOCX contract](DOCX_IMPORT.md) |
| Private Cloud Run CPU service, Mumbai | Pinned Qwen embeddings, backend Google identity, bounded runtime and readiness | [Inference HTTP](INFERENCE_HTTP.md), [availability](MODEL_AVAILABILITY.md) |

The frontend never receives DB worker credentials, Redis credentials/encryption
keys or Google caller tokens.
User Supabase identity and backend Google service identity are separate.
RLS/SQL ownership and version guards remain authoritative; cursors/checkboxes
do not grant access.

## Current data flows

1. Import: select/review locally -> explicit confirmation -> Auth -> bounded
   actual-byte/parser/tokenizer validation -> idempotent source/version/job +
   immutable original. Opt-in automatic mode also commits a private dispatch
   intent and wakes a separate worker. Saving never means ready.
2. Process: explicit or opted-in exact-job worker -> lease -> parse/chunk preserving bytes,
   hashes/offsets -> pinned cloud embedding -> private staging/validation ->
   one atomic publication. Deleted, stale or superseded workers cannot publish.
   Automatic workers perform one bounded startup check under lease renewal;
   opted-in imports retry temporary failures at the stored backoff deadline,
   up to three total processing attempts. Legacy recovery remains bound to the
   observed job and attempt. See [automatic retries](AUTOMATIC_RETRIES.md).
   In the optimized private API, bounded readiness starts after the trusted
   claim/manifest/lease and overlaps reading/parsing/staging. Inference remains
   sequential and waits for readiness. Worker connections close at job end;
   idle helpers can be evicted while retaining the global two-helper cap.
3. Search: one fresh Auth verification per request (private wrapper/coordinator
   share the verified ID only in that request) -> owned metadata -> empty if a complete page proves
   no publication; otherwise encrypted query-vector cache, or bounded readiness
   before one query embedding -> owned semantic and full-text keyword rankings ->
   original semantic gate and reciprocal rank fusion -> exact-version reads ->
   bounded source context. Keyword matching does not depend on the cosine floor.
   Neither ranking proves answerability. See [hybrid search](HYBRID_SEARCH.md).
   The Library presents one bounded excerpt per saved version from the highest
   ranked window and reads the full document through the reader on Open.
   A locally verified opt-in route combines ranking and cited preview lookup
   in one database request. See [compact search responses](SEARCH_PREVIEWS.md).
   Opt-in connection reuse shares one Supabase transport within that search
   scope. API stage timings and desktop render timings have no content payload.
   See [search latency](SEARCH_LATENCY.md).
   The cache preserves fresh Auth/metadata/ranking/version reads; it never supplies
   documents or permissions. See [query cache](QUERY_EMBEDDING_CACHE.md).
4. Open: requested source/version must still be owned, published and unchanged;
   never redirect an old citation silently to a replacement.
   Card previews reuse text from the current results or owned list. Explicit
   original fetch verifies the saved version before Windows opens a copy.
   See [file previews](FILE_PREVIEWS.md).
5. Delete: tombstone immediately hides content; an authenticated owner-scoped
   cleanup wrapper removes originals/derivatives/jobs after guards pass and
   returns confirmed completion. Pending cleanup restores on reconnect. A minimal
   duplicate-request receipt prevents resurrection by replay.
6. Readiness: explicit authenticated check -> local attempt budget -> fresh
   backend caller identity -> fixed GET /ready. It submits no embedding and
   never automatically resends search. Ready is not proof of embedding success.

Owned listing/status wrappers also return a recovery-eligibility hint derived
from current targets, leases, backoff and attempt caps. UI hints never authorize
work; recovery rechecks under the existing transaction. See
[recovery and measured startup limits](PROCESSING_RECOVERY.md).

## Deployment and limits

Inference uses CPU2/5GiB, concurrency1, max1/min0. The approved library API uses
CPU1/2GiB (approved image-OCR allocation), platform concurrency4,
single-flight app admission, max1/min0.
An opt-in trial build can reserve embedding attempts in PostgreSQL using a
verified account or a live worker lease. It is locally verified and inactive
on the hosted pilot. See [trial model quotas](TRIAL_MODEL_USAGE.md).
Model operations retain 15 seconds and request identity five seconds. Automatic
worker and search-miss startup permit up to three readiness GETs inside one shared
60-second deadline; embeddings never retry automatically. Search's API/client
allowances are 90s/95s, other app operations remain 30s. Two existing accounts
and three model attempts per API instance remain private-pilot limits.

The separate private Windows build uses the approved hosted API. The default build
retains sample behavior. Public signup/general upload, distribution, broader
quality/security, signing and clean-install validation remain gates.
The approved PDF extension reuses this flow. Original PDF bytes remain immutable;
search offsets address extracted Unicode text, with its own hash and numbered page
ranges. Admission and worker parsing have separate resource-bounded runs. Exact
owned-version reads validate page metadata before displaying citations. See
[PDF limits and evidence](PDF_IMPORT.md); this is not a full OS parser sandbox.

DOCX shares extracted-document staging validation while keeping typed PDF/DOCX
wrappers and private format metadata. It is explicitly enabled in the hosted
private API. PNG/JPEG English OCR uses the same extracted-document validator,
with private upright-image region metadata and separate original/text hashes.
The existing disposable parser decodes pixels and invokes the fixed Tesseract C
API; recognized text enters the existing Qwen text space. Only explicit owned
exact-version opening retrieves original image bytes. See [OCR contract](IMAGE_OCR.md).
The hosted photo worker stores generated captions and optional
vectors separately from OCR passages. It can add owned caption evidence to
compact search when the caption capability is negotiated.
The optional Florence-2 candidate uses quantized graphs, defers session loading
until image processing and stores an explicit model revision with each new
caption. See [Florence-2 caption upgrade](PHOTO_SEARCH_BENCHMARK.md#florence-2-caption-upgrade).
The image-tag migration combines the published visual labels and captions
through the existing owned tag and preview reads. Removing a derived tag
stores a per-source dismissal. See [image tags](PHOTO_SEARCH_BENCHMARK.md#automatic-image-tags).
Bookmarks use the same owned source lifecycle. Gather's Chrome and Edge
extension uses Windows Native Messaging to pass explicit user captures
to one signed-in Library window. The desktop owns authentication and
admission. Optional Windows capture
fetches a bounded public HTTPS response from the user's device. The API
extracts UTF-8 text and queues an immutable snapshot in existing ingestion,
with local suggestions and hosted keyword and semantic retrieval after
publication. The API derives a short extractive summary
and tag suggestions from this snapshot and returns them with the same owned
metadata. See [bookmarks](BOOKMARKS.md). R2 originals, PPTX and chat
remain planned.

The compact Library preview uses bounded excerpts and saved thumbnails. A
new image can show a temporary in-memory cover while its upload and indexing
finish. Published thumbnails match the selected version. Opening the original
or saved snapshot uses the existing exact-version read.
See [file previews](FILE_PREVIEWS.md).
Item annotation storage keeps bounded summaries with published versions
and edits owner notes on the source. Loaded annotations support local
typeahead. Database full-text indexes handle additional pages and direct item
details reuse the owned Library list contract.

Remembered Windows sign-ins can show the encrypted first-page preview after
online authorization while the cloud list refreshes. Its read-only metadata
supports local filtering and search. Current results replace it atomically in
the Library. See [encrypted library preview](PUBLIC_TRIAL.md#encrypted-library-preview).
An ordered first-page manifest contains item IDs and hashes of the current
published and mutable metadata. The server enriches changed rows only, and
the client replaces the first page using the complete current manifest. See
[incremental sync](PUBLIC_TRIAL.md#incremental-first-page-sync).

## Read only when relevant

- [Current flow map](knowledge/Search%20flow.canvas)
- [Source publication](TEXT_PUBLICATION.md) and [job ownership](INGESTION_JOBS.md)
- [Context/citations](SEARCH_CONTEXT.md), [query coordinator](QUERY_SEARCH.md)
- [Security](SECURITY.md), [privacy/release gates](PRIVACY_RELEASE_AUDIT.md)
- [Decisions](DECISIONS.md): inspect the matching ADR, not the whole log
- [Delivery plan](DELIVERY_PLAN.md): supporting design/history, not current status
