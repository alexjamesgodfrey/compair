# Deploy with Alchemy

[deployment.json](../infra/deployment.json) contains the nonsecret configuration for the Plates deployment. [alchemy.run.ts](../infra/alchemy.run.ts) defines an Alchemy v2 stack with a custom provider. It adopts the existing service and preserves secret bindings on Cloudflare. State is local, never stored in git. No Terraform or OpenTofu state is needed.

## Managed resources

| Resource | Ownership and guard |
| --- | --- |
| D1 | Import by database ID and name. No provision, replacement, table reset or deletion. |
| R2 | Import by bucket name. Public delivery and bucket custom domains must be off. |
| Domain | Import the existing hostname, zone and Worker association. Never change DNS in a release. |
| Clerk | Match the application, instance, domain, verified-phone rules, session, lockout and access settings. Owner connector only. |
| Schedule | Compare the recovery, cutoff and backup cron expressions. Owner connector only. |
| Worker | Match service name, account, compatibility, routes, logging, bindings and the SHA-256 of the deployed module. Permit in-place code updates. Only the first staging import can create a service. |

Every resource has an adoption policy and a protected removal policy. The provider rejects removal. A plan fails before deployment if a protected resource disappears, a binding changes, or the bucket becomes public. The production Worker uses D1 as `DB`, R2 as `MEDIA`, and two plain bindings named `ORIGIN` and `CLERK_URL`. Keep `PHONE_KEY`, `NETWORK_KEY`, `ARCHIVE_KEY` and `CLERK_SECRET_KEY` in Cloudflare Worker secrets. The upload keeps existing secret bindings in place.

The public Worker bundle contains the web files. The optional, separately reviewed sign-in backdrop is read by immutable digest from R2. The organizer can use an ignored `private/plate-rows.webp` when building locally. Upload that file alone under `site/<sha256>` and set the digest in the protected environment for hosted builds. Never send the actual file to CI. Without an override the software uses the included fictional image. A private bucket does not make this particular public web asset private.

## Owner adoption and infrastructure changes

Use a clean checkout and keep observations, requests, receipts and Alchemy state on the owner’s machine. The production operator uses the authenticated Cloudflare and Clerk connectors through Executor. No account credentials are stored in the stack. The connector handoff is operator-mediated.

1. Run `npm ci`, `npm ci --prefix infra`, `npm run build` and `npm run build:staging`. Test the built bundles.
2. Retrieve the current Worker module, settings, subdomain flags and schedules through the connector. Hash the raw module bytes without multipart delimiters. For production read D1 metadata, bucket domain settings, Worker domains, Clerk application and live instance settings. Confirm SMS regions in Clerk. Collect only the fields specified by [observe.ts](../infra/observe.ts). Exclude secret values, identities, credentials and request content. The timestamp is Unix milliseconds.
3. Normalize the observation and review both the resource comparison and the Alchemy plan. The example below uses an ignored evidence file for an existing production deployment. To run it for staging, change the stage. For an initial staging Worker only, verify the service is absent and supply a timestamped observation with an empty resources object.
4. Inspect every planned action and the plan digest. For an infrastructure change, require a reviewed PR and owner approval. Never record a guessed observation or copy the desired configuration into the observed state.

```sh
export COMPAIR_STAGE=production COMPAIR_TRANSPORT=executor
export ALCHEMY_TELEMETRY_DISABLED=1
node infra/observe.ts ".build/evidence-$COMPAIR_STAGE.json" ".build/observed-$COMPAIR_STAGE.json"
export COMPAIR_OBSERVED="$PWD/.build/observed-$COMPAIR_STAGE.json"
npm run plan --prefix infra
(cd infra && node_modules/.bin/alchemy plan --stage "$COMPAIR_STAGE")
```

For an approved connector operation, set `COMPAIR_APPROVE` to the exact plan digest, then run the following command.

```sh
(cd infra && node_modules/.bin/alchemy deploy --stage "$COMPAIR_STAGE" --yes)
```

The [transport](../infra/transport.ts) writes a private request under `.alchemy/exchange/<stage>/<digest>/`. Inspect its kind, target and previous state. Recheck the resource before applying. Execute only the requested operation through the corresponding authenticated connector. For Worker code use the exact module from `.build`, the declared bindings, and the metadata in [cloudflare.ts](../infra/cloudflare.ts). Keep secret bindings and existing domains. For schedules or Clerk changes, review the exact provider-level differences and read them back after applying them.

