# Progress journal

Current state is in [MEMORY](MEMORY.md); current tasks are in [TASKS](../TASKS.md).
This journal records concise dated evidence once, not replicated status prefixes.

## 24 December 2026 — Gather 0.1.15 hosted acceptance

Gather 0.1.15 serves all traffic through
`gather-library-pilot-trial-b5bfa760`. Both schema migrations are applied and
their ownership and worker grants were verified. The update feed and the
downloaded installer matched the signed candidate. GitHub Releases and
Packages published versions 0.1.14 and 0.1.15.

The approved synthetic pilot test received zero item payloads on an unchanged
refresh and one after adding or editing the fixture. Deletion removed it from
the manifest and keyword search with zero other item downloads. Supabase
confirmed the Florence model revision, caption, embedding and publication.
The test image was removed and the original pilot limit restored to two.
An earlier assertion expected the exact word `cartoon`. The retest verified
the generated description of two faces and the Cats suggestion. The disposable
signup attempt encountered a confirmation-email delivery error, so hosted
verification used the approved existing pilot account.

## 20 December 2026 — Florence-2 caption upgrade

Compared quantized Florence-2 with ViT-GPT2 on eleven public/synthetic
images. Native-resolution Florence recognized 18 of 18 expected concepts
against 12 of 18 for the existing model on the local PC. In the optimized
1-CPU/2-GiB Linux runtime, median caption time was 8.48 s and peak memory was
1,154 MiB. A targeted 12 s deadline retest recovered the timed-out invoice.
The lazy constructor and first cartoon caption passed. All 41 focused
worker tests, the image publication checks and frontend build passed.
The optional candidate and model migration await hosted rollout.

## 20 December 2026 — Incremental library sync

The isolated PostgreSQL suite verified stable revisions, change detection and
owner-scoped manifests that omit deleted sources. Backend checks verified that
an unchanged refresh skips enrichment and an edited source alone is hydrated.
The Windows fixture received three items initially, zero on an unchanged
refresh and one after an edit plus deletion. The removed item disappeared from
the Gallery and search. All 126 desktop and 36 focused backend tests, native
build and lint passed. Hosted migration and rollout are pending.

## 17 December 2026 — Gather 0.1.14 rollout

Applied the approved image-tag migration and checked its private grants,
row-level security, the authenticated tag route and the published photo
response. A synthetic caption and label produced one corroborated tag and one
suggestion. Revision `gather-library-pilot-trial-736b80f9` serves all traffic.
The live updater signature and downloaded Windows installer checksum match
the staged build.

## 17 December 2026 — Gather 0.1.14 reopening comparison

The signed Windows candidate ran three WebView reopen trials per mode with
the same simulated 1.4-second library response. Median time to a visible
image was 353 ms with the saved preview and 1,576 ms without it. The cached
run reached the current library at 1,564 ms. Network and credential responses
were simulated. This measures when the gallery becomes visible in the fixture.

## 17 December 2026 — Encrypted library preview

The Windows encryption test checked unreadable ciphertext, account isolation,
replacement, expiry and a damaged file. The desktop suite passed all 125
tests. It checked that cached cards stay hidden until online approval, appear
while the first page is pending, support local search, and disappear on access
denial or a fresh empty page. The Windows build and lint passed.

## 17 December 2026 — Automatic image tags

The isolated PostgreSQL check verified tags and suggestions after publication,
owner-only reads and changes, persistent removal, the tag limit and cleanup.
All 123 desktop tests and 18 focused worker tests passed. The rebuilt Windows
app displayed tags and suggestions and preserved a removal after refresh with
synthetic responses. No live data or model requests were used.

## 17 December 2026 — Image previews during upload

The Windows fixture decoded the local Gallery cover 18 ms after Save in one
run with a delayed upload response. The cover stayed visible during simulated
indexing and the published thumbnail took over on the same card. The fixture
made zero cloud requests. All 122 frontend tests, lint, the frontend build
and the Windows rebuild passed.

## 13 December 2026 — Gather 0.1.13 rollout

Revision `gather-library-pilot-trial-8bb2137b` serves all traffic. The live
updater signature and downloaded installer checksum match the Windows build
and GitHub Release. The packaged executable passed the synthetic first-letter,
indexed merge and clear-during-search checks. The release changed the Windows
bundle. Hosted startup timing remains unmeasured.

## 13 December 2026 — First-letter matches and startup overlap

All 121 frontend tests, lint and both frontend and connected Windows builds
passed. In one isolated Windows fixture, first-letter results rendered in
1.6 ms. The photo and bookmark appeared together, a later keyword response
joined an existing local match, and clearing discarded a pending response.
The remembered sign-in tests verified overlapping first-page and access reads
and kept the gallery hidden for an expired trial. Hosted startup timing is
unmeasured. No cloud or model requests were made by the search fixture.

