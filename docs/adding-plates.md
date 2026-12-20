# Add plates from a clone

A publisher can add a new plate to voting without a code change. A GitHub invitation is only needed to push software changes. Publishing uses a separate permission on the verified competition account.

## Ask a local coding assistant

Use a trusted checkout of main on your own computer. With Node 24.13 or newer, run `npm ci`. Open the repository in your coding assistant and give it the folder of photos and the intended credit. For example, you can say

> Add the photos in my selected folder to this competition. Follow AGENTS.md. Credit my account. Prepare and inspect both photo versions and the close-ups, publish the clear ones and tell me which ones you held.

No Cloudflare or GitHub token is needed. The assistant can use the commands below. For a shared machine, use the file review option instead of connecting the computer to your account.

## Connect a computer

1. On your own machine run `npm run plates:connect`. It creates a random private key under your OS account and prints a pairing code beginning with `PAIR-`.
2. Sign in to the competition at the address printed by that command. Open your name → **Plate uploads**, paste the code and choose **Connect computer**. Only paste a code generated on your computer. A code supplied by someone else would give their machine permission to publish.
3. Run `npm run plates:status` to confirm the season and expiry. A connection lasts at most 24 hours and stops when voting closes. Use **Disconnect computer** in Account to stop it sooner. Only one computer can be connected per publisher. To switch computers, disconnect the first one and pair the second.

The private key stays under `~/.config/compair` outside the clone. The server stores its SHA-256 fingerprint and checks the season, account, verified identity, membership, eligibility, consent policy and expiry for each upload. The key is limited to connection status and appending new photos. It cannot read records, edit or delete entries, change a vote, authorize another computer, deploy code or access the bucket. Keep the OS account private. Anyone running code under it can use its active connection. Sign-out alone does not disconnect a paired computer.

## Prepare and review

Prepare one local picture with an upright plate rectangle. Here the left edge is 38% of the image width and the top is 60% of its height.

```sh
npm run plates:add -- --photo private/example.jpg --label "ORBIT" --region BC --box 0.38,0.60,0.24,0.10
```

The box is left, top, width and height. Use fractions or whole pixels after orientation. The command accepts JPEG, PNG, still WebP, AVIF and supported HEIC or HEIF photos, with a macOS conversion fallback. The maximum input is 50 MiB and 64 megapixels. Use a tight box around the one target plate. Use `--crop PATH` for an already corrected close-up, such as a clearer frame from a Live Photo. The box still locates the target in the main image.

Credit defaults to the publisher. Use `--credit "Exact username"` only for a known original contributor and `--at 2026-01-01T12:00:00Z` for the actual upload time if known. Otherwise the service records publication time. Use the region code on the plate or `--region UNKNOWN`. Leave unreadable or ambiguous plates out.

For multiple photos, put an array in a private local JSON file. Each path is relative to that file unless absolute. The optional reactions list holds active emoji and their original UTC times. Omit unavailable details.

```json
[
  {
    "photo": "example.jpg",
    "label": "ORBIT",
    "region": "BC",
    "box": [0.38, 0.60, 0.24, 0.10],
    "uploaded": "2026-01-01T12:00:00Z",
    "reactions": [{"emoji": "👏", "at": "2026-01-01T12:30:00Z"}]
  }
]
```

```sh
npm run plates:add -- --manifest private/photos.json
```

Preparation runs locally. Each numbered folder under the printed review directory contains three metadata-free WebPs and a private `photo.compair` file. Inspect all three images. Only the original group receives the full scene. Other voters can see the redacted scene and the plate close-up. Make sure the close-up and the clear area in the redacted scene contain only the intended plate. Fix the source or rectangle and prepare again if the review is incorrect. Keep originals, names and review folders private.

## Publish

On a paired computer, replace the example path with the exact review directory printed by the preparation step. You can also supply a single `photo.compair` path within it.

```sh
npm run plates:publish -- --review private/plate-reviews/review-EXAMPLE
```

Alternatively, without pairing, choose **Account → Plate uploads → Review a .compair file**. Select one private review file, check all three images and the credit, then choose **Publish plate**.

Each successful addition becomes eligible immediately. Existing pairs can finish normally. A plate enters Stats after its first counted decision. A batch publishes one photo at a time and stops at the first error. Earlier successes stay saved. If interrupted, retry the same review with the same account. The server recognizes previously published items and skips them. For a duplicate label in the same region or a reused photo, check the existing catalog before proceeding. Do not change a label to bypass a duplicate. Nothing in this tool replaces existing photos or resets votes.

The default destination comes from `infra/deployment.json`. For a fork, set `COMPAIR_DEPLOYMENT` to your private deployment configuration and check the printed address before pairing. Keys are separate by hostname and season. For granting and revoking access, see [publisher permissions](setup.md#photo-publishing-permission).
