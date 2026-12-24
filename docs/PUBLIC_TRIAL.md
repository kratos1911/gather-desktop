# Gather public Windows trial

The first recruiter trial uses worldwide public self-signup for adults aged
18 and over. Support and confirmation email use the approved
`kpanigrahi5602@gmail.com` address. The installer is an unsigned evaluation
build. Current-PC installation and executable identity were checked for the
earlier candidate. The published 18+ installer was verified by its downloaded
hash.

## Prepared limits

| Resource | Trial limit |
| --- | --- |
| Accounts, including registered unconfirmed accounts | 25 |
| Files per new account | 5 |
| PDF or DOCX original | 2 MiB |
| PNG/JPEG original | 1 MiB, existing one-megapixel limit |
| TXT/Markdown and extracted text | 64 KiB |
| Indexing | 16 passages per file, three processing attempts |
| Model usage | 30 daily attempts per account, 500 monthly attempts shared |
| Retained originals | 8 MiB per account, 64 MiB shared |

Original bytes also appear in processing storage. The byte allowances count
retained job originals, including old versions, and keep headroom for staged
copies and vectors. Cleanup releases storage. These are application bounds,
and infrastructure or email costs have their own provider accounting.

## Accounts and processing

The signup trigger validates the supplied date of birth in the Auth account
creation transaction and keeps a private eligibility record. Database triggers
strip the birth date from persisted Auth profiles and email identity records
on signup and subsequent metadata writes. Confirmed email and eligibility are required for
trial enrollment. Admission creates owned source capacity, and repeated
enrollment is idempotent. The next search independently verifies Auth and
membership. New worker owners must have a trial membership under their lease.

Public trial mode requires durable model metering, automatic recovery and file
previews. Quota denial pauses the same processing job until the UTC reset. A
quota resume keeps the current processing attempt, completed vectors and
publication guards. It cannot create a fourth attempt. Old manual and pilot
paths retain their configured limits.

The installed client supports email signup and sign-in. The confirmation link
returns to `/confirmed`; the user returns to Gather to sign in. The page clears
the URL fragment. Selected files go to the existing API and Supabase storage,
and the existing original-file flow opens verified bytes in Windows.

**Forgot password?** requests a transactional email through Supabase Auth.
The recovery template in `supabase/templates/recovery.html` links to
`/reset-password` with a one-use token in the URL fragment. The browser
clears the fragment and exchanges the token only when the user submits a new
password. The form sends the password directly to Supabase. Trial deadlines
and library access continue from the existing account. Publish the recovery route before
applying the template in Supabase Authentication → Emails → Reset password.

## 24-hour access and extensions

A verified first Library sign-in starts one 24-hour window. Existing
self-signup members receive 24 hours from migration rollout. The two operator
test accounts retain their access. After expiry, Gather hides the library
and offers **Request more access**. Users can sign in again to check whether
you have approved it. A new window lasts 24 hours from approval.