## 13 December 2026 — Gather 0.1.12 rollout

Cloud Run revision `gather-library-pilot-trial-5bba16f9` serves all traffic.
The public updater signature and downloaded installer checksum match the
Windows build. GitHub Releases has the same installer and signature. This
release changed the Windows bundle and used zero hosted model requests. No
database or Cloud Run runtime settings changed.

## 13 December 2026 — Live search and gallery restoration

The Windows candidate shows matches as the user types and looks up indexed
matches after a pause when needed. Clearing the input restores the gallery
and cancels the old search. The Back to everything button was removed.
The 120 frontend tests, lint and Windows build passed. A native fixture
confirmed automatic keyword results, immediate restoration during a pending
lookup and no late results or automatic semantic requests.

## 13 December 2026 — Single search results grid

The Windows candidate shows only matches during an active query and
deduplicates them by source ID. The tagged-photo fixture returned one tile
while typing and after submission, skipped search requests and restored
both saved tiles after clearing. The 118 frontend tests, lint and the
connected Windows build passed.

## 9 December 2026 — Gather 0.1.11 rollout

Applied the item annotation migration and verified restricted table access,
anonymous RPC denial and the publication trigger. Three existing versions
received summaries. Revision `gather-library-pilot-trial-0a4c7635` serves
100% of traffic. The live update signature and installer hash match the
verified build. The Windows app opened a previously saved test bookmark
and displayed its summary and Notes field using the live Library API.
The app found the same bookmark as the operator typed words from its note.
The hosted check used existing data.

## 9 December 2026 — Searchable item summaries and notes

Added exact-version summaries and editable private notes to item details.
The database checks verified publication, ownership, note conflicts and
clearing, keyword matches and cleanup. The 117 frontend and 26 backend tests,
lint, and Windows build passed. An isolated Windows check saved a note and
found the item by its summary or note with zero search requests. Renders
at 1,280 and 640 pixels are under `output/item-annotations/`.
The migration and desktop change remain local.

## 9 December 2026 — Minimal Library gallery

Replaced dense cards with image-led tiles and moved actions and metadata into
item details. The recovery preview remains open through its status refresh.
The 115 frontend tests, lint and native Windows build passed. Synthetic
Windows renders at 1,600 and 640 pixels confirmed one action per tile and
on-demand snapshot reading. Screenshots are under `output/minimal-gallery/`.
The gallery is a local candidate.

## 9 December 2026 — Gather 0.1.10 live verification

Reverified the 5 December rollout at 100% traffic on Mumbai revision
`gather-library-pilot-trial-a53d6298` and checked the 0.1.10 update feed
against the signed installer receipt. The bookmark enrichment migration's
read and admission grants were checked before activation.
In the updated Windows app a public example page reached ready, showed a
generated summary and suggested tags, accepted a suggested tag, and opened
its full saved snapshot from the compact preview. Removed the generated
test bookmark and verified pilot A's original two-slot limit and two sources.

## 5 December 2026 — Compact Library previews

Added published thumbnails to saved and matching-version search cards.
Shortened card excerpts and put the full bookmark snapshot behind an
explicit read action. The 115 frontend tests, lint and connected Windows
build passed. The isolated Windows fixture at 1,280 and 640 pixels confirmed
an 80 × 68 thumbnail, no overflow, zero preview requests and one full snapshot
request on open. No hosted changes or calls were needed for verification.

## 5 December 2026 — Link summaries and reusable tags

Added extractive summaries and ranked tag suggestions from the exact saved
page text or captured public caption. The detail panel can accept suggestions
and autocomplete a custom label from the loaded Library. The isolated SQL
listing checks confirmed owner access, publication gating, unchanged replay
content and deletion. The 25 backend tests, 113 frontend tests, lint and
native Windows build passed. No hosted schema or traffic change was made.

## 4 December 2026 — Gather 0.1.9 live rollout

Applied the photo-description migration and activated Mumbai API revision
`gather-library-pilot-trial-52b884e6` on the existing resource limits. Matched
the live update manifest and installer digest to the signed candidate.
Chrome's real extension worker sent a public JPEG and a test bookmark through
the native app to the live API. Both reached ready. Gather's Windows search
returned the photo for a paraphrase and identified the generated description
as evidence. Both temporary source trees were removed. The database confirmed
two original sources and the restored two-slot limit on pilot A. The native
build and 112 frontend tests passed. The combined caption and label image
used 911 MiB peak in one local 2 GiB fixture. Edge and live text capture were
not exercised.

## 4 December 2026 — Browser capture for Windows

