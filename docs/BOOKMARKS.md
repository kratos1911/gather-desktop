# Links and bookmarks

Requested 28 September 2026. Gather saves private links and can index an
optional snapshot of a readable public HTTPS page.

## Save, search and open

The Library displays **Save link** when the authenticated API advertises the
bookmark feature. Enter a public HTTP(S) address and optional title and notes.
Gather saves a scoped source using the existing source quota and idempotent
request receipt. **Index readable page text** asks the Windows app to visit
the public site after the link has been saved. Gather extracts bounded text
from the returned page and submits it to the existing metered ingestion
queue as an immutable snapshot. Page-text failure leaves the saved link
available by title, address and notes.

The optional local API flag is `--bookmarks`; the hosted configuration flag
is `GATHER_BOOKMARKS=1`. Hosted snapshot indexing also requires
`GATHER_BOOKMARK_INDEXING=1`, automatic processing and retry, the metered
trial configuration, and both `202612020001_library_bookmarks.sql` and
`202612020002_bookmark_snapshots.sql`. Both flags default to off.

The Links filter and Library search use title, address, notes, and published
snapshot terms as local suggestions. Submitted search uses the existing
keyword and semantic pipeline for indexed snapshots. **Preview snapshot**
opens the saved text. **Open link** visits the saved address in the default
browser. Owner cleanup removes the bookmark and its published derivatives.

## Flow

Paste URL -> validate -> save private bookmark -> background enrichment ->
extract available text -> chunk/embed -> search -> open source or original page.
Optional user title/notes make inaccessible links useful. Results distinguish
user notes, metadata, article text and supported transcripts as evidence types.

The Library distinguishes a saved link, queued or failed processing, and
published page text. **Index page** can capture a saved link again if it
has no queued snapshot. Automatic retries apply to submitted processing
jobs under the existing three-attempt policy. Refreshing an already
published snapshot and editing its metadata remain future work.

## Techniques and coverage

30 September final selection: Crawl4AI for webpages, yt-dlp for supported video
metadata and available subtitles. See [[docs/knowledge/EXTRACTION_STACK]].
Agent Reach is optional; live integration remains pending. Extractors do not
replace Gather persistence, chunking or semantic search.

Implemented offline API: `extract_bookmark(url, html=None, notes="")` in
services/worker/bookmarks.py. HTML must be UTF-8 bytes, at most 64 KiB; nesting
is capped at 256 and notes at 8192 characters. Ten synthetic tests pass.
The heuristic prefers main/article text; body fallback can include boilerplate.
It removes selected non-content elements, not all advertising or CSS-hidden text.
Extracted strings must be rendered as text, never inserted as HTML. Paragraph
offsets refer to normalized extracted text, not the original HTML. Source hash
and parser version support future indexing; no passages are indexed yet.
The Windows capture path uses pinned DNS, direct HTTPS to approved IPv4
addresses, bounded response sizes and manual redirect validation. It
uses no browser credentials, cookies, scripts or subresources.

- URL parsing and conservative normalization for owner-scoped duplicate handling.
  Retain the original URL; do not indiscriminately strip queries/fragments.
- Metadata extraction for available title, description, site name and author.
  Missing fields remain missing; no AI-generated guesses.
- Article extraction separates readable text from navigation and advertising.
  Preserve headings/paragraph references; treat HTML as data, never executable UI.
- Existing chunking, embeddings and hybrid retrieval index the extracted text.
  Selected-source chat cites the actual saved evidence and its fetch time.

Blogs, gaming sites and other public pages share this path. Social/video links
such as Instagram URLs are saved even if only their URL or metadata is accessible.
Index captions/transcripts only when legitimately available through a supported
adapter, labelled with provenance. Video downloading, frame analysis and speech
transcription remain the separately scoped video/audio phase. A title alone does
not mean the video was understood. No login/paywall bypass or cookie harvesting.
Dynamic/private/blocked pages get honest unavailable or metadata-only states;
universal website parsing is not promised.

## Data and lifecycle

