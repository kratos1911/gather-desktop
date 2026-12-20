# Gather

Find saved information by meaning, without remembering exact filenames.

Gather is a Windows knowledge library with a unified collection, cloud-powered
semantic search and citations back to the exact saved source.

**[Download Gather for Windows x64](https://github.com/kratos1911/gather-desktop/releases/latest).**
Gather 0.1.15 synchronizes changes to the first library page and reuses its
encrypted preview on remembered Windows sign-ins. Images show a local cover
during upload. Florence-2 produces new photo descriptions, which feed search
and tag suggestions alongside the existing visual labels and OCR. The app also
includes first-letter search, editable notes and private custom tags.

**Current implementation:** [`codex/durable-ingestion-jobs`](https://github.com/kratos1911/gather-desktop/tree/codex/durable-ingestion-jobs).
The default `main` branch is an earlier baseline; use the implementation branch
for the current source, setup scripts and linked documentation.

The [release archive](https://github.com/kratos1911/gather-desktop/releases)
contains the verified Windows installers and their updater signatures where
available. GitHub Packages also mirrors the installer bundles at
`ghcr.io/kratos1911/gather-desktop-installer`, tagged by version. Each bundle
contains the Windows installer and checksums under `/installer`.

## What works today

| Capability | Implemented and verified scope |
| --- | --- |
| One connected Library | Sign in, filter and restore your saved items, and optionally stay signed in using Windows credential storage. |
| TXT and Markdown | Save a UTF-8 file and process it automatically. |
| Native-text PDFs | Extract selectable text with page references; preserve the immutable original and exact saved version. |
| Word documents | Extract supported DOCX main-body text, including table-cell paragraphs, with paragraph citations. |
| Images | Search supported visual labels and generated descriptions, or find printed English text using OCR with cited regions. |
| Bookmarks | Save links and search available public page text, summaries, tags and private notes. |
| Search as you type | Show local matches immediately and add indexed matches after a pause when needed. Clearing the query restores the gallery. |
| Reliable processing | Durable jobs, idempotent submission, bounded claims/leases/retries, truthful states and explicit failure recovery. |
| Semantic search | Use matching pinned document/query embeddings, retrieve published passages and assemble bounded source context. |
| Repeated-query cache | Reuse encrypted, owner/model-scoped embeddings from Upstash while checking current authentication and documents. Selected native miss/hit verified. |
| Source-grounded reading | Open the exact owned published version; show text offsets, PDF pages or extracted DOCX paragraphs. |
| Deletion and cleanup | Hide deleted sources immediately, prevent stale publication and report physical cleanup as complete only after confirmation. |
| Windows delivery | Download the installer or update inside Gather. The updater verifies the release signature. |

The connected Windows build uses hosted services. End users do not need a local
API server, Python, Node.js or downloaded model weights. Windows Authenticode
signing and a separate clean-machine install check remain open.

## How it works

```mermaid
flowchart LR
    App[Windows app<br/>React + Tauri] -->|Verified user session| API[Library API<br/>Cloud Run]
    API <-->|Auth and owned source reads| DB[(Supabase<br/>Auth + PostgreSQL + pgvector)]
    API -->|Durable import job| Worker[Worker<br/>Validate, extract and chunk]
    Worker -->|Document embeddings| Model[Private CPU inference<br/>Qwen3-Embedding-0.6B]
    Model --> Worker
    Worker -->|Private staging and atomic publication| DB
    API -->|Query embeddings| Model
```

**Import → validate → save job → extract/chunk → embed → publish → search → open → delete.**

- The API and private model service run on Google Cloud Run in Mumbai. Supabase
  in Sydney currently holds authentication, originals, jobs, metadata and vectors.
- Document and query embeddings share a pinned model revision and 512-dimensional
  space. Model execution stays in the cloud.
- Only a complete, validated version becomes searchable. Replacement processing
  preserves the previous published version until the new version is ready.
- Ownership is enforced through verified sessions and database/API checks.
  The frontend receives neither privileged database credentials nor Google caller tokens.
- Cancelled, expired, deleted or superseded work cannot publish late results.
  Embedding requests are never automatically replayed after an uncertain failure.

See the [architecture](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/ARCHITECTURE.md), [publication contract](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/TEXT_PUBLICATION.md)
and [security boundaries](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/SECURITY.md) for details.

## Technology

| Layer | Current implementation |
| --- | --- |
| Desktop | Tauri 2 / Rust shell, React 19, TypeScript, Vite |
| API and processing | Python, ASGI, bounded background processing and disposable parser helpers |
| Authentication and storage | Supabase Auth, PostgreSQL and pgvector; private originals/staging |
| Query cache | Upstash Redis-compatible REST; application-encrypted vectors with expiry |
| Embeddings | Self-hosted Qwen/Qwen3-Embedding-0.6B, CPU inference, 512 dimensions |
| Hosting | Google Cloud Run and Artifact Registry |
| Verification | Vitest / Testing Library, Python unittest, isolated SQL acceptance checks and selected native/cloud flows |

R2 originals, additional formats and bookmark enrichment are planned rather than
the current deployed storage/import implementation.

## Progress and evidence

- **Image OCR:** generated PNG import reached ready automatically, semantic search
  found its cited text and the exact original opened in the Windows app. Two real
  embedding requests; approved API memory is now 2 GiB. See [OCR scope/evidence](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/IMAGE_OCR.md).

- **Connected Windows/cloud flow:** sign in → select/review/save → automatic
  ready → custom semantic search → exact saved text. Supported deletion/cleanup
  was also verified through the app.
- **DOCX milestone:** the generated test document reached ready on attempt 1.
  Search and paragraph-cited opening passed with exactly two real embedding
  requests: one document request and one query request. A subsequent compatibility
  correction accepted a standard-producer Word fixture without further inference.
- **Focused verification:** 74 frontend checks, an affected Linux backend run of
  112 checks, 23 final parser-image checks and 13 SQL acceptance groups passed
  for the DOCX milestone, alongside frontend/native/installer builds. Groups
  overlap and must not be added into one unique test count. Synthetic checks
  and live semantic evidence are distinguished in the linked notes.
- **Measured warm-path improvement:** in a four-run comparison on the same small
  generated PDF, worker time fell from approximately 39–41 seconds to 18–19
  seconds; observed ready time fell from about 61 seconds to 33–35 seconds.
  In-job database connections fell from 12 to 2. These are fixture measurements,
  not cold-start, large-document or p95 guarantees.

Detailed evidence: [DOCX](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/DOCX_IMPORT.md), [PDF](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PDF_IMPORT.md),
[private text files](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PRIVATE_TEXT_FILES.md), [processing performance](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PROCESSING_SPEED.md),
[Windows install QA](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/WINDOWS_INSTALL_QA.md) and [progress journal](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PROGRESS.md).

## Current limits and remaining work

- The 18+ recruiter trial starts a 24-hour window on the first verified sign-in.
  Account, storage and processing limits are described in the [trial guide](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PUBLIC_TRIAL.md).
- PDF extraction requires selectable text. PNG and JPEG support English OCR and
  visual search, with broader photo search quality still being evaluated.
- DOCX extraction covers supported main-body text and table-cell paragraphs.
  Page layouts, embedded images and legacy DOC are outside the current scope.
- Some sites only support saving the link because public metadata or readable
  text is unavailable. Search by meaning can be slower after a cloud cold start.

Current scope and release gates: [MEMORY](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/MEMORY.md), [TASKS](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/TASKS.md)
and [privacy/release audit](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PRIVACY_RELEASE_AUDIT.md).

## Run and develop

### Sample UI preview

From the repository root in PowerShell, with a supported Node.js runtime installed:

```powershell
git switch codex/durable-ingestion-jobs
.\scripts\desktop.ps1 install
.\scripts\desktop.ps1 preview
```

Open [localhost:1420](http://localhost:1420/). This default preview is sample-only;
it does not establish a live account, upload a document or run semantic inference.
Use the runtime helper rather than an outdated Node installation on PATH.

### Connected private build

The private Windows app uses the configured hosted API and existing allowed
accounts. A fresh clone does not include operator credentials, private configuration,
model caches or built installers, and does not automatically provision cloud services.
See [private desktop delivery](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PRIVATE_DESKTOP_DELIVERY.md) and
[hosted setup](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/HOSTED_SUPABASE_SETUP.md) before configuring a connected build.
Native development also needs the Tauri Windows prerequisites.

### Focused checks

```powershell
.\scripts\python.ps1 -m unittest tests.worker.test_docx_processing -q
.\scripts\desktop.ps1 test
.\scripts\desktop.ps1 build
```

Select checks appropriate to the change from the [test plan](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/TEST_PLAN.md).
Model benchmarks, isolated database tests and paid cloud operations are explicit
tasks, not prerequisites for every edit.

## Repository guide

- [Project hub / Obsidian navigation](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PROJECT_HUB.md)
- [Product requirements](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/PRD.md) and [current architecture](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/ARCHITECTURE.md)
- [Current state](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/MEMORY.md), [task register](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/TASKS.md) and [decisions](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/DECISIONS.md)
- [Working instructions](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/AGENTS.md) and [development workflow](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/RULES.md)
- [File retention policy](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/FILE_AUDIT.md) and [historical snapshots](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/docs/history/README.md)

Keep private documents, credentials, models and build outputs out of Git.
Historical prototypes in [legacy](https://github.com/kratos1911/gather-desktop/blob/codex/durable-ingestion-jobs/legacy/README.md) are not the current app and
must not be run against personal documents. Preserve dependency licences and provenance.
