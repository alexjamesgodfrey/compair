# Contributing

Start with a fork and a small branch. Use the fictional contest for screenshots and debugging. Never include real messages, contacts, numbers, screenshots, votes, credentials or private media in commits, issues, test fixtures or logs.

1. Run `npm install` and `npm run dev`. Refresh the page after an edit. The local server binds to loopback and serves only the built demo files.
2. Exercise the changed behavior. For a visual change check small mobile, Duo, tablet and desktop, keyboard focus and reduced motion. For a voting change include a deterministic ledger test.
3. For infrastructure, run `npm ci --prefix infra`, `npm run check:infra`, `npm run build` and `npm run build:staging`. Inspect the desired configurations with the commands below. Describe every change to roles, resources, secrets, schedules and recovery in your PR.
4. Stage only the intended files. Run `npm run audit:public` on the index. Run the test commands in the [README](README.md). With Gitleaks installed, run `gitleaks git --redact=100`.
5. Open a pull request against main. An owner reviews the code and infrastructure. Changes to database schema must be additive with tested backward compatibility. Keep migration application out of the automatic code release.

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

Contributors need no Cloudflare or Clerk credentials. The owner controls the environment secrets. Even a per-Worker Editor can deploy code that reads a Worker’s bindings. Do not share production access. See the [release guide](docs/deployment.md) and [security policy](SECURITY.md).
