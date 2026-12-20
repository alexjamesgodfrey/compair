# Hosting a season

The local demo runs without accounts. This guide is for a new deployment. Use a different Cloudflare account and Clerk application from the published preset.

## Configure the contest

Edit [competition.json](../config/competition.json) before importing any votes. Set the year, UTC opening and closing instants, IANA display zone, headline, ballot prompt, private label, art text and colors. The subtitle can use `{unlock}` to insert the choice threshold. Choose rating settings before voting starts, record the revision and retain that configuration for replay.

Run `npm run brand` with your own licensed icon. A fresh clone uses fictional background art. The demo honors the configured window while it is active. Outside that window it uses a rolling week so contributors can keep testing.

## Provision isolated resources

1. Create an empty D1 database and a private R2 bucket. Disable public R2 delivery and bucket domains. Use a dedicated Worker with previews and workers.dev disabled for production. Attach a custom HTTPS domain. Use a different account for staging when available.
2. Create a phone-only Clerk instance with a verified custom domain. Configure immutable verified phones, short-lived session claims, sign-in protection, lockouts, cost controls and approved SMS countries. Check regional pricing and delivery before launch. The published preset describes the expected fields and signed claims.
3. Copy [deployment.json](../infra/deployment.json) to an ignored location. Replace account, zone, service, domains, database, bucket, Clerk application, instance, public key and staging settings. Export `COMPAIR_DEPLOYMENT` as an absolute path to that file for all build and infrastructure commands. Forks can also replace the checked-in public preset.
4. Install the two nonsecret origin bindings, the D1 and R2 bindings, and the four Worker secrets listed in the [deployment guide](deployment.md). Use separate high-entropy random secrets for phone identity, short-lived network signals and archive encryption. Back up each secret independently. Install the Clerk backend key as the fourth secret.
5. Apply the numbered SQL migrations in order to the new, empty database. The first migration includes the example calendar. Run `npm run --silent season` to generate SQL for the configured year and review it. A populated season is left intact. On a fresh installation retire any unused example calendar before enabling access. Configure a cutoff job for the closing instant, the five-minute recovery clock and the daily 03:15 UTC trigger. Together they run [six-hour encrypted backups](recovery.md#encrypted-backups). The write guard always checks the server clock.
6. Adopt and verify resources with Alchemy. Inspect the [owner workflow](deployment.md) before release. An initial production resource must already exist. This protects populated deployments from a mistaken second creation.

## Prepare private input

Keep the working folder outside git. Obtain permission to use the submissions and display names. Correct orientation before measuring boxes. Inspect each full image, blur unrelated people, other plates, addresses and identifying details, and remove location and other metadata. Make separate opaque WebP crops and redacted context images. Hold anything uncertain back from the intake file.

Use a local document like this. The number is fictional. Provide actual reviewed WebPs relative to the document.

```json
{
  "members": [
    {"key":"host","displayName":"Bluebird","phone":"+12025550100","admin":true},
    {"key":"sender","invited":false}
  ],
  "uploads": [
    {"source":1,"member":"sender","at":"2026-02-04T08:00:00Z"},
    {"source":2,"member":"sender","at":"2026-03-01T11:00:00Z"}
  ],
  "entries": [
    {"label":"SKY","region":"Demo","shots":[
      {"source":1,"reviewed":true,"box":[0.3,0.5,0.25,0.1],"crop":"sky.webp","context":"sky-context.webp"}
    ]},
    {"label":"SUN","region":"Demo","shots":[
      {"source":2,"reviewed":true,"box":[0.2,0.4,0.4,0.2],"crop":"sun.webp","context":"sun-context.webp"}
    ]}
  ]
}
```

A box records x, y, width and height as fractions of the oriented image. Consolidate repeated sightings into the same entry and place the best shot first. The organizer supplies initial names. Unmatched contributors get neutral labels. Members can change their own username in Account. A rename updates credit and activity displays across seasons. Identity, votes and access are tied to the person ID. Leave a phone unknown until it can be verified and linked privately.

```sh
npm run seed -- --input private/intake.json --key-file private/phone.key --output private/ready
```

This command validates input and writes an insert-only SQL file plus a `v1` directory with random filenames. It makes no cloud changes. Inspect the output in an empty local database before importing. Transfer the reviewed objects under the same `v1/` keys to the private bucket. Apply the seed once to the matching empty contest before its first snapshot. Preserve the private manifest, source IDs, attribution and originals locally. The optional `reaction_events` table accepts upload ID, ordinal, timestamp in milliseconds, action and emoji. Omit reaction author identities.

## Optional original group photos

For a group whose existing members can view unredacted originals, put a separate set of metadata-free WebPs under `v2/` in the same private bucket. Match every approved `v1/<shot>.webp` and `v1/<shot>-context.webp` name exactly. Keep the complete scene and the actual plate crop together. Check all object lengths and checksums before enabling access. Keep these files and the private mapping out of the repository and demo.

Add only explicitly reviewed person IDs to `original_members(year, person)` using a private parameterized statement. This table starts empty. Invitations and opening enrollment never add to it. Members missing from the list continue to receive redacted `v1/` media and anonymous illustrations. Removing a grant takes effect on subsequent requests.

Each profile starts with an independent random helmet. Account lets a member change it, shuffle it or remove their upload. The browser center-crops and converts photos to a 96 × 96 RGB array before saving. The API accepts that fixed size or a reset, and uses the verified account as the sole target.

## Open only when ready

Verify the organizer login with a consenting number. Enrollment starts private. Set `requirePrivateConsent` in [competition.json](../config/competition.json) to `true` to require each invited voter to acknowledge vote visibility in the app. The supplied private deployment uses `false` because the group agreed separately. Use that setting only with prior permission. Bypassing this screen leaves each member’s acknowledgement record and optional contributor credit unchanged.

**Admin → Open enrollment** allows new verified voters after permission for wider sharing is confirmed. Open enrollment always requires acknowledgement from voters who have not already given it in the app. Turning it off blocks new uninvited members while retaining existing memberships and their history. The switch does not retract already viewed photos. Never use live votes for testing.

For an existing installation, back up D1 and record a Time Travel bookmark. Apply missing numbered migrations once in order. [0005](../migrations/0005.sql) adds previews. [0006](../migrations/0006.sql) adds draws, exact undo, avatars and the empty original media allowlist. [0007](../migrations/0007.sql) allows voting on your own entries, including draws, undo and restoration. Apply it before releasing the updated Worker. It creates the new replay view and guards before retiring the superseded triggers. The old view remains available during the rollout. Check integrity, foreign keys, historical event fields, receipts and active vote counts before updating the Worker. Preserve existing media, memberships, entries and votes. [0008](../migrations/0008.sql) creates an empty report access table. Apply it before releasing the Records view. Existing members receive no new rights by default. Never re-run the initial seed against a live contest.

Apply [0009](../migrations/0009.sql) once before releasing photo publishing and the new backup rotation. The new table starts empty. Verify the previous reader grants and the vote ledger before issuing any publisher grants.

## Photo publishing permission

Confirm the publisher's existing verified login with the organizer. Using the private owner connection, bind the year, opaque member ID, exact Clerk subject and verified phone identity hash. Validate one match privately. A username can change. Never identify a publisher by display name alone.

```sql
INSERT INTO plate_publishers(year,person,account,identity_hash)
SELECT m.year,p.id,c.sub,i.hash FROM people p
JOIN memberships m ON m.person=p.id
JOIN original_members o ON o.year=m.year AND o.person=m.person
JOIN identities i ON i.person=p.id AND i.disabled=0
JOIN clerk_accounts c ON c.person=p.id
WHERE p.invited=1 AND m.year=? AND p.id=? AND c.sub=? AND i.hash=?
  AND NOT EXISTS (SELECT 1 FROM excluded e WHERE e.year=m.year AND e.voter=p.id);
```

Confirm exactly one change and record the actor, subject and action in the organizer audit log. Keep actual parameters out of logs and version control. The publisher can now [add reviewed photos](adding-plates.md) during voting. Voting, release and Records permissions remain independent. The original member, verified login, phone, eligibility, consent policy and voting window are checked again when publishing.

To revoke access and disconnect any computer, bind the same year and person ID. Confirm and audit the change. Recheck the identity before granting access again.

```sql
UPDATE plate_publishers SET revoked=unixepoch()*1000,device=NULL,expires=NULL
WHERE year=? AND person=? AND revoked IS NULL;
```

## Read-only season records

To allow one original member to inspect private contest data, verify the member and their existing sign-in with the organizer first. Use the owner’s private D1 connection. Bind the season, opaque person ID, verified Clerk account ID and current phone identity hash as query parameters. Review the match privately and confirm exactly one row changed. Do not paste actual parameters into git or logs.

```sql
INSERT INTO record_readers(year,person,account,identity_hash)
SELECT m.year,p.id,c.sub,i.hash FROM people p
JOIN memberships m ON m.person=p.id
JOIN original_members o ON o.year=m.year AND o.person=m.person
JOIN identities i ON i.person=p.id AND i.disabled=0
JOIN clerk_accounts c ON c.person=p.id
WHERE p.role='member' AND p.invited=1
  AND m.year=? AND p.id=? AND c.sub=? AND i.hash=?
  AND NOT EXISTS (SELECT 1 FROM excluded e WHERE e.year=m.year AND e.voter=p.id);
```

Record the grant in the organizer audit log without contact details. The member signs in normally and opens **Records** after the usual standings unlock. They can inspect the season roster, voting histories, signals, audit log, revisions and CSV or JSON exports. Treat downloaded files as private. The role has no phone search or organizer commands.

To withdraw access, run `UPDATE record_readers SET revoked=unixepoch()*1000 WHERE year=? AND person=? AND revoked IS NULL` with the same season and person. Log the change and verify that further report requests are denied. Revocation cannot recall already downloaded files. A number recovery or change of login requires a new review.
