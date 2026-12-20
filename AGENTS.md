# Working with Compair

For an image addition, read [Adding plates](docs/adding-plates.md). Use Node 24.13 or newer and `npm ci` on a trusted checkout. The public repository contains the tool. Photos and review files belong in the user's private workspace and never in commits, issues, staging or CI.

When asked to add photos, inspect only the provided images locally. Identify the plate, measure a tight rectangle on the upright image and prepare a private manifest. Do not guess unreadable plate text or a contributor. Use `UNKNOWN` for an unreadable region. Use the exact current username when crediting another original member. Preserve supplied timestamps and emoji.

Run `npm run plates:add -- --manifest private/photos.json` and inspect the crop, whole scene and redacted scene in each review folder. Correct any wrong crops or attribution before publishing. Preparation works offline.

Use `npm run plates:status` to check access. If needed run `npm run plates:connect` on the publisher's own computer and have them paste its pairing code in **Account → Plate uploads**. Never ask for an SMS code, browser cookie, upload key or cloud credential. A remote agent should prepare the review files locally for the user to publish in Account instead of pairing a shared machine.

When the user authorized publication, run `npm run plates:publish -- --review PATH` on the reviewed folder or individual `.compair` file. Report added, already present and unresolved counts. After an interruption check the command status and reuse the exact same review for a safe retry. Do not reseed the competition or use a code deployment to add photos.

For code changes, follow [Contributing](CONTRIBUTING.md). Use the synthetic demo and tests. Keep private media and real competition data out of the repository.