Use a common library-source identity for files and bookmarks during schema design.
Store owner/source ID/type, original and normalized URL, final fetched URL,
user title/notes, extracted metadata/text, fetch time, parser version, content
hash and processing status/error. Keep user-edited fields separate from extracted
ones. Never use a page's canonical URL to merge records automatically.

The current release stores one immutable snapshot per saved bookmark. The
reader shows when it was captured. Data API access is owner-scoped, and
deletion hides the link and published text immediately before cleanup.

## Security and privacy gates before network access

Authenticate and enforce quotas. Bound redirects, response/decompressed size,
timeouts and content types. Prevent server-side request forgery: reject local,
private, link-local, reserved and cloud-metadata destinations; recheck DNS and
every redirect, with connection/egress enforcement against DNS rebinding. A URL
regex alone is not sufficient. Accept public HTTP(S), never file/data/javascript
schemes or embedded credentials. No user-cookie/header forwarding or unvalidated
thumbnail/embedded-resource fetching. Avoid sensitive URL query strings in logs.

The dialog discloses that the destination is contacted from the user's
device and captured text is processed in the cloud. The request uses no
proxy or credentials, allows up to three page redirects, checks each
target's robots policy, and skips unsupported, blocked or opted-out pages.
Raw UTF-8 responses are capped at 512 KiB, with at most 16 KiB and the first
three passages retained for indexing. Only extracted text and provenance
are stored. This conservative fetch path can skip sites with complex robots
rules, redirects for robots files, IPv6-only hosting or content that requires
script execution. The previous Cloud Run fetch broker stays disconnected.

Use the site's terms and the existing copyright procedure for saved text.
This release does not add bulk crawling, a login bypass or video transcripts.

## Hosted verification

Gather 0.1.6 serves both bookmark flags on the existing API. Within
pilot A, the Windows app captured Gather's own public download page.
The hosted worker made the snapshot Ready on its first attempt.
The hosted keyword query for “eligibility” matched page text rather than
the supplied title or notes, and Open returned the exact published text.
The approved generated photo was removed to make room for this test.
The public installer checksum and updater signature were verified. The
0.1.4 build still listed the saved link and offered the update. The 0.1.6
build found that link from the typed prefix “eligib” and opened its snapshot.

## Tags and video link details

Gather 0.1.7 adds private custom tags through migration
`202612020003_source_tags.sql` and the `GATHER_SOURCE_TAGS=1` API flag.
Owners can add or remove tags from the item detail view. Suggestions come
from document terms, existing AI photo labels or source metadata. Signed-in
library suggestions include custom tags. The hosted API enables this flag.
The live API saved a test tag, returned it on a fresh library listing and
removed it while preserving the bookmark's original tag list.

For supported Instagram Reel and YouTube addresses, optional capture reads
public caption, creator and hashtag metadata. It ignores surrounding login
copy and checks site policy through the existing capture path. Inaccessible
pages can still be saved as links with notes and custom tags. This version
does not play, download or transcribe video, and does not generate new
caption summaries.

## Delivery tasks

TASK-016: synthetic URL/HTML processing contract; test metadata/article extraction,
source provenance, malformed/unsafe URLs, malicious HTML, missing fields,
unsupported/oversized content and fallback. No real fetch/account required.

TASK-017: save-link UI and private persistence, restricted fetcher, durable jobs,
semantic indexing and deletion. Chat is deferred. Test two-user isolation, redirected blocked
addresses, DNS rebinding, retries/restart, duplicates, refresh and disappearing
pages. Add bookmark evaluation in a new version; preserve frozen text-v1.

A separate backend-only HTTP transport passes controlled local tests.
Production containment, public URL coverage and durable passage publication
remain open before connecting it to the bookmark workflow.
See [fetch supervision](../services/worker/SUPERVISION.md).

## TASK-018 checkpoint

Offline passage preparation is implemented; see
[worker contract](../services/worker/BOOKMARK_PASSAGES.md). Seven tests cover
provenance and TF-IDF retrieval. Passages are not stored or semantically indexed;
Crawl4AI/yt-dlp output adapters are next. Earlier task descriptions above describe
the delivery plan, not additional live functionality.