The server gates the Library API, direct Supabase Data API and original
storage reads. The Data API uses its [pre-request hook](https://supabase.com/docs/guides/api/securing-your-api#configure-a-pre-request-function).
The migration stops if a hook is already configured. Workers skip expired
accounts and cannot reserve new model calls for them. Trial expiry leaves
stored documents and quotas in place. Copies previously opened in Windows
remain on that computer.

Review pending extensions with the Gather project’s Supabase SQL Editor.

```sql
select u.email, m.owner_id, m.extension_requested_at
from gather_private.public_trial_members m
join auth.users u on u.id = m.owner_id
where m.extension_requested_at is not null
order by m.extension_requested_at;
```

To approve a request, copy the matching owner ID and exact displayed request
timestamp into this statement. A stale or repeated approval returns null.

```sql
select gather_private.approve_trial_extension(
  '<owner_id>'::uuid,
  '<extension_requested_at>'::timestamptz
);
```

Trial requests stay in the approval queue. Account help and account deletion
requests use the existing published email address.

## Packaging and release

```powershell
.\scripts\trial-desktop.ps1 -Action native -SupportEmail kpanigrahi5602@gmail.com
.\scripts\trial-desktop.ps1 -Action installer -SupportEmail kpanigrahi5602@gmail.com
```

The script verifies the native hash before packaging an isolated NSIS copy.
`output/public-trial/Gather-Setup.exe` and its digest are bundled in the API
image. Public trial mode serves the download page at `/` and the exact installer
at `/download/Gather-Setup.exe`. The normal app API still requires a session.
Gather 0.1.9 also bundles the unpacked Chrome and Edge capture extension and
registers the per-user native host. See [browser setup](BOOKMARKS.md#local-setup).

### Keep me signed in

The Windows desktop sign-in form offers **Keep me signed in on this device**,
off by default. Gather stores the Supabase renewal token in Windows Credential
Manager, scoped to the current Windows account, device and Gather build type.
Passwords and access tokens are never written to that store. The browser
preview does not offer session persistence.

At launch Gather exchanges the saved token with Supabase and verifies trial
access before displaying the library. Gather 0.1.13 starts the
independently authorized first-page request during that trial check. It
discards the page if trial access is denied and defers updater checks during
restoration. A token nearing expiry can renew before the next request.
Rotation only replaces the token currently stored, so a late
response cannot restore a cleared sign-in. An unavailable connection leaves the
saved token in place. **Sign out** clears the app's state and the Windows
credential for that build.

#### Encrypted library preview

The remembered Windows session keeps one encrypted page of gallery metadata
and local search terms. It includes filenames, thumbnails, tags, notes and
short previews. Windows Data Protection API protects the file for the current
Windows user. Gather checks the verified account and current remembered
credential before loading it. Preview reads expire after 24 hours.

The saved preview appears after the online account access check. Local
filtering and search work while the live list refreshes. Opening and editing
items wait for the current library. A successful refresh replaces the preview.
Access denial clears it. Sign-out removes both the local preview and the saved
credential. [Windows Data Protection API](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)

#### Incremental first-page sync

Gather 0.1.15 sends the current first-page item IDs and revision hashes
on reopening and refreshing. The server recomputes the ordered manifest for
the authorized owner. It loads full metadata, thumbnails and search terms
only for new or changed items. Unchanged items reuse their verified local
copies. Items absent from the current page are removed from the Gallery and
the local search index. The same manifest and page are saved in the encrypted
preview to support the next remembered sign-in.

The first page remains bounded to 20 items. Further pages use the existing
pagination contract. A missing cache requests all current first-page items.
Older servers and concurrent edits during metadata hydration can fall back to
a full first-page read. Every sync checks account access.

### Windows updates

Gather 0.1.1 is the first build with the updater. Earlier installations
need one manual upgrade. From 0.1.1 onward, the Windows app checks the
public update feed at startup and every 30 minutes while open. The user
selects **Update now** to download the installer, verify its signature,
replace Gather in its existing install folder, and restart. Installation
waits for active app work to finish.

For each distributed build, increase the version in
`apps/desktop/src-tauri/tauri.trial.conf.json`, then rebuild and package.
Ship `release.json`, `Gather-Setup.exe`, and `Gather-Setup.exe.sig` together.
Keep the same app identifier and updater public key across releases. The
installer signature uses the publisher key protected by Windows DPAPI
in `output/public-trial/update-signing`. Prepare a secure recovery copy
before changing publisher machines.

### Cloud release

Apply `202611150001_trial_model_usage.sql` if absent, followed by
`202611180001_public_trial.sql`, `202611180002_trial_quota_recovery.sql`,
`202611280001_public_trial_adults.sql` and
`202611280002_trial_birth_date_minimization.sql`. Keep signup closed while
verifying the age and metadata rules.
The 24-hour release additionally uses
`202611280003_trial_access_windows.sql`. Apply it before publishing the new
installer. Older installers still obey the server deadline.
Review and configure model and registration policy before setting
`GATHER_PUBLIC_TRIAL=1`, `GATHER_TRIAL_MODEL_USAGE=1` and
`GATHER_SUPPORT_EMAIL=kpanigrahi5602@gmail.com`. Existing preview, retry, format
and worker-performance flags remain required. Supabase must keep email
confirmation enabled, use the configured SMTP sender and allow the Gather
`/confirmed` URL as its signup destination. The live [Windows download page](https://gather-library-pilot-119730530113.asia-south1.run.app/)
serves the release with installer SHA-256
`F71AAA19321FB8B65CC6C994E4FE0471B996D5A11485B3DE1249E7C4AAA4BC30` for 0.1.15.
This release uses `202612170002_library_sync.sql` and
`202612200001_florence_photo_captions.sql` for incremental sync and Florence-2.

Rollback closes registration in both Auth and trial policy before routing to
the previous API revision. Preserve memberships, counters and saved data.
Public clients need the trial API restored to use their account again.

## Evidence and remaining acceptance

The 26 isolated SQL checks cover the 18th-birthday boundary, Auth profile
and identity writes, enrollment, storage caps, model quotas and final-attempt
resumption. All 89 frontend checks passed. The live test PDF exposed a timeout
in the subprocess input pipe. The correction passed 24 PDF/DOCX checks and
parsed that 68,889-byte fixture locally in 1.2 seconds under a one-CPU limit.

The active API revision is `gather-library-pilot-trial-665b13f1`, serving
the 0.1.8 installer. The signed feed and downloaded installer match the local
artifact. In the 0.1.4 trial, a separate Windows process restored a live
session after relaunch and cleared it on sign-out. A full Windows reboot
was not part of that check.

Hosted confirmation and metadata checks passed with two generated accounts.
The PDF reached ready on its first processing attempt. One account could
search its passage and retrieve the exact original. The second account
could neither see, open nor delete the file. The owner deleted it and
confirmed cleanup. The durable meters recorded two model attempts total.
The four generated signup accounts and test file were removed.

Windows Authenticode and separate clean-machine verification remain open.
Safe receipts are under `output/public-trial/`. Current status is in [MEMORY](MEMORY.md).