Built the Chrome and Edge capture extension and Windows bridge for tabs,
selections and public PNG/JPEG images. The native build and 112 frontend tests
passed. The isolated Windows fixture used the extension handlers, actual
native host and a synthetic Library to check consecutive bookmark and text
saves, acknowledgement, the concurrent request gate, private image
destination rejection and sign-out. The fixture made no hosted requests or
model calls. Installation in a regular browser profile and hosted capture
remain unverified.

## 4 December 2026 — Searchable photo descriptions

Implemented an opt-in CPU captioner, idempotent private staging, metered
optional embeddings and separate caption evidence in preview search. The
real local four-photo check returned the expected pair for three phrasings.
The unrelated query was empty and one dog paraphrase missed. SQL ownership,
publication and cleanup, frontend and native build checks passed. Deployment
and existing-photo reprocessing were not performed.

## 2 December 2026 — Photo pair search

Reproduced the pair-label miss locally. Calibrated the existing label
without replacing model weights, added numeric pair aliases, and kept
matching photo queries on the desktop. Validated the supplied photo, a
separate two-person reference, a single-person portrait and existing
comparison fixtures. Published the checked Windows installer and backend as
Gather 0.1.8 after confirming no active or staged photo jobs. An older
Windows build offered the signed update. Existing photos were not reprocessed.

## 2 December 2026 — Compact import, tags and video details

Replaced import previews and the consent checkbox with an explicit Save and
short cloud disclosure. The library uses compact progress indicators and
keeps interrupted-save recovery. Added a shared item detail view with
editable private tags and public caption, creator and hashtag extraction for
supported video links. Checked the Windows views with fixtures and verified
tag ownership in the isolated database. The candidate migration and signed
installer were published on the existing Gather service. The signed download
and older-client update notice passed. The hosted API verified test-tag save,
fresh listing and removal. The isolated live Windows test did not complete
sign-in and listing within its deadline. Real platform metadata remains unverified.

## 2 December 2026 — Public bookmark snapshots

Shipped bookmark save, search and page snapshots in Gather 0.1.6. The
hosted test used Gather’s own public page and reached Ready on attempt one
in about 71 seconds, including model startup. The Windows app found a word
from the page text as the operator typed and opened the saved snapshot.
Gather 0.1.4 still listed the bookmark and offered the signed update.
Passed 106 frontend and 66 backend checks, native capture checks and the
isolated SQL publication and ownership checks. Live evidence is under
`output/public-trial/bookmark-rollout/`.

## 2 December 2026 — Private saved links

Added a gated Library flow for owner-scoped URL, title and notes. Search
matches loaded bookmark fields without inference. Saving uses the existing
source quota and idempotent receipts. Explicit opening uses the browser.
The local frontend, backend, Windows build and isolated ownership tests
passed. The bookmark migration is prepared locally, and the live 0.1.4
revision contains only the sign-in update.

## 2 December 2026 — Windows sign-in restoration

Built the 0.1.4 installer with opt-in remembered sign-in. Passed 104
frontend checks, the Windows Credential Manager round-trip and sign-out
fence test, the desktop build and the updater signature check. The local
relaunch scenario used synthetic Auth responses. An isolated Windows build
then passed live sign-in, process relaunch, sign-out and signed-out
relaunch. Published the installer and verified update discovery and the
downloaded artifact's signature. No device reboot was performed.

## 1 December 2026 — Photo processing timing correction

Hosted timing logs showed an accepted photo stopping before visual inference.
The photo indexing stage was missing from the worker timing allowlist.
Reproduced the failure through the timed worker and verified the correction
with all 16 ingestion checks, a frontend build, and two text-free fixtures
using real local OCR and visual indexing with a fixture repository. The
approved correction now serves all traffic. A generated PNG reached Ready
on attempt one in 23.12 seconds as observed by the API check. Its red car
label, thumbnail and byte-exact original were verified. The text embedding
service was not called. The generated file is available in pilot A for
inspection.

## 30 November 2026 — Gather 0.1.3 photo search

