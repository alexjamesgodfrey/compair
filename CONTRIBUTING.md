# Contributing

Use the fictional contest for screenshots and debugging. Never include real messages, contacts, numbers, screenshots, votes, credentials or private media in commits, issues, test fixtures or logs.

For live contest submissions, follow [Adding plates](docs/adding-plates.md). Use a trusted checkout of main to prepare and publish privately. No branch, pull request or deployment is involved. Disconnect your computer in Account before running untrusted code under the same OS user.

## Pair up on a change

Install Git and Node.js 24.13 or newer with npm. A collaborator with write access can clone the shared repository and push a feature branch directly. Accept the [invitation](https://github.com/alexjamesgodfrey/compair/invitations) first. Use your own GitHub login and a clean directory.

```sh
git clone https://github.com/alexjamesgodfrey/compair.git
cd compair
git switch -c feature/my-change
npm ci
npm run dev
```

Outside contributors can [fork Compair](https://github.com/alexjamesgodfrey/compair/fork). Clone the fork instead and add the shared repository with `git remote add upstream https://github.com/alexjamesgodfrey/compair.git`.

Open <http://127.0.0.1:5173> and choose **Start voting**, **Explore rankings** or **Try admin**. The sample contest runs in your tab. Refresh after an edit. Sign out to reset it. Start in [web](web) for the interface, [src](src) for the Worker and voting logic, or [competition.json](config/competition.json) for copy and settings.

Agree on a small change together. Each person can work on a separate branch. After testing, stop the demo with Ctrl+C. Stage just the edited files, then review the diff and push your feature branch.

```sh
npm run check
npm test
git add -p
git diff --cached
npm run audit:public
git commit -m "Describe the change"
git push -u origin HEAD
```

Use `git add path/to/file` for any new file before the audit. Open a pull request from the branch to `alexjamesgodfrey/compair:main`. Include how to reproduce the change in the demo. For the next change, use `git fetch origin` and `git switch -c feature/next-change origin/main`. Fork users should use `upstream` for both commands.

To test sign-in or several voters at once, run `npm run dev:server` and open <http://localhost:4187>. Use (202) 555-0101 through 0116 with the code 424242. The server keeps everything in memory.

If a change alters a screen shown in the README, run `npm run media` to record the clips and screenshots again. Look through every image, then update its SHA-256 in [asset-hashes.json](config/asset-hashes.json).

## Merge and release

Any collaborator can squash-merge once all four Verify jobs have passed and discussions are resolved. No approval is required. Ask for a review when a change touches sign-in, permissions, private data or the release workflow. Merge updates from main into your branch to keep it current. Use a new branch for the next change. The shared repository protects branch history and published tags.

**Merging puts your change on the live site.** After a merge, Verify runs on main again. The [Deploy](https://github.com/alexjamesgodfrey/compair/actions/workflows/deploy.yml) workflow then releases that commit to [staging](https://compair-staging.alexjamesgodfrey.workers.dev/) and, if that succeeds, to production. Follow it in Actions. If two merges land close together, the newest one is released.

A change under `migrations/` stops after staging, because releases never change the database. The owner applies the migration, then releases by hand.

To release by hand, or to retry after a failure:

1. Open [Actions → Release](https://github.com/alexjamesgodfrey/compair/actions/workflows/release.yml) and select **Run workflow** on `main` with `staging`, `deploy` and the full SHA of the latest commit on main.
2. When it succeeds, start a new run with `production` and the same SHA. An optional `plan` run is read-only. Check the live version before retrying a failed release. Reruns cannot deploy production.
3. Confirm the sign-in page works and the season is still in the intended enrollment mode. Keep private records and screenshots out of GitHub.

## Review checklist

1. Use the local demo to reproduce the issue and verify the fix. Its server binds to loopback and serves only the built demo files.
2. Exercise the changed behavior. For a visual change check small mobile, Duo, tablet and desktop, keyboard focus and reduced motion. For a voting change include a deterministic ledger test.
3. For infrastructure, run `npm ci --prefix infra`, `npm run check:infra`, `npm run build` and `npm run build:staging`. Inspect the desired configurations with the commands below. Describe every change to roles, resources, secrets, schedules and recovery in your PR.
4. Stage only the intended files. Run `npm run audit:public` on the index. Run the test commands in the [README](README.md). With Gitleaks installed, run `gitleaks git --redact=100`.
5. Open a pull request against main. Changes to database schema must be additive with tested backward compatibility. Keep migration application out of the automatic code release.

```sh
COMPAIR_STAGE=staging npm run plan --prefix infra
COMPAIR_STAGE=production npm run plan --prefix infra
```

These commands preview desired configuration offline. They cannot approve a live operation. A real plan compares fresh observations with that configuration.

## Preview a change

Each approved pull request runs the Verify workflow with a read-only token and no environment credentials. Download the `demo-<commit>` artifact from the run, unpack it into an empty folder and serve only that folder.

```sh
python3 -m http.server 5173 --bind 127.0.0.1 --directory path/to/unpacked-demo
```

Open a separate browser profile at <http://127.0.0.1:5173>. Treat a contributor’s preview as untrusted code. The [shared staging site](https://compair-staging.alexjamesgodfrey.workers.dev/) runs a reviewed version of the same standalone browser app. Each session has its own temporary database.

## Artwork review

Only the reviewed application artwork is allowed in git. Inspect any replacement at full resolution and verify that it contains no identifying material or embedded metadata. Update its SHA-256 entry in [asset-hashes.json](config/asset-hashes.json) after review. Check the icon SVG and all icon sizes when changing the source icon. Keep real contest images out of this list.

## Permissions

Contributors need no Cloudflare or Clerk credentials. The owner controls the environment secrets. Even a per-Worker Editor can deploy code that reads a Worker’s bindings. Keep cloud credentials with the owner. Release eligibility and private contest records are separate grants. See the [release guide](docs/deployment.md) and [security policy](SECURITY.md).
