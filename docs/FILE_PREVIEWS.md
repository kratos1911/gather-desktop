# Library file previews and originals

Saved cards show two lines from a bounded excerpt included in the existing
paginated list. Search cards reuse their cited excerpt. Clicking either card
displays at most 240 characters already in memory. Opening that preview sends
zero HTTP requests and keeps the original, extracted text and model out of the
preview interaction. A replacement updates the card after it becomes the
published version. Unpublished items keep their processing state.

**Open original** fetches the exact owned version and verifies the returned
bytes against its SHA-256. The Windows client saves a uniquely named copy in
Downloads → Gather and launches the default app for its permitted file type.
The copy carries Windows' Internet zone marker. If a default viewer is
unavailable, Gather tells the user where to find the copy. The user manages
the local copy. **Read saved text** retains the existing in-app reader and
cited page, paragraph or OCR navigation.

The feature is configured with `GATHER_FILE_PREVIEWS=1` after applying
`202611170001_file_previews.sql`. Owned list pages and original reads use fresh
Auth and the same publication and deletion fences as the reader. Opening the
original takes one API request. The API calls Auth and then the original RPC.
The previous API continues to support the preview for existing search results
and the saved-text reader. That compatibility path uses its existing listing.

## Minimal Library gallery

Gather 0.1.11 shows a cover and title for each saved item or
search match. Published images reuse their existing version-matched thumbnails.
Items with no thumbnail use a type icon. Only items that need status feedback
show a small activity mark with an accessible description.

Select a tile to see excerpts, citations, dates, tags, processing status
and available actions. The detail stays open during recovery metadata refresh.
Opening item details uses the existing list or search data. Full originals
and snapshots still open on request.

## Image previews during upload

After **Save**, the Gallery renders a cover from the validated PNG or JPEG
already in memory. It shows the upload state while the request is pending.
Once the server confirms the save, the cover stays visible during indexing.
The published thumbnail takes over when the Library lists the matching version.
The existing upload validation, authorization and search publication checks
still determine what can be saved and searched.

An unconfirmed save keeps the existing retry action and request ID. The local
cover carries a source and version after acceptance and is dropped on deletion,
session change or when the source leaves the refreshed Library. At most eight
accepted image covers are retained in memory.

## Searchable summaries and notes

Gather 0.1.11 places a summary and an editable private note in item
details. A summary belongs to the exact published version. Documents use
extracts from saved text. Photos can reuse a generated description or
recognized text. Links use the saved page or public caption, when available.
An unprocessed or metadata-only item can still have a note.

The Library matches the loaded summary and note text as you type. Submitted
search can query the owner-scoped full-text index for items beyond the first
page before using the existing content search. Summary and note matches do
not require an embedding request. The original and snapshot readers remain
separate actions.

Notes belong to an item rather than a file version. Owners can save up to
2,048 characters, replace a note, or clear it. An edit checks the version of
the note the editor started with so concurrent changes do not silently
overwrite each other. Removing an item hides its matches immediately. Its
summary index entry is removed with the stored version during cleanup.

The hosted release uses `202612090001_item_annotations.sql` with
`GATHER_ITEM_ANNOTATIONS=1`. Existing published versions with readable
evidence get summaries through the migration.

## Compact browsing in 0.1.10

Saved cards and submitted search results show up to 144 characters on two
lines. Link cards prefer the saved summary, captured caption or snapshot
excerpt, then fall back to the owner's notes. Image cards use the existing
80 × 68 display slot for a real published thumbnail. The preview dialog
displays the thumbnail at its native scale and caps excerpts at 240
characters. The published version must match the card or search result before
its thumbnail can be used. These changes reuse data already loaded by the
Library and by search.

**Open original** still verifies the exact stored file. **Read snapshot**
opens the exact saved text for a published bookmark, including a captured
public caption. **Open link** goes to the original website. Opening the compact
preview itself makes no additional request. Local typeahead and submitted
hybrid search keep their existing paths.

The signed Windows update is available through the existing Gather installer
and update feed. In the live Windows check the compact card opened its preview
and **Read snapshot** displayed the saved example-page text.

## Verified rollout on 17 November 2026

The update passed 84 frontend, 51 backend and 31 disposable PostgreSQL checks.
The backend suite also passed in the candidate image. Frontend build, lint,
typecheck and the connected Windows build passed. Wide card and narrow preview
renderings were checked using synthetic data.

Applied the reviewed Supabase migration and verified each function grants
execute to authenticated callers and denies anonymous callers. Cloud Run
revision `gather-library-pilot-preview-8f81438c` serves 100% of Gather traffic.
The previous `gather-library-pilot-evidence-70aedd16` revision is the rollback
target. The desktop shortcut opens the verified Windows candidate.

On Windows, pilot A previewed the existing synthetic `automatic-pilot.md`.
The visible card and dialog used the listing excerpt. Cloud logs show zero
requests during the preview, one explicit original fetch, and zero embeddings.
The original API request took 3.44 seconds in this run. Windows opened the
133-byte copy in VS Code. Its SHA-256 matched the original fixture and its
Internet zone marker was present. Safe evidence is under `output/file-previews/`.