Enabled text-free photo imports and visual label typeahead on the existing
Gather service. The packaged one-CPU worker peaked at 490 MiB and labeled
both car fixtures. Passed 101 desktop checks, 16 worker checks, and the
isolated visual publication, ownership and cleanup checks. Verified the
hosted schema and signed installer with zero hosted model requests. Live
photo import and wider label coverage remain open.
[Runtime and rollout evidence](PHOTO_SEARCH_BENCHMARK.md#library-integration)

## 30 November 2026 — Gather 0.1.2 publication

Activated the hosted document typeahead migration and confirmed all three
eligible versions were indexed under row-level security. Published the
signed Windows installer on the existing service. Verified the live feed,
installer digest and signature, and **Update now** in an isolated 0.1.1
window.

## 29 November 2026 — Document search as you type

Added bounded document term indexing and Library prefix matching for PDF,
DOCX, TXT and Markdown. Passed 101 desktop tests, 21 backend tests, and
the isolated keyword and document publication checks. The native WebView2
fixture measured 1.6 ms p95 across 30 keystrokes with zero requests while
typing. [Timing evidence](SEARCH_LATENCY.md#document-search-as-you-type)

## 29 November 2026 — Visual photo labels and thumbnails

Wired the opt-in visual worker, versioned photo metadata, and Library
prefix search. Passed 100 desktop tests, 58 worker/API tests, 24
database notices, and both Windows builds. A native WebView2 fixture
measured 2.5 ms p95 to thumbnail load and zero requests while typing.
[Library integration](PHOTO_SEARCH_BENCHMARK.md#library-integration)

## 29 November 2026 — Photo search benchmark

Verified the pinned SigLIP 2 checkpoint and benchmarked it on 15 images.
Measured an 85 ms warm CPU search p95 and 0.002 ms saved-label lookup p95.
The confidence sweep exposed missed labels at the initial cutoff. Photo
import and desktop thumbnail latency still require integration checks.
[Benchmark results](PHOTO_SEARCH_BENCHMARK.md)

## 28 November 2026 — Signup toast and Windows updater

Built Gather 0.1.1 with the verification toast above sign-in and a Windows
update action backed by Tauri signature verification. Passed 99 desktop
tests and 19 packaged API checks. Verified the installer signature and
confirmed that changing one byte caused verification to fail. The bundled
update feed matched the installer. Published 0.1.1 on Gather’s existing
service and verified the live version, signature, and downloaded installer.
The first live in-app upgrade can be tested when a newer version is published.

## 28 November 2026 — Recruiter performance

Published the Windows installer and the API revision for keyword previews,
original revalidation, earlier progress checks and bounded concurrent reads.
Passed 96 desktop tests, 131 packaged backend tests, and 36 isolated SQL
checks. Compared the same synthetic PDF before and after release, confirmed
read and ownership behavior, and removed both test PDFs. Automatic review
blocked account cleanup. [Performance evidence](SEARCH_LATENCY.md#recruiter-performance-candidate)

## 28 November 2026: password recovery

Published the Windows installer and the hosted recovery form. One disposable
account received the reset email, changed its password, could no longer sign
in with its old password and signed in with the new one. Supabase rejected a
second use of the reset token. Removed the disposable account after verification.

## 28 November 2026: 24-hour trial and operator extensions

Published the updated installer. One hosted synthetic account lost Library
and direct Data API access after expiry, requested an extension and regained
access after the operator approved it. The hosted check used zero model calls.
Frontend tests, the Windows build and the isolated database checks passed.
See [public trial](PUBLIC_TRIAL.md#24-hour-access-and-extensions).

## 28 November 2026: public 18+ recruiter trial

Applied the trial quota, signup and recovery migrations, set up confirmed-email
signup and published the Windows installer. The hosted test caught residual
birth-date fields in Auth profiles and email identities. Paused signup, removed
those fields from the two generated accounts and verified the metadata rules before
reopening. A large original also exposed a parser pipe timeout. Deployed the
tested correction and verified the generated PDF lifecycle, account isolation,
two model attempts and cleanup. See [public trial](PUBLIC_TRIAL.md).

## 17 November 2026: automatic retry within the pilot limit

Added database-directed retry scheduling, exact attempt/lease recovery and
processing-health labels. The user retained three total attempts. After the
approved rollout, the older synthetic job reached ready on attempt three and
passed real search with two model calls total. Focused backend, frontend and
disposable SQL checks and Windows builds passed. See [automatic retries](AUTOMATIC_RETRIES.md).

## 17 November 2026: instant card previews and exact originals

Added bounded listing excerpts, a short preview on card click and explicit
original opening via the Windows default app. Passed 84 frontend, 51 backend
and 31 SQL checks. Applied the approved migration and API rollout. The live
Markdown preview made zero requests, and one original fetch opened a
byte-matching copy in VS Code. Updated the Gather shortcut. See [file previews](FILE_PREVIEWS.md).

## 17 November 2026: unrelated search candidate rejection

Added content-term corroboration for weaker semantic hits in both hybrid
routes. With pinned local vectors the previously failing turtle query returns
empty. All 64 saved answerable outcomes, 107 backend checks and the web build
passed. Deployed the reviewed image and verified both live Windows queries.
The turtle search returned empty, and the Orchard paraphrase returned its
synthetic note. Cloud logs confirmed two embeddings. See [search relevance](SEARCH_RELEVANCE.md).

## 17 November 2026: native search acceptance

Rebuilt the Windows pilot and passed 99 backend, 83 frontend and 41 isolated
database checks. The hosted native NLP preview, exact Open, same-ID import
recovery and physical cleanup passed. The cached result disappeared after
deletion and the approved temporary slot was restored. The live absent-topic
check returned one unrelated note and remains a release gate. See
[native search acceptance](SEARCH_ACCEPTANCE.md).

## 16 November 2026: hosted compact search and connection reuse

Applied the owned compact-preview RPC, verified authenticated access and rolled
out two revisions of the same tested image for comparison. All 16 synthetic
searches and exact-version Open passed. Confirmed four model requests total.
Cached median improved from 4.17 s to 2.52 s. The optimized revision serves all
traffic. The live targets and cold-sample limits are in [search latency](SEARCH_LATENCY.md).

## Search latency measurement and connection reuse

Added opt-in, content-free backend stage timings and local desktop timings.
In 15 measured loopback samples per mode, one scoped connection replaced three
connections for the same three requests and the median fell from 730 ms to
242 ms. 75 backend and 83 frontend tests, typecheck, lint and web/native builds
passed. Hosted timings are pending. See [search latency](SEARCH_LATENCY.md).

## Compact search responses

Packaged the opt-in API route and rebuilt Windows. Verified 84 backend tests in
the candidate image, 45 isolated SQL checks covering rankings and format
citations, 83 frontend tests, lint and both builds. The compact path skips
full-document reads and combines the two ranking requests. Hosted activation
and timing remain pending. See [compact search responses](SEARCH_PREVIEWS.md).

## Compact search cards

Implemented the first search experience milestone. A long PDF preview shows one
bounded excerpt and an explicit Open button. Agent Desktop confirmed normal
and narrow layouts in an isolated synthetic preview and verified opening at
page 2. The rebuilt Windows candidate also reached sign-in. All 82 frontend
tests, lint and builds passed. Measurements of search latency are still pending.

## 15 November 2026: recruiter trial model quotas

Added opt-in PostgreSQL metering for search and indexing, with a daily account
limit and monthly service limit. Verified 82 backend tests, 13 disposable SQL
checks including concurrent reservations, 82 frontend tests, and web and Windows
builds. Trial activation and representative file acceptance remain open.
Details in [trial model quotas](TRIAL_MODEL_USAGE.md).

## 5 November 2026: hybrid/startup search follow-up

Prepared owned full-text keyword retrieval with RRF beside the unchanged semantic
gate, plus the existing60s readiness gate before one15s embedding. Search-only
API/client envelopes90s/95s and visible pending status are built. Local synthetic
verification:88 exact-image backend checks,15 SQL groups,81 frontend checks,
lint/web/native builds pass. Fixed two SQL fixture errors and an outdated identity
mock; production guards unchanged. Approved migration17/image2ad87ce8 deployed
in API00013-7zd; installed rebuild verified. Cold `cedar`42.52s and warm descriptive
12.31s both returned only the cited OCR note. Two readiness GETs precede two
successful embeddings; no replay or document mutation. See HYBRID_SEARCH.md.

## 4–5 November 2026: single fresh authentication per search

Added bearer/origin/thread-bound Auth response reuse only inside PilotSession's
search context, cleared on every exit. Private guards and all database reads
stay fresh.101 focused checks pass across the packaged run and corrected
temporary-output harness case; frontend build passes. Restricted Windows
loopback was isolated to the runner; host check passed. Stale test-only recovery
route/context fixtures were updated without changing assertions or production SQL.
With approval, deployed API00012-x89 unchanged at CPU1/2GiB/min0/max1 and INR500,
retaining cache/secrets/IAM/model/schema. Same cached fictional query with saved
real Qwen vector:10.25s ->7.84s, both200/hit, zero new inference. This is one
Auth/HTTP pair, not search-quality or general latency evidence. See SEARCH_AUTH_SCOPE.md.

## 4 November 2026: encrypted Upstash cache and selected native hit proof

Built owner/model/prompt-scoped HMAC keys, AES-GCM vectors, expiry, bounded
transport/fallback and fixed diagnostics; Auth/owned reads remain fresh.49 focused
checks, frontend/native/installer builds, installed identity and disclosure pass.
User created Free Mumbai Redis and entered the token through DPAPI setup. Approved
two named runtime-readable secrets/API00010-d2g, retaining resource/model/schema.
Initial .5s cache deadline timed out; normal search worked but did not cache.
CPU1 reproduction isolated helper startup/headroom. With separate approval,
deployed corrected API00011-vn4 at1s Redis deadline. Real miss/store/hit passed:
13.87s/10.11s one HTTP pair, one corrected embedding plus initial fallback1.
Repeat made no model call; Cedar/citations retained, resume excluded. No files
changed; Upstash Free/INR500/CPU1/2GiB/min0/max1 unchanged. Approval usage-limit
review failed once and later passed normally. Evidence/limits: QUERY_EMBEDDING_CACHE.md.

## 4 November 2026: relevance gate for weak secondary matches

Added pinned-space floor/near-best filtering before source reads, preserving rank,
citations and existing authorization/cancellation. Cached real-vector replay kept
all expected sources in 64 answerable cases with no context regressions; ten
topic-adjacent absent cases remain unresolved. Thirty-five focused checks pass
locally/in the packaged image; frontend build passes. No new inference, schema,
packages or native assets during local verification. With specific approval, then
deployed API00009-mxp unchanged at CPU1/2GiB/min0/max1 and used one real native
search: Cedar image retained, resume excluded. First readiness GET timed out;
second passed before the single embedding. Files/settings unchanged. See SEARCH_RELEVANCE.md.

## 4 November 2026: private image OCR rollout and native acceptance

Added bounded PNG/JPEG English OCR through fixed Tesseract C API/Pillow, private
typed staging, image/text hashes, region citations and exact owned original opening.
Reused jobs, publication, deletion and Qwen text vectors. With explicit approval,
applied migration16 and deployed API revision00008-t86 at CPU1/2GiB/min0/max1;
updated the existing D: installer. Removed only the approved generated DOCX source.
Generated PNG Save -> automatic ready -> semantic search -> original/OCR reader
passed with two real embeddings and no explicit recovery. Cold dispatch44.99s,
parse0.77s; not general latency/accuracy evidence. Generated image retained.

Checks: frontend80, SQL20 groups, affected backend148 before security overlay,
final focused OCR/auth45, ten real generated-image cases, frontend/native/installer
builds, format and installed binary identity passed. Groups overlap. Patched
pyasn1/setuptools and removed32 unused OS packages. Reused the completed raw scan
with exact inventory delta after stopping a RAM-heavy repeat scan during indexing;
remaining findings unsuppressed. Native controls required the direct Windows skill;
browser origin restriction stayed intact. See IMAGE_OCR.md and output/ocr-pilot/.

## 4 November 2026: remove the attached Windows console

The installed debug binary used console subsystem 3 and owned a conhost child.
Set every Windows build to GUI mode, retaining non-Windows behavior. Rebuilt
frontend/native/installer, updated the existing D: installation and verified
subsystem 2, exact bundle identity and zero console/shell descendants after launch.
The old Gather/console exited normally; unrelated terminals stayed untouched.
Rustfmt is absent in the installed toolchain; no component was installed. No
frontend logic changed or model/cloud calls were made. Evidence: output/console-startup/.

## 4 November 2026: focused sign-in and window-title fix

Signed-out Library controls no longer render; authentication reveals the workspace
and logout removes it. Moved private-testing scope into settings and changed the
native title to Gather without changing installer identity. All 75 frontend checks,
lint/format and frontend/native/installer builds passed. Updated the existing D:
installation, verified exact NSIS marker-only byte differences and inspected the
normal native sign-in screen. Minimum-size visual QA was not established by the
resize attempt. NSIS error623 in the restricted runner resolved with the existing
host packager; no system/dependency change. No model calls or cloud changes.
Safe artifacts/previous binaries: output/signin-ui/. Kept the checkpoint local.

## 2–3 November 2026: bounded DOCX import and native/cloud acceptance

Implemented standard-library ZIP/XML main-body extraction with expansion/node/
depth limits, active/ambiguous-content rejection and paragraph provenance. PDF
and DOCX share the existing resource-bounded parser slot and staging validator;
jobs, hashes, leases, ownership, atomic publication and cleanup remain the same
pipeline. Added server capability gating and same-Library Word review/filter/
reader controls. No packages, models or larger limits were introduced.

Verification: affected Linux run 112 checks, refreshed DOCX subset, final exact
image 22 parser checks and 512 MiB/1 CPU tokenizer composition passed. Isolated
SQL 13 groups include DOCX and PDF compatibility. Frontend 74 tests, lint/typecheck/
build and native/installer builds passed. Groups overlap; do not sum as unique.
SQL fixture privilege/expiry setup, PowerShell framing/date-query and local edit
issues were corrected without weakening production guards or replaying inference.

After explicit approval, migration 15 committed and seven hosted permission checks
passed. Uploaded image 9fe1d130… and deployed only Gather API revision 00006-g5r,
retaining resources/scaling/speed flags, model service, identities and secrets.
User approved removal of the generated hosted PDF fixture; the app confirmed its
cleanup. Personal PDF/A's sources were unchanged. Native DOCX selection/review/
Save reached ready on attempt 1. One real query returned paragraphs 1/2; exact
saved reading passed. Cloud logs confirm two successful embeddings, document and
query, without replay. The generated DOCX remains available for inspection.

Promoted the verified native build, preserved prior artifacts and updated the
existing D: installation via NSIS /UPDATE with byte/marker verification and the
normal shortcut preserved. A standard-producer fixture then exposed a valid
style part above 256 KiB. The user approved a 512 KiB per-part cap with the
1 MiB total unchanged. Final image 95bb6106... passed 23 parser checks and the
bounded standard-producer/tokenizer check; deployed as 00007-x4t with no further
model calls or native rebuild. Evidence: output/docx-compatibility/.
Evidence and limits: DOCX_IMPORT.md and ignored
output/docx-pilot/. Clean-Windows, signing and broad Office compatibility remain
open; no GitHub push or protected workload change was made.

## 2 November 2026: current-PC Windows installer lifecycle

The user chose their existing Windows PC after no separate Sandbox/VM was found.
Installed the exact unsigned private installer in a separate D: test directory.
Verified executable identity, per-user registration and two shortcut targets.
Launched with only System32 on child PATH; real pilot A listing and synthetic
Markdown opening passed. Uninstall returned zero and removed the executable,
registration and shortcuts. Reinstall returned zero; launching its shortcut,
real pilot B listing and generated two-page PDF opening passed. Memory-only
sign-in reset as expected. No cloud document mutation, model calls, deployments,
protected workload changes or OS security bypass occurred.

Initial raw executable hash check stopped: exactly three bytes were Tauri's
documented UNK -> NSS bundle marker. All other bytes match the pinned source.
Added a bounded read-only verifier; seven synthetic checks and the required
frontend build pass. Receipts/install products are under output/windows-install-qa/.
Windows installation/runtime evidence is distinct from those synthetic checks.
Clean-machine, missing-WebView2, upgrade, offline/scaling and signing gates remain
open. Exact hashes/procedure: WINDOWS_INSTALL_QA.md.

## 1 November 2026: measured ingestion performance

Implemented content-free stage/DB timings, worker-only framed helper reuse with
transaction reset and two-helper eviction, and early bounded readiness preparation.
The exact image passed 112 checks. Twelve real restricted-driver cases, Linux
tokenizer/PDF and two-helper composition under 512 MiB/1 CPU pass. Frontend build passes;
native inputs stayed unchanged. Read-only hosted pooler compatibility passed.

User approved image 2c557d18… and two Gather-only API revisions: timing baseline
00004-9kb, optimized 00005-gkw. Four replacements of only the generated PDF used
four successful embeddings, all attempt 1 with exact opening. Paired warm worker
times 39–41s -> 18–19s; observed ready 61s -> 33–35s; in-job connections 12 -> 2.
No cold start was observed during those processing windows. Personal files,
model settings, quotas, other projects/containers and GitHub stayed untouched.

The local harness initially rejected the correct HTTP 202 import response after
the server had accepted it. Preserved that failure/request ID, added explicit 202
client handling and 18 HTTP/operator regressions, then recovered the same ack
without extra inference. Its client wall time is unavailable; server timing is
retained. Full evidence and caveats: PROCESSING_SPEED.md and ignored
output/processing-speed/. Cold/larger-file performance remains unproven.

## 1 November 2026: recovery controls and startup follow-up

Fixed active-job Resume visibility using owner-scoped SQL metadata wrappers and
refresh-on-refusal. Reconnect recovery restores bounded status watching. Kept the
same retry/inference limits and spaced readiness checks within60s. Sixty checks
pass in the exact API image, eight SQL groups and68 frontend checks pass; native
build/lint/format and rendered ready-state review pass. Approved migration14 and
API revision00003-dpb are live; startup-only boost is enabled on model00002-jpv.
One existing private PDF reached ready with two model calls; no content preview,
search, duplicate import or deletion. Earlier cold failure is retained. Startup
sample30.92s and overall recovery~68s do not prove a speedup; stage profiling is
next. Evidence/limits: PROCESSING_RECOVERY.md and ignored output/recovery-fix/.

## 31 October 2026: private native-text PDF flow

Extended the existing import/jobs/publication/search pipeline with pinned pypdf
extraction in a bounded Linux child, immutable original identity, separate text
hashes and numbered page provenance. Capability-gated selection and page reader
preserve the unified Library. Applied approved migration13 and API revision
00002-f55, image72ce93fd…, retaining service sizes, IAM, secrets and scale-to-zero.

Completed82 affected backend checks across scoped runs (one receipt test needed
its private tmpfs), six SQL acceptance groups,64 frontend checks, build/lint/format
and native build. Limited-parser/tokenizer composition passed under512MiB without
inference. The generated two-page PDF saved under pilot B; initial readiness429
left it queued, then explicit recovery reached ready. One actual query returned
Pages1,2 and exact saved-text opening passed. Exactly two successful embedding
POSTs are logged. Fixed stale recovery-card attempt metadata with a regression;
reused the existing status response without extra reads or automatic retries.

Preserved B's PDF and A's retained sources. No other project/container changed,
no GitHub push, no public-upload/OCR or broad quality/security claim. See
PDF_IMPORT.md and ignored output/pdf-pilot/ evidence. Clean Windows install/
uninstall and signing remain open; WINDOWS_INSTALL_QA.md defines that acceptance.

## 31 October 2026: unified connected Library

Connected the existing authenticated workspace to one main Library and explicit
semantic search. Removed the Operator pilot route; the old component remains an
isolated regression harness. Added local file review in a secondary panel,
same-grid status updates, exact-version reading and confirmed deletion/pending
cleanup. Session/ownership/citation/resource contracts stay intact.

Implemented the user's mymind-inspired minimal dark composition with existing
licensed fonts, original SVG controls and no new dependencies. Updated stale
private processing/deletion notices. All59 frontend tests, lint, formatting,
frontend build/typecheck and native rebuild pass; design detector returned no
findings. Desktop/640 CSS-pixel review passed without horizontal overflow. Native
sign-in restored two existing owned sources and exact saved-text opening passed.
No new inference, cloud deploy,
schema change, protected-workload change or push. Details: UNIFIED_LIBRARY.md.

Portable and unsigned installer refreshed. NSIS first failed with Windows
DLL-loading623 in the isolated shell, then the same cached bundler passed in the
normal host context. Scoped contrast pairs pass AA thresholds; no blanket
accessibility or clean-install claim. Screenshots/receipt: output/unified-library/.

## 31 October 2026: automatic ingestion, cleanup and native/cloud pilot

Implemented durable new-import intent/dispatch, exact-attempt recovery, bounded
startup, shared-slot contention handling, safe failure reasons and status updates.
Fixed startup failures incorrectly becoming invalid-input errors; mapped recovery
through the real SessionClient allowlist. Added owned cleanup and durable pending
metadata. Migrations10/11/12 were tested, explicitly approved and installed.

Deployed the approved library API and two restricted Secret Manager values in
Gather/Mumbai; native-origin preflight204 and unauthenticated POST401 verified.
Built the private native executable and unsigned installer. A fresh selected
133-byte Markdown file reached ready on attempt1 in the native app, then custom
semantic search/open succeeded with exact citation0..133. App cleanup of the prior
approved fixture completed without SQL. Native metadata reload worked with both
localhost helpers stopped. Older unfinished work remained untouched.

Focused backend/HTTP checks, 54 frontend tests, typecheck/lint/format, cleanup
SQL11 and final Linux37 checks passed. Existing unchanged publication/quality
evidence was reused; no model benchmark. Filelock was patched and rescanned;
scanner-open zlib retains its exact verified backport. The initial native bundle
hit a running-file lock; isolated-copy packaging succeeded. Details, IDs, failures,
artifacts and clean-install/signing limits: [delivery record](PRIVATE_DESKTOP_DELIVERY.md).

## 27 October 2026: consolidate the private-pilot delivery path

Changed TASKS/RULES to group work into complete flows and move cloud readiness
from a coding prerequisite to the relevant hosted acceptance check. MEMORY points
to the next implementation; DECISIONS records the rationale. No application or
cloud behavior changed; automatic processing remains planned. `git diff --check`
and `scripts/desktop.ps1 build` passed (exit 0); production asset names remained
unchanged. No model, database, Docker, deployment or native rebuild was needed.

## 26 October 2026: file audit and focused context

Audited all 418 initially tracked files for role, literal/static-import references,
Python syntax and local Markdown/Obsidian links. No source, migration, fixture,
locked build input or notice was identified as safe to delete solely from
absence of a text reference. Oversized working journals were preserved in
dated history and replaced with current context. Root diagnostic/stale cache
cleanup is recoverable under ignored output/file-audit/recovery.
Measured results and checks: [FILE_AUDIT](FILE_AUDIT.md).

## Prior work and evidence

- [Full journal through feature checkpoint 53cf9d8](history/2026-10-26/PROGRESS-2026-10-26.md)
- [Model availability](MODEL_AVAILABILITY.md): 123 backend/48 frontend scoped
  checks and delayed readiness observations; no fresh embedding verification
- [Selected-file lifecycle](PRIVATE_TEXT_FILES.md): hosted path through approved cleanup
- [Saved library](SAVED_LIBRARY.md), [empty search](EMPTY_LIBRARY_SEARCH.md)

Future entries: record the change, actual checks and material limitations.
Archive superseded journal sections when this file becomes unwieldy; do not
erase failed cases or historical evidence.
