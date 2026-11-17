# Automatic processing retries

The private pilot can enable `GATHER_AUTO_RETRY=1` after applying
`202611170002_automatic_processing_retries.sql`. New imports saved in this mode
authorize up to three total processing attempts on the same durable job.
The user chose to keep this pilot limit on 17 November 2026.

Temporary model, parser or database failures leave the job queued. The next
attempt waits for its database backoff, about 5–10 seconds after the first
attempt and 10–15 seconds after the second. An expired worker lease is
recoverable after its deadline. Selection and claiming retain the existing
global lease lock, current-version guard, cancellation and deletion checks.
Completed passage vectors are reused by the ingestion coordinator. Permanent
invalid input fails immediately. The third failed or expired attempt becomes
terminal, and a ready publication stops retry scheduling.

The dispatcher waits until the next stored due time, waking at most once per
minute while a lease or backoff is pending. A database transport failure waits
60 seconds before attempting another selection. Import, status and listing
can wake due work. Startup also scans committed pending jobs. A service scaled
to zero resumes work when it starts again. The existing per-instance model
allowance may pause work earlier when search or other files consumed it.
The UI reports that pause as **Waiting for processing capacity**.

The owner listing and status distinguish **Processing**, **Automatic retry
scheduled**, **Processing interrupted · recovery unavailable**, and exhausted
attempts. Legacy manual jobs keep their original enrollment and attempt count.
Replaying an older import cannot opt it into the new policy. The old synthetic
job requires an explicit operator enrollment before it can use its final
attempt. The migration itself enrolls no existing job.

## Local verification

The focused host and candidate-image runs passed 74 backend checks. Frontend
86 checks, lint, typecheck and web/Windows builds passed. Real disposable
PostgreSQL checks cover transient failure, delayed automatic selection,
expired-lease recovery, successful publication, terminal invalid input,
duplicate requests and the three-attempt fence. The existing exact-claim
checks also passed. Safe candidate receipts are under `output/automatic-retries/`.

## Hosted recovery

Applied the approved migration and deployed image
`e008c35297451132f997b398d42d74ccd4a2fe393954498a872fb7a41c7f79e6`.
`gather-library-pilot-retry-e008c352` serves 100% of Gather traffic with
automatic retry enabled. The previous `gather-library-pilot-preview-8f81438c`
revision is the rollback target.

With explicit approval, enrolled only the older synthetic job
`caae0a28-c50c-4789-9eef-51e62c1fdd7b` for its existing third attempt.
The Windows app showed **Automatic retry scheduled**, then **Ready to search**.
Supabase readback confirmed ready, attempts 3 and an active publication on that
same version. A real search returned only that synthetic note with the expected
ownership/security text. Cloud logs confirmed one indexing request and one
search request to the model. No fourth processing attempt was authorized.

The final client also restores bounded status monitoring for a scheduled retry
after sign-in. The current-PC desktop shortcut points to the verified build.
The temporary failure and delayed recovery path was exercised in the isolated
tests. The live test recovered an already expired lease, and its final attempt
succeeded. It does not establish that every temporary cloud failure recovers.
