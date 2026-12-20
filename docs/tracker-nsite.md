# Tracker in Ambulando Apps

The private single-page build targets `tracker.ambulando`. It contains Daily, Timers, Measures and Results, including all seven measure types, 30-day charts and history. It has no dependency on the legacy server, credits, invoices or subscription checks. The original server keeps its routes and database. Both versions use the same chart module.

## Add a measure

Sign in, tap the round avatar at the top right and open Manage measures → New measure. Enter a name, choose a type and tap Add measure. Earlier builds show the type as a dropdown labelled Number. An existing measure with entries keeps its type.

- For a number, choose Number and log it in Daily.
- For a yes/no question, tap True/False. This creates a Multiple choice measure with `True, False`. Tap the answer in Daily. Good / Bad also provides two fixed choices.
- For fasting, tap Fasting. This creates a Time measure with the name you entered. Open Timers to start and stop it.

## Daily check-in

The avatar is a local pattern based on your public account ID. Tap it to switch between Daily, Timers, Manage measures and Results, or to sync, back up and lock the journal.

Daily shows progress for the selected date. Tap an answer or Save to advance after sync to the next unanswered measure, wrapping to skipped items. The numeric stepper stays in place for repeated adjustments. Tap any answered measure to correct it. Ratings run from 1 (lowest) to 10 (highest). Custom choices retain their original labels. Swipe along the row or tab through choices when they extend beyond the screen. Underlining marks the selected answer.

Streaks always use today's local date. Any nonblank daily answer counts once per day, including zero, False and Bad. Each measure also has its own streak. The current run can end today or yesterday. Best includes all runs through today. Changing the date lets you fill gaps. Fasting and other timers stay separate.

To update, finish syncing and save an encrypted backup. Use the existing private Tracker File's latest verified package in Apps, keeping the same workspace, account and alias. Reopen Tracker and check Daily, Timers and Results. No schema deployment or import is required for existing journals.

## Build and verify

Run `bun install`, `bun run lint`, `bun run nsite:types`, `bun test` and `bun run nsite:test`. The browser check uses Playwright Chromium. Set `CHROMIUM` to an installed Chromium executable if needed. It simulates the signer and NStack, checks request paths and payload hashes, and exercises reload, denial, cross-owner responses, lost receipts and conflicts. It does not prove real signing, encryption, CORS or installation.

The build embeds `nsite/icon.png` in the page header, favicon and manifest as a PNG data URL. Keep the manifest within 16 KiB and the ZIP limited to two entries. Mac Apps stores its thumbnail separately in the local listing.

Run `bun run nsite:build` with zip and unzip on PATH. It prints the private output directory and SHA-256. The archive contains root-level `index.html` and `nsite.json`. Run `bun nsite/browser.js PATH_TO_ZIP` to verify that the packaged page matches the tested build. To test an upgrade on a touch viewport, run `bun nsite/browser.js PATH_TO_ZIP PREVIOUS_ZIP`. The test saves a mock entry before switching packages at the same origin and checks all seven types and both shortcuts after closing and reopening the tab. Repeat with `DEVICE=desktop` for mouse input at 1280px. The manifest requests only the sb4 HTTPS origin.

## First sign-in and deployment

The default data namespace is the NIP-19 npub encoding of SHA-256 over the UTF-8 string `tracker.ambulando/records/v1/1`. Counter 1 is the first valid secp256k1 x-coordinate starting at zero. This is a public namespace with no app signing credential. Workspace members sign their own requests. Preserve this identifier across upgrades. Use the build override `TRACKER_DATA_NPUB` only for a separately verified deployment. Switching namespaces does not transfer records or drafts.

1. Install through Apps and open `tracker.ambulando`. Sign in with Ambulando. Tracker checks signed GET requests to the fixed workspace’s `/me` and `/apps/{dataAppNpub}/registration`. The workspace routing app stays in the request header. Members can open a configured collection without management rights.
2. If setup is missing, a signer with `workspace.manage` can select **Deploy Schema**. Tracker rechecks the signer and permissions, then requests insert-only registration with name Tracker and capability `app_rows.private_only` if absent. Only a 404 with code `policy_not_found` on records status permits creating the mutable rows-v1 policy. Interrupted setup can resume at the missing step. Disabled registrations, incompatible policies, legacy collection conflicts and missing routes require operator review. No existing records are migrated by deployment.
3. Verify the target Tower supports the registration and rows-v1 routes and the selected workspace allows this storage mode. Pin the digest and private file revision through the host's approved Apps workflow. The host must verify access, isolate persistent storage by account and workspace, revoke the page on account changes, support the inline script hash, allow NIP-07 getPublicKey, signEvent and self NIP-44 v2, and permit HTTPS GET and POST to the fixed sb4 endpoint. Verify preflight allows Authorization, Content-Type and x-flightdeck-pg-app-npub. The page needs IndexedDB, Web Crypto, gzip streams, file selection, confirmation dialogs and backup downloads.
4. Verify on the target client with disposable accounts. Check installation, signed status/query/mutate, reopen, upgrade, a stale edit, refusal to read another owner's row and removal of signer access. Keep the original app available until the imported history has been checked.

## Storage and limits

Each owner has one mutable row keyed by lowercase public hex plus .tracker. The authenticated query requests two rows and rejects additional rows or pagination. NStack sees identity, ciphertext size, timing and revision. The scoped document is gzip compressed, base64 encoded and self-encrypted. The limits are 1,000,000 JSON bytes and 48,000 compressed bytes. Oversized saves fail before upload. Every edit rewrites the snapshot. No background push or automatic merge is provided.

Opening requires online access. Tracker checks for changes on return, focus and reconnect, then every 30 seconds while visible. Sync checks immediately. Unchanged revisions leave the screen alone. A focused field delays a redraw until blur. If a new revision arrives during an edit, copy the unsaved input and switch tabs to load the new data before reapplying it.

A pending encrypted Dexie draft retries on sign-in, reconnect or Sync with the same UUID, ciphertext and original revision. Transient failures retry after two seconds, doubling up to five minutes while visible. Denial or conflict pauses automatic sync until manual recovery. Pending data blocks further edits. A conflict keeps the local draft. Save an encrypted backup before discarding it to fetch remote changes. Backups require the same scope and signer. There is no key recovery. Use Lock to close the local view.

## Optional legacy transfer

Use only an authorized, consistent SQLite snapshot. Run `bun nsite/export.js SNAPSHOT OWNER_NPUB NEW_FILE`. This opens read-only, filters both tables by owner, and creates a new mode-0600 file without overwriting an existing path. Treat it as sensitive because legacy values may be plaintext. Keep it off shared storage and remove it after verification.

With the original signer, choose Import in an empty Tracker. Check counts before confirming the single encrypted write. Legacy names and optional configurations must already be self-encrypted. The importer uses each legacy encryption flag for values and derives days in the browser's local timezone. Mixed owners, invalid data, duplicate daily records, unknown measures or failed decryption stop the import. Inspect the source separately if validation fails. There is no automatic migration or merge.

The NSite uses host authentication only. Legacy key entry, bunker pairing and profile controls stay in the original app. All new values are encrypted. Use move buttons for ordering and Save for numeric or text edits. Measure types with history are fixed. The host must support the private package before an Apps install is possible.
