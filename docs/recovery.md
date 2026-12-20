# Recovery, corrections and compilation

## Encrypted backups

Private R2 keeps the three most recent verified database backups. The Worker runs at 03:15, 09:15, 15:15 and 21:15 UTC. The five-minute recovery job fills an empty slot on each tick until three complete copies exist. It catches up if a scheduled run was missed. The daily trigger handles the 03:15 slot.

Mutable rows and the last row IDs of the append-only logs are captured in one D1 batch. History and snapshots are paged so the entire history need not fit in Worker memory. Each page is compressed and independently sealed with AES-256-GCM, a fresh random nonce and authenticated archive and part identifiers. R2 checks SHA-256 on upload. The Worker writes the encrypted manifest last, authenticates it and verifies every part's size and ETag against its inventory. For older v2 manifests it authenticates each page directly.

Only complete backups count toward retention. After verification the Worker removes just the listed files of older complete backups under `backup/v2/`. A failed cleanup is retried on the next tick. Interrupted, corrupt or unrecognized files stay untouched for private investigation. Monitor failed scheduled invocations, the latest complete manifest time and any leftover partial directories. Never clear the bucket to resolve a rotation failure.

The archive includes attribution, membership, hashed identities, assignment and vote events, moderation history, reactions, rating receipts, snapshots, the score-history index, avatar thumbnails, original group access and undo state. Uploaded thumbnails are personal data. Removing a photo from the active profile does not erase older encrypted backups. Short-lived network signals, rate counters, preview reservations and computer pairing details are excluded. Maintain a separate protected copy of the approved images, local original submissions, key history and exact application release. Keep the encryption key outside the bucket.

Download one complete `backup/v2/<date>-<uuid>/` prefix into a private local directory, preserving its final directory name. Use matching model settings. The current restore command also accepts the previous archive format from before migration 0006. It treats every earlier choice as decisive, creates fresh random avatars and leaves original-photo access empty. Reapply the independently reviewed membership list only after verifying the private media.

```sh
npm run restore -- --directory private/backups/ARCHIVE_ID --output private/recovered.db --key-file private/archive.key
```

Replace the ARCHIVE_ID placeholder before running the command. The command requires a new output path and makes no cloud changes. It creates the schema from migrations in a transaction, defers runtime triggers during import and reinstalls them. It authenticates all pages, checks counts, integrity and foreign keys, expires stale holds and refits archived results using their exact active events. A nonzero stale count means the saved ledger advanced beyond the most recent snapshot. Run the recovery job against a separate test database to catch up before promotion.

To inspect archived Records and publisher grants, append `--access-review private/grants.json` to the command. It creates a new owner-only review file with sensitive account identifiers. Earlier archives without this history return an empty list. Both permission tables always start empty in the restored database. Check current eligibility and revocations with the organizer before reissuing individual grants. Publishers must pair their computers again.

Verify the recovered member counts, asset hashes, event cutoff, revision links, active vote set and trigger behavior. Compare the latest score order and values. Restore into an isolated database and confirm access restrictions before changing production bindings. Use D1 Time Travel or an earlier complete archive for a failed recovery. Keep production intact until the owner has reviewed and tested the cutover.

## Corrections

### Adding entries while voting is open

Check the latest backup and review new photos for duplicates and correct attribution. Follow [Adding plates](adding-plates.md) to verify both private media versions and insert the upload, entry, approved shot, reactions and audit record in one database batch per photo. Keep existing IDs and the original membership list intact. Never replay the initial seed on a populated contest.

New plates appear as unseen in the standings until judged. The next refit includes them automatically. The previous snapshot and old receipts keep their original values. Recovery checks each saved result against the entries that existed in that snapshot, including after a backup between adding photos and the next vote.

### Reviewing votes

Open Admin and look up a verified member by number. Numbers are posted in a request body. They are never part of a shareable URL. Select one or more eligible members and preview a recalculation. Check differences in vote counts, coverage, uncertainty and the podium. Review signal flags and independent evidence. A shared network or a distinctive taste alone is not grounds for exclusion.

An explicit reason is required to apply a change. Never include contact details. The server binds the preview to the organizer, affected identities, operation and ledger snapshot. If a vote arrives or the selection changes, preview again. The transaction appends compensating decisions and a new linked snapshot. A restoration follows the same process. No one can moderate their own history. A contributor may judge their own entry, so correcting a photo credit preserves prior choices and the ability to restore them.

## Make the compilation

After the standings unlock, an organizer can export the private JSON or CSV. JSON contains the ranked sequence, alternate shots, audit metadata and ledger. Keep it outside shared folders. Download the matching approved WebP files to a private directory using their shot IDs. Use the JSON with the local command below.

```sh
npm run compile -- --export private/results.json --media private/media --output private/compiled
```

The default order counts down to the highest-ranked entry. Each output frame is a 1920×1080 JPEG. The index contains only the year, final status, file order and ranks. Unranked entries appear before ranked entries in a complete countdown. Use `--top 10` for the top ranks including ties, `--forward` to start at the top, `--context` for redacted context and `--alternates` for every approved shot. No originals are read and nothing is uploaded. Inspect every frame and check sharing permission before distribution.
