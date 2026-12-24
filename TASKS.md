# Current delivery tasks

Updated 4 November 2026. Current state: [MEMORY](docs/MEMORY.md).
Work/evidence: [progress](docs/PROGRESS.md) and task-specific contracts.
The [full previous task journal](docs/history/2026-10-26/TASKS-2026-10-26.md)
preserves all earlier acceptance text and checkpoints.

## Next sequence

Recruiter trial readiness starts with TASK-028. Durable model metering is the
first slice. Next verify realistic file limits, quota-aware import recovery and
multi-account use before packaging the downloadable trial.

The main Library now uses owned saved files and one semantic search, with a
minimal dark interface. Native sign-in/listing/opening passed; new UI import,
search and deletion paths passed synthetic HTTP integration checks. See
[unified interface](docs/UNIFIED_LIBRARY.md). Current-PC installer QA passed;
clean-machine acceptance remains open. The selected DOCX slice is implemented
and its approved hosted/native acceptance passed; exact scope and evidence are
in [DOCX_IMPORT](docs/DOCX_IMPORT.md). PDF live acceptance is in [PDF_IMPORT](docs/PDF_IMPORT.md).
Do not confuse the separate sample build
with the connected application.

Deliver complete user flows; supporting fixes/checks belong inside their milestone.
These three milestones target a usable private text pilot, not the whole multi-format
MVP or public release. Implementation is present; acceptance remains per item below.

Current delivery: milestones 1/2 are implemented and verified in the private
hosted flow. Milestone 3 has a deployed API, native executable/installer and real
Windows sign-in/import/automatic-ready/search/open evidence. Clean-machine
install/uninstall and release signing remain open acceptance. See
[delivery evidence and artifacts](docs/PRIVATE_DESKTOP_DELIVERY.md).

| Milestone | Outcome and completion criteria | Dependencies / gates |
| --- | --- | --- |
| 1. Automatic private text processing (verified private flow) | A newly saved, owned TXT/Markdown import progresses to searchable/openable text without a terminal worker command. Truthful progress/failure states, bounded restart recovery, duplicate prevention and deletion/account isolation pass focused checks plus one bounded hosted flow. | Reuse admission, durable jobs, exact-target claims, leases and atomic publication. Startup handling and readiness verification are part of final integration, not prerequisites for offline implementation. Preserve existing request budgets/deadlines, explicit retry rules and the older unfinished job. |
| 2. Complete recovery and deletion | Reconnect shows durable state and actionable failures; deletion hides immediately and reports confirmed physical cleanup or a truthful pending/failure state. No manual SQL for the supported flow; late work cannot restore deleted content. | Reuse listing, tombstones, cleanup guards and replay receipts; integrate trusted cleanup execution without exposing privileges. Test restart/race cases. Hosted changes need approval. |
| 3. Connected Windows private pilot | The packaged app completes sign-in -> import -> search -> open -> delete on a clean Windows test environment without developer tools. No DB/Google operator credentials are bundled. | Choose and verify trusted backend/session packaging, close the relevant privacy/security/native gates, then test the installable artifact. Any new hosted service/deployment needs separate approval. |

Startup permits the approved maximum of three readiness GETs within one 60-second
budget; inference retains its 15-second deadline with no automatic replay.
The selected native pipeline already passed. Clean-install/signing QA remains.

For each milestone: one brief interview checkpoint; implement the connected slice;
run changed-behavior checks and required builds once after edits stabilize; finish
with a combined acceptance check and concise evidence. User sign-in or an actual
authorization is a handoff; routine coding/testing is not. A blocked hosted check
does not block independent local work, but hosted acceptance stays unverified.

Additional formats/bookmarks/OCR, broad quality benchmarks and general distribution
remain in the register. They are outside the immediate text-pilot path, not removed
from the product scope. No new dependencies/services for speed alone, no automatic
model retries, no larger limits and no broad automation authorization from this plan.

## Task register

