# Reporting a security issue

Use GitHub’s **Security → Report a vulnerability** on the repository. Give the affected revision, the expected behavior and a minimal reproduction using the synthetic contest. Omit real user information, credentials and screenshots of private contests.

## Data boundaries

Clerk verifies the mobile number for hosted contests. D1 stores an HMAC of the canonical number, an opaque member ID and a username the member can edit. Anyone holding the phone key could check candidate numbers. Keep that key and its version history outside D1. An SMS challenge proves possession of a number at that time. It cannot establish a unique person.

The app controls contest access independently of Clerk sign-up. The preflight endpoint limits requests by phone hash and by a daily keyed network signal. Clerk controls SMS delivery and its own anti-abuse protections. Requests made directly to the identity provider do not pass through the application budget. Monitor provider usage and supported destinations.

Votes become visible by display name after the configured threshold. Network signals expire after 24 hours. The ledger and audit history persist. The administrator reviews suspicious patterns and can issue auditable corrections. Shared networks alone never exclude a member.

Only public artwork belongs on the landing page. Any optional deployment-specific background can be fetched by anyone before login. Use a separately approved flattened asset. The demo and staging use only the fictional image. Individual crops, contexts, sender records, backups and exports are never static public assets.

Each response includes avatars only for the names visible in that view. The server sends uploaded profile thumbnails only to their owner and to original group members for that season. Others see illustrations. On ballots those illustrations are specific to the shot, so an outside voter cannot match them to a contributor by seed. The organizer’s export excludes avatar data.

The signed-in bootstrap accepts a Clerk session cookie only on a same-origin JSON POST. It verifies the token, membership, role and vote threshold before returning private data with `Cache-Control: private, no-store`. Browser history carries navigation hints such as the selected view, search and scroll position. The server never trusts a hint to grant access. The production client holds decoded previews in memory only. A locked voter can retrieve the first crop of each queued entry while their current ballot is active. Viewing context still requires the current ballot or unlocked results. The standalone demo alone saves its fictional SQLite database in per-tab session storage.

## Private records

The optional Records view is limited to an original member with a separately authorized season, account and verified phone identity. The Worker checks those values, eligibility and the standings unlock on every report request. A display name, repository role or client setting cannot grant access. Reports include the vote ledger, upload attributions, ratings and audit history. Identity hashes, phone numbers, authentication data and raw network signals stay out of the response.

The read-only handler has no administrative commands. The existing voting and personal profile controls continue to apply to that member’s own account. Report grants do not survive an offline database restore. Follow the [setup guide](docs/setup.md) to grant or revoke access.

## Photo publishing

[Publishers](docs/adding-plates.md) have a separate, season-specific grant tied to the verified account and phone identity. A publisher can append reviewed entries, credit an original member and include reactions. Log and review publication by the actual publisher independently of the photo credit. This grant cannot overwrite existing photos, moderate voting, read reports or manage access.

Only pair a computer you control, using a code generated on that computer. A pairing code identifies the machine that will receive access. Never paste a code from another person. The local key can upload for up to 24 hours. Anyone running code on the machine as that OS user can use it. **Disconnect computer** invalidates the connection immediately, including after a lost device. If a key might have leaked, disconnect it and remove the corresponding local key from `~/.config/compair` before pairing again. Revoke the publisher grant separately when removing account privileges.

[Database recovery](docs/recovery.md) keeps three encrypted versions. Permission history can be recovered for private review. Reader and publisher grants start empty after a restore. Paired computer keys and fingerprints never enter these archives.

## Release safety

Every collaborator with write access can merge tested changes. A merge is released to production automatically after the checks and a successful staging deployment. Cloudflare Worker code can use all its bindings, so write access is effectively access to the private contest data. Only add people trusted with it. Forks and outside pull requests get none of this access. Never give a collaborator an unrestricted Worker credential or permission to change production settings.

Keep account settings, API tokens, export files, backups and Alchemy state in restricted locations. Use separate environment credentials. Settings and IDs in the deployment preset are public. A Clerk publishable key can be used by a browser. A Clerk secret key must stay on the server.

Revoke a suspected credential immediately. Keep an offline recovery copy of key material under independent access control. Coordinate identity key rotation with a versioned mapping migration. Replacing the key without migrating identities would create duplicate voters. Do not paste sensitive values into public issues or workflow logs.
