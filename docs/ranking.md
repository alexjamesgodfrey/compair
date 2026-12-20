# How Compair ranks entries

A vote is a single comparison. Skips and abandoned assignments contribute no outcome. A vote remains active until undone or until a moderator excludes its voter. Restoration replays the same historical comparisons. Submitted reactions are separate from votes.

## The model

The [solver](../src/model.ts) gives each entry a skill s. The probability that A beats B is

```text
P(A beats B) = 1 / (1 + exp(s_B - s_A))
rating(i)    = 1500 + 400 × s_i / ln(10)
```

At the default settings, a 400-point lead means 10-to-1 odds. The display uses Elo units. The fit is regularized Bradley–Terry. It minimizes the following objective over the current set of active decisions.

```text
sum over comparisons of log(1 + exp(skill of loser - skill of winner))
  + sum over entries of skill² / (2 × prior variance)
```

A standard normal prior keeps scores finite for undefeated entries and sparse graphs. Deterministic ordering, stable softplus evaluation and a damped Newton solver with preconditioned conjugate gradients make the result reproducible. Each snapshot records model and policy versions, active event IDs, settings, tolerance, iteration count, residual, timestamp and ledger watermark. The app estimates standard deviations with the inverse regularized Hessian. Similar point estimates can share a rank. Unseen plates remain unranked.

The [receipt calculation](../src/receipts.ts) reconstructs the active ledger through a specific event ID. The two displayed changes compare a fit ending at that choice with the fit immediately before it. Later simultaneous votes, undos and corrections do not rewrite that receipt. Other plates can shift during a full refit, so the two changes need not sum to zero.

## Assignments

The [ledger](../src/ledger.ts) rejects self-votes, repeats by the same voter, invalid winners, expired assignments and already answered pairs. A voter gets one pending ballot. A unique reservation prevents two concurrent voters receiving the same pair. The order of the photos is randomized.

The [scheduler](../src/upcoming.ts) plans up to three additional pairs from the current fit. These short-lived previews only authorize the primary crops. They expire with the ballot that requested them and create no assignment or vote events. Each new assignment checks eligibility and prior exposure, randomizes sides and computes its probability from the latest read of the ledger. This means the next few comparisons may reflect an earlier selection of opponents. Neither previewing an image nor its Messages reactions contribute to a rating.

Unseen entries and disconnected comparison groups get priority. The scheduler looks at every eligible pair and favors comparisons expected to reduce uncertainty. It uses the quantity below, with p from the current fit.

```text
log(1 + p × (1 - p) × Var(s_A - s_B))
```

The policy discounts recent and pending exposures, rewards coverage and puts extra weight near the podium and top ten. One in five slots emphasizes exploration. The final 24 hours increase the boundary weight. Individual preferences and fatigue can still bias outcomes. See the [seeded benchmark](benchmark.md).

## What counts as evidence

At the defaults, entries with fewer than four decisions or three distinct voters are provisional. Unlocking results after ten personal choices does not establish the accuracy of the group ranking. The divisiveness view describes observed splits. Estimated uncertainty measures how little is known about an entry’s skill. The member view uses broad tiers for sparse histories. Agreement compares outcomes to a refit excluding the selected voter.

The admin review checks response timing, bursts, support concentration, participation share, repeated shared preferences, network overlap and the largest movement when leaving one voter out. An alert is an invitation to inspect evidence. Every exclusion or restoration requires a fresh preview and an explicit reason. No alert changes the scores on its own.

The [voting guard](../migrations/0005.sql) applies the deadline during writes. A complete snapshot must match the active ledger and the previous snapshot when it is inserted. At close, the first final snapshot is revision one. Later corrections publish linked revisions. See [recovery and compilation](recovery.md).

## References

- [Bradley and Terry, 1952](https://doi.org/10.1093/biomet/39.3-4.324)
- [Hunter, 2004](https://doi.org/10.1214/aos/1079120141)
- [Wauthier, Jordan and Jojic, 2013](https://proceedings.mlr.press/v28/wauthier13.html)