| ID | Current scope/status | Remaining acceptance or evidence |
| --- | --- | --- |
| TASK-001 | Done: context/Git baseline | Keep current docs accurate; local commits only |
| TASK-002 | Ready: audience/product research | Interviews or explicitly unvalidated hypotheses; audience/regions decisions |
| TASK-003 | Unified private Library implemented | One owned grid/search with dark minimal UI; 59 frontend checks including five new synthetic integrations, plus native listing/opening. See [UNIFIED_LIBRARY](docs/UNIFIED_LIBRARY.md); clean-install/accessibility QA remains |
| TASK-004 | Done: bounded TXT/Markdown contract | Exact bytes/offsets/hashes and deterministic processing; [worker contract](services/worker/README.md) |
| TASK-005 | Partial: quality; relevance gate verified/deployed | [Score gate](docs/SEARCH_RELEVANCE.md) removes weak secondary candidates before reads. Cached replay/focused checks and one hosted/native Cedar regression pass; resume excluded. Topic-adjacent false matches and broader quality remain; [retrieval evidence](docs/CHUNK_RETRIEVAL_RESULTS.md) |
| TASK-006 | Partial: identity/private schema | Hosted private pilot; sixteen approved migrations applied. PDF/DOCX/recovery ownership permissions checked; general signup/audience policy remain gated; [hosted setup](docs/HOSTED_SUPABASE_SETUP.md) |
| TASK-007 | Private pilot verified; general app partial | Selected synthetic Markdown passed import -> publish -> search/open -> deletion/cleanup. Automatic processing/owned cleanup verified; release gates remain; [file pilot](docs/PRIVATE_TEXT_FILES.md) |
| TASK-008 | PDF and bounded DOCX private flows verified | DOCX native import reached ready on attempt 1; real search/cited opening passed with two model requests. Approved migration 15/API/native installed update are live; general Office compatibility, PPTX and public release remain open. [DOCX contract](docs/DOCX_IMPORT.md), [PDF contract](docs/PDF_IMPORT.md) |
| TASK-009 | Private English OCR verified/deployed; photo search planned | PNG/JPEG -> OCR -> existing text search -> exact original/region opening passed in the Windows app with two real embeddings and no explicit recovery. Migration16/API CPU1/2GiB deployed with approval. Object/scene embeddings remain separate. [OCR contract](docs/IMAGE_OCR.md) |
| TASK-010 | Deferred by user: chat | Selected-source isolation/citations; do not start before search priorities |
| TASK-011 | Partial: automated quality | Focused local checks/builds pass; remote manual CI/native E2E not claimed |
| TASK-012 | Continuous release gate | Ownership, limits, cleanup, dependencies/licences/secrets and [privacy gates](docs/PRIVACY_RELEASE_AUDIT.md) |
| TASK-013 | Current-PC installer lifecycle verified; clean environment pending | D: install, tool-free child PATH launch, real A/B sign-in/listing, synthetic opening, uninstall and reinstall passed. Missing-WebView2, upgrade, offline and clean-machine acceptance remain; [WINDOWS_INSTALL_QA](docs/WINDOWS_INSTALL_QA.md) |
| TASK-014 | Gated: production distribution | Signing, final policies, approved destination, backup/restore/rollback and verified artifacts |
| TASK-015 | After release: monitoring | Privacy-preserving diagnostics; telemetry requires separate review/consent |
| TASK-016 | Done: offline bookmark contract | Bounded synthetic HTML/URL extraction; not live fetching |
| TASK-017 | Public link and page snapshot pilot shipped | Private save, search and opening passed with a live bookmark of Gather’s own public page. Cleanup and owner isolation passed locally. Refresh, editing and video indexing remain future work. [Bookmark contract](docs/BOOKMARKS.md) |
| TASK-018 | Done: bookmark passage baseline | Versioned field provenance + TF-IDF baseline, not semantic production evidence |
| TASK-019 | Partial: extraction integration | Offline adapters/runner verified; real tools/network/security gates tracked in 019A/B/C |
| TASK-019A | Verified build inputs; ongoing review | Extraction image locks/provenance and [dependency review](services/worker/DEPENDENCY_REVIEW.md) |
| TASK-019B | Partial: restricted extraction pipeline | Offline/parser and broker supervision checks pass; browser egress/production confinement remain |
| TASK-019C | Gated: real extraction tools | Approved Crawl4AI/yt-dlp tests after security/network/privacy gates |
| TASK-020 | Current audit done; ongoing hygiene | [FILE_AUDIT](docs/FILE_AUDIT.md) records roles, retention and checks |
| TASK-021 | Developer persistence slice verified; production partial | Owned originals/jobs/private staging/atomic publication/search/deletion verified in scoped local/hosted evidence. Automation/distribution/release gates remain |
| TASK-022 | Supporting plan recorded | [Delivery plan](docs/DELIVERY_PLAN.md) is planning/history, not current completion status |
| TASK-023 | Partial: dependency/image risk | Keep open findings and applicability review; [worker scan](services/worker/IMAGE_SCAN_REVIEW.md), [inference risk](services/inference/OS_RISK_REVIEW.md) |
| TASK-024 | Private ingestion performance implemented/verified | Profiled stages, bounded worker reuse and early readiness are deployed. Same small-PDF warm comparison: worker 39–41s -> 18–19s, observed ready 61s -> 33–35s. Cold/larger-file/p95 behavior is not established; [PROCESSING_SPEED](docs/PROCESSING_SPEED.md) |
| TASK-025 | Private encrypted Redis cache verified/deployed | Owner/model/query-scoped vectors, fresh Auth/source reads and selected native miss/hit pass.49 focused checks and delivery evidence: [query cache](docs/QUERY_EMBEDDING_CACHE.md). Auth/DB latency and broader cache effectiveness remain. |
| TASK-026 | No1 single-auth optimization verified/deployed | Request-local identity reuse, fresh next-request Auth and unchanged ownership guards pass101 focused checks. One cached before/after pair with saved real vector used no inference; [evidence](docs/SEARCH_AUTH_SCOPE.md). Pooling/batching remain separate. |
| TASK-027 | Hybrid/startup fixes verified and deployed | Migration17/API00013-7zd and installed app verified. Cold `cedar` and warm descriptive query each return only the cited OCR note, exactly two embeddings total. 88 packaged backend, 15 SQL groups, 81 frontend checks and builds pass. [Evidence](docs/HYBRID_SEARCH.md). |
| TASK-028 | Recruiter trial backend started | Durable per-account and service model quotas implemented locally. Hosted configuration, quota-aware import recovery and representative file sizes remain open. [Contract](docs/TRIAL_MODEL_USAGE.md). |
| TASK-029 | Compact search cards implemented and verified locally | One bounded excerpt, citation and explicit Open per saved version. Synthetic layout and exact-page opening verified. Compact API summaries and latency measurement are next. |
| TASK-030 | Compact search responses verified in the hosted pilot | Versioned route returns clipped text and citations in one ranking RPC. Synthetic search and exact-version Open passed. [Contract](docs/SEARCH_PREVIEWS.md) |
| TASK-031 | Search timings and connection reuse deployed and measured | Six live cache hits per version reduced median from 4.17 s to 2.52 s. Cached p95 and warm-miss targets remain open. [Evidence](docs/SEARCH_LATENCY.md) |
| TASK-032 | Reported unrelated result fixed and verified in Gather | Live Windows turtle search returns empty and the Orchard paraphrase finds its expected note. Local replay preserves 64 answerable outcomes. Topic-adjacent relevance remains part of TASK-005. [Evidence](docs/SEARCH_ACCEPTANCE.md) |
| TASK-033 | Card previews and original opening verified in Gather | The live Windows preview made zero extra requests. Opening one synthetic Markdown original returned exact bytes and launched the Windows default app. [Evidence](docs/FILE_PREVIEWS.md) |
| TASK-034 | Automatic retry and accurate processing health verified | Temporary failures retry under the three-attempt pilot limit. The explicitly enrolled older synthetic job published on its final attempt and passed live search. [Evidence](docs/AUTOMATIC_RETRIES.md) |
| TASK-035 | 18+ recruiter trial live and verified | Hosted two-account isolation and the generated PDF lifecycle passed. The Windows download is verified. Code signing and a separate clean-machine install remain open. [Trial contract](docs/PUBLIC_TRIAL.md) |
| TASK-036 | 24-hour trial live and verified | Verified active access, expiry on the same session, one pending request and restored access after operator approval. [Operator steps](docs/PUBLIC_TRIAL.md#24-hour-access-and-extensions) |
| TASK-037 | Password recovery live and verified | The updated Windows installer adds a reset-link request. Hosted email delivery, single-use recovery, rejection of the old password and sign-in with the new password passed. [Trial contract](docs/PUBLIC_TRIAL.md) |
| TASK-038 | Recruiter performance live and verified on targeted samples | Keyword search, progress polling, extraction reuse, original revalidation, and separate read capacity. Both test PDFs and accounts were removed. [Performance evidence](docs/SEARCH_LATENCY.md#recruiter-performance-candidate) |
| TASK-039 | Gather updater published and verified | Gather 0.1.1 showed the live 0.1.2 update in an isolated Windows window. Full in-app replacement remains a separate check. [Release steps](docs/PUBLIC_TRIAL.md#windows-updates) |
| TASK-040 | Photo search benchmark passed locally | SigLIP 2 ranked the correct category first on 16 local queries. [Photo search benchmark](docs/PHOTO_SEARCH_BENCHMARK.md) |
| TASK-041 | Photo pair-search correction live in Gather 0.1.8 | Packaged pair classification, Windows numeric search and signed updater verified. Hosted reprocessing of existing photos and wider calibration remain open. [Pair labels](docs/PHOTO_SEARCH_BENCHMARK.md#pair-labels) |
| TASK-045 | Searchable photo descriptions live in 0.1.9 | One public photo generated a published description and vector. Windows found it by a paraphrase. Existing photos were not reprocessed. Broader calibration remains open. [Generated descriptions](docs/PHOTO_SEARCH_BENCHMARK.md#generated-descriptions) |
| TASK-042 | Document typeahead live in Gather 0.1.2 | PDF, DOCX, TXT and Markdown display loaded Library matches while typing. Hosted migration and update discovery were verified. [Document typeahead](docs/SEARCH_LATENCY.md#document-search-as-you-type) |
| TASK-043 | Windows sign-in restoration published in 0.1.4 | Live Windows app relaunch and sign-out passed. Update detection and the live installer signature were verified. Device reboot remains unverified. [Windows sign-in](docs/PUBLIC_TRIAL.md#keep-me-signed-in) |
| TASK-044 | Compact Library and tags deployed in Gather 0.1.7 | Hosted tag add, fresh listing, and removal verified on the test bookmark. Windows layout and public video metadata fixtures passed locally. Real provider metadata and generated summaries remain open. [Tags](docs/BOOKMARKS.md#tags-and-video-link-details) |
| TASK-046 | Browser capture distributed in the 0.1.9 installer | Live Chrome sends a public tab and photo to the signed-in Windows Library, both ready. Selected text passed locally. Edge and normal-profile installation remain unverified. [Setup and limits](docs/BOOKMARKS.md#browser-capture-for-windows) |
| TASK-047 | Link summaries and reusable tags live in 0.1.10 | Published a public test page, opened the generated summary, and saved a suggested tag in the Windows app. Tag autocomplete and captured-caption enrichment passed locally. [Contract](docs/BOOKMARKS.md#link-summaries-and-reusable-tags) |
| TASK-048 | Compact Library previews live in 0.1.10 | The signed Windows update shows compact excerpts and version-matched thumbnails. Opened a full saved test snapshot from the compact preview on the live service. [File previews](docs/FILE_PREVIEWS.md#compact-browsing-in-0110) |
| TASK-049 | Minimal Library gallery live in 0.1.11 | Image-led tiles with one action. Excerpts, tags, indexing, processing recovery and deletion are in item details. Wide and narrow Windows fixtures passed. [Gallery design](docs/FILE_PREVIEWS.md#minimal-library-gallery) |
| TASK-050 | Searchable summaries and private notes live in 0.1.11 | Published-version summaries, editable owner notes, on-device search and indexed lookup for later pages. The live Windows app displayed a saved item’s summary and note editor. Notes editing and owner isolation passed synthetic checks. [Item annotations](docs/FILE_PREVIEWS.md#searchable-summaries-and-notes) |
| TASK-051 | Single results grid and live search released in 0.1.12 | Local matches appear immediately, with an indexed lookup after a pause when needed. Clearing the query restores the gallery and discards pending search results. The hosted updater signature and installer checksum passed. [Search behavior](docs/SEARCH_ACCEPTANCE.md#single-results-grid) |
| TASK-052 | First-letter search and parallel startup reads live in 0.1.13 | Photo tags, bookmarks and indexed matches share one grid. The first-page fetch overlaps trial verification on saved sign-in. The signed update and hosted installer passed verification. Live startup timing remains open. [Acceptance](docs/SEARCH_ACCEPTANCE.md#first-letter-matches-and-faster-reopening) |
| TASK-053 | Image previews during upload released in 0.1.14 | A Windows fixture displayed one image cover during upload and indexing, then displayed the published thumbnail. [Image preview behavior](docs/FILE_PREVIEWS.md#image-previews-during-upload) |
| TASK-054 | Automatic image tags released in 0.1.14 | The hosted migration passed validation of tag rules and owner-scoped access. Existing published photo evidence supplies tags and suggestions. [Automatic image tags](docs/PHOTO_SEARCH_BENCHMARK.md#automatic-image-tags) |
| TASK-055 | Encrypted library preview released in 0.1.14 | Remembered Windows sessions can browse the cached first page after access confirmation. The current library replaces it. Windows encryption and the delayed-refresh flow passed. [Encrypted library preview](docs/PUBLIC_TRIAL.md#encrypted-library-preview) |
| TASK-056 | Incremental first-page sync live in 0.1.15 | The hosted check returned zero item payloads for an unchanged refresh, one for the new or edited item and zero for deletion. The deleted fixture disappeared from sync and keyword search. [Incremental first-page sync](docs/PUBLIC_TRIAL.md#incremental-first-page-sync) |
| TASK-057 | Florence-2 caption upgrade live in 0.1.15 | The hosted worker published a searchable caption and embedding for the synthetic image. Supabase verified the pinned revision and the fixture produced a Cats tag suggestion. [Florence-2 caption upgrade](docs/PHOTO_SEARCH_BENCHMARK.md#florence-2-caption-upgrade) |

## Latest verification

Image OCR: 80 frontend checks, 20 isolated SQL groups, affected backend148 and
final patched-runtime45 focused checks pass (overlap, not additive). Ten generated
image cases, builds/installer identity and one hosted/native semantic flow pass.
Package scan reuse, patch evidence and remaining findings: IMAGE_OCR.md.

Windows startup: installed PE subsystem 2 and a normal GUI launch with zero owned
console processes verified; frontend/native/installer builds pass. No model calls.

Sign-in UI: 75 frontend checks, lint/format, frontend/native/installer builds and
installed binary identity pass. Native signed-out rendering and Gather window title
were inspected; no model/cloud operations were run. See UNIFIED_LIBRARY.md.

DOCX: 74 frontend checks, affected Linux run 112 checks, final corrective-image 23
parser checks and 13 SQL groups pass, with builds/lint/native bundling. Approved
migration/API update and native real import -> first-attempt ready -> cited
search/open passed with exactly two successful embeddings. Installed update
identity/shortcut checks pass. Counts overlap; [DOCX_IMPORT](docs/DOCX_IMPORT.md)
owns detailed evidence and limits.

Performance: 112 exact-image checks, twelve real-driver cases and 512 MiB/1 CPU
composition pass. Four approved generated-PDF imports used four real embeddings;
all reached ready on attempt 1 and reopened exactly. The 18 local operator HTTP/ack
checks and required frontend build pass. These check groups overlap. API 00005-gkw
is optimized, with unchanged resources/model/quotas. The first harness HTTP 202
failure is retained, with idempotent ack
recovery and no extra inference. Detailed paired timings: PROCESSING_SPEED.md.

Recovery follow-up:60 exact-image backend checks, eight SQL groups and68 frontend
checks/builds pass. Migration14/API update/startup boost were explicitly approved
and applied. One retained private PDF reached ready with two model calls, contents
unopened. Erroneous active Resume/stale-state controls are fixed; roughly68s
processing and 31s cold startup were observed in that earlier test. Later
profiling/connection improvements are covered by TASK-024 above.
See [PROCESSING_RECOVERY](docs/PROCESSING_RECOVERY.md).

PDF:82 affected backend checks, six SQL acceptance groups and64 frontend checks
completed; lint/format/typecheck/build pass. Approved migration13 and API update
are live. One bounded native PDF flow passed with two actual model requests;
cold-start failure and explicit recovery remain recorded. PDF_IMPORT.md owns
the detailed evidence. Clean-install QA remains separate and unverified.

Unified Library: 59 frontend checks, lint/format/typecheck/build and native build
pass. Rendered desktop/narrow review and live hosted sign-in/listing/opening pass;
no fresh embedding was submitted. Current artifacts/evidence: UNIFIED_LIBRARY.md.

Feature checkpoint `53cf9d8`: 123 affected backend checks and 48 frontend checks,
frontend build/lint/format passed. Live readiness exercised identity/deadline
paths with no embedding; a matching readiness GET logged HTTP200 after the client
deadline. See [MODEL_AVAILABILITY](docs/MODEL_AVAILABILITY.md) for boundaries.
Do not rerun benchmarks or recreate cleaned fixtures to refresh documentation.

Update this register and current acceptance here. Record a concise dated result
once in PROGRESS; archive detailed superseded journals instead of prepending
the same status into every document.
