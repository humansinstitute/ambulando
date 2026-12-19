# Tracker in Ambulando Apps

The private single-page build targets `tracker.ambulando`. It contains Daily, Timers, Measures and Results, including all seven measure types, 30-day charts and history. It has no dependency on the legacy server, credits, invoices or subscription checks. The original server keeps its routes and database. Both versions use the same chart module.

## Build and verify

Run `bun install`, `bun run lint`, `bun run nsite:types`, `bun test` and `bun run nsite:test`. The browser check uses Playwright Chromium. Set `CHROMIUM` to an installed Chromium executable if needed. It simulates the signer and NStack, checks request paths and payload hashes, and exercises reload, denial, cross-owner responses, lost receipts and conflicts. It does not prove real signing, encryption, CORS or installation.

Run `bun run nsite:build` with zip and unzip on PATH. It prints the private output directory and SHA-256. The archive contains only index.html. Without TRACKER_DATA_NPUB the package intentionally refuses sign-in. Never distribute that build as an activated release.

## Activation prerequisites

1. An authorized operator must verify an enabled, dedicated Tracker app npub against the workspace owner using the NStack apps registration contract. A process ID, signer npub or workspace routing app is unsuitable. The fixed sb4 workspace and routing identity are defined in nsite/vault.js. No client registration, permission grants or paid activation occur.
2. Verify rows-v1 status in the dedicated app's records collection with a workspace member. A missing policy requires an authorized workspace manager to provision an empty mutable collection with append_only false. Stop on denial, unsupported encryption, legacy collection data or incompatible policy.
3. Build with `TRACKER_DATA_NPUB=<verified-public-npub> bun run nsite:build` using the actual public value. Pin the new digest and private file revision through the host's approved Apps workflow. The host must verify access, isolate persistent storage by account and workspace, revoke the page on account changes, support the inline script hash, allow NIP-07 getPublicKey, signEvent and self NIP-44 v2, and permit HTTPS POST to the fixed sb4 endpoint. Verify preflight allows Authorization, Content-Type and x-flightdeck-pg-app-npub. The page needs IndexedDB, Web Crypto, gzip streams, file selection, confirmation dialogs and backup downloads.
4. Verify on the target client with disposable accounts. Check installation, signed status/query/mutate, reopen, upgrade, a stale edit, refusal to read another owner's row and removal of signer access. Keep the original app available until the imported history has been checked.

## Storage and limits

Each owner has one mutable row keyed by lowercase public hex plus .tracker. The authenticated query requests two rows and rejects additional rows or pagination. NStack sees identity, ciphertext size, timing and revision. The scoped document is gzip compressed, base64 encoded and self-encrypted. The limits are 1,000,000 JSON bytes and 48,000 compressed bytes. Oversized saves fail before upload. Every edit rewrites the snapshot. No background push or automatic merge is provided.

Opening requires online status. Sync on demand or reconnect retries a single pending encrypted Dexie draft with the same UUID, ciphertext and original revision. Pending data blocks further edits. A conflict keeps the local draft. Save an encrypted backup before discarding it to fetch remote changes. Backups require the same scope and signer. There is no key recovery. Use Lock to close the local view.

## Optional legacy transfer

Use only an authorized, consistent SQLite snapshot. Run `bun nsite/export.js SNAPSHOT OWNER_NPUB NEW_FILE`. This opens read-only, filters both tables by owner, and creates a new mode-0600 file without overwriting an existing path. Treat it as sensitive because legacy values may be plaintext. Keep it off shared storage and remove it after verification.

With the original signer, choose Import in an empty Tracker. Check counts before confirming the single encrypted write. Legacy names and optional configurations must already be self-encrypted. The importer uses each legacy encryption flag for values and derives days in the browser's local timezone. Mixed owners, invalid data, duplicate daily records, unknown measures or failed decryption stop the import. Inspect the source separately if validation fails. There is no automatic migration or merge.

The NSite uses host authentication only. Legacy key entry, bunker pairing and profile controls stay in the original app. All new values are encrypted. Use move buttons for ordering and Save for numeric or text edits. Measure types with history are fixed. The host must support the private package before an Apps install is possible.