Re-fetch the live settings and bytes. Only after verification write the matching `<kind>.receipt.json` containing the request nonce, approval digest and `verified: true`. The process times out without a matching receipt. Refresh the observation and require a no-change plan. A receipt is an owner assertion, so keep the exchange directory and machine trusted. Inspect the live state after any interrupted run. Never retry an unknown operation blindly.

## GitHub approvals and protected releases

A PR runs [Verify](../.github/workflows/verify.yml) with read-only repository permissions. No environment secrets or cloud sessions are available. The only uploaded artifact is the fictional browser demo. Main requires successful checks, owner review of contributed changes and resolved conversations. Disable force pushes and branch deletion. Set the repository's default Actions token to read-only, disable Actions approval of PRs and require approval for workflows from outside contributors.

Create **staging** and **production** environments. Permit the `main` branch only, exclude tags and disable administrator bypass. Set `.github/CODEOWNERS` to the repository owner for every path. Require code owner review, dismiss stale approvals and keep strict checks on main. Require all contributors to preserve branch history and published tags. A production Worker can use its database, private media and secrets, so every change to code, dependencies and workflows needs the same review.

On a personal repository the owner can delegate production dispatch to one write collaborator. The owner approves contributed code at merge. The manual production dispatch is the release approval. If a separate environment review is desired, enable required reviewers as well. Keep owner-only review in place until the [authorization check](../infra/authorize.ts) has reached protected main and the intended environment restrictions have been verified. Use separate accounts where available. Keep both Worker credentials in their respective environments and give contributors no direct cloud credentials.

Set these values on each environment.

| Name | Kind | Value |
| --- | --- | --- |
| COMPAIR_REPOSITORY | Variable | The repository owner and name separated by a slash |
| COMPAIR_INVENTORY_SHA256 | Variable | The infrastructure checksum printed by the reviewed plan for that stage |
| CLOUDFLARE_API_TOKEN | Secret | Individual Workers Editor scoped to that single existing Worker |
| COMPAIR_DEPLOYER_ID | Production secret, optional | Numeric GitHub user ID of the single additional collaborator allowed to release. Leave unset for owner-only dispatch. |
| COMPAIR_LANDING_DIGEST | Production secret, optional | Reviewed public backdrop’s SHA-256 in R2 |
| COMPAIR_REQUIRE_LANDING | Production variable, optional | Set to 1 to fail the build if the backdrop reference is absent |

A release credential needs no separate D1, R2, DNS or Clerk permission. [Cloudflare’s Worker role documentation](https://developers.cloudflare.com/workers/authorization/workers/) explains why deployed code can still use every attached binding. Never grant friends production Worker access. Staging is a standalone script with zero bindings, zero scheduled jobs, local fake sign-in and a fresh sample database per tab.

1. Wait for Verify on the merged main commit. Copy its full SHA.
2. Under **Actions → Release**, deploy that SHA to staging. A plan alone is insufficient. Inspect the live Worker check. Try voting, undo, unlock and admin preview on the shared staging site.
3. The owner or designated collaborator starts a fresh production run with the same SHA. The job verifies the GitHub actor ID, rejects reruns and checks for a successful staging deployment of that SHA in the same repository and workflow. It checks main again, reads the existing Worker, rejects other-service access and drift, runs Alchemy, and verifies the resulting module and bindings.
4. If the infrastructure checksum changed, stop. Review the full infrastructure plan, apply approved changes through the owner connector and refresh the checksum only after live verification. GitHub’s release stack has authority to update one Worker.

To revoke a release grant, remove `COMPAIR_DEPLOYER_ID` from the production environment, cancel outstanding release jobs and check the last deployed revision. Revoke repository collaboration and contest report access separately.

Keep credentials out of repository secrets, fork workflows and pull-request jobs. Rotate each scoped token ahead of its expiration. For an emergency rollback, suspend releases, restore the last verified Cloudflare Worker version and re-check its bindings, data and asset versions. Reconcile Alchemy with fresh observations before the next release. Use a reviewed forward migration for schema issues.

Releases before the People page treat any nonzero `people.credits` as public credit. Before rolling back past it, run `UPDATE people SET credits=0 WHERE credits<0` so hidden members are not named in contributor standings.
