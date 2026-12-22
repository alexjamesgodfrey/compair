# How Compair ranks entries

Each vote records a win or a draw. Either counts once toward the unlock threshold. Historical skips and abandoned assignments contribute no outcome. A vote remains active until undone or until a moderator excludes its voter. Restoration replays the same historical comparisons. Submitted reactions are separate from votes.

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

For a draw the comparison term is the average of the two possible win terms. Each plate gets half the outcome weight, one appearance, one draw and no win or loss. A tie between equally rated entries leaves their ratings unchanged. A tie between unequal entries brings their estimates closer. Both get a signed change from the actual fit. W–L–D displays wins, losses and draws. Agreement and win–loss splits exclude draws.

The ledger records a draw as a choice with `is_draw=1` and no winner. The voting guard rejects a choice with a missing winner unless it is explicitly a draw. Version 3 keeps the same model for decisive votes. Pre-existing version 2 receipts and snapshots remain immutable.

A standard normal prior keeps scores finite for undefeated entries and sparse graphs. Deterministic ordering, stable softplus evaluation and a damped Newton solver with preconditioned conjugate gradients make the result reproducible. Each snapshot records model and policy versions, active event IDs, settings, tolerance, iteration count, residual, timestamp and ledger watermark. The app estimates standard deviations with the inverse regularized Hessian. Similar point estimates can share a rank. Unseen plates remain unranked.

The [receipt calculation](../src/receipts.ts) reconstructs the active ledger through a specific event ID. The two displayed changes compare a fit ending at that choice with the fit immediately before it. Later simultaneous votes, undos and corrections do not rewrite that receipt. Other plates can shift during a full refit, so the two changes need not sum to zero.

## Live distribution

Stats uses the same unlock and [scores](../web/distribution.ts) as Rankings. Each plate with at least one active result contributes one observation, including provisional plates. The standard deviation is the population spread across these ratings. The uncertainty shown on a plate's detail page estimates the precision of that individual rating.

Bars count plates in equal-width Elo intervals. The line shows a fitted normal density scaled by the number of plates and the interval width. The ±1σ, ±2σ and ±3σ selectors count actual plates within each inclusive range. The percentile gives half credit for equal ratings. When all scores are equal, the chart shows a single bar and omits the undefined normal fit and standardized distance.

Dragging selects the nearest Elo rating. Arrow keys or the adjacent buttons visit each plate, including ties. The selected plate follows its ID as ratings change. Stats checks for a new snapshot every three seconds while visible during voting.

## Assignments

Everyone votes from the same pool, including their own entries. A decision about your own photo has exactly the same weight as any other decision. Neither the voter's identity nor their choice of avatar affects an entry's score. The [ledger](../src/ledger.ts) rejects invalid winners, expired ballots and repeated responses. Each voter can hold one ballot. Normal assignments randomize sides, are unique for that voter and are reserved against simultaneous assignment to another voter.

Ballots omit uploader avatars and their seeds. A successful vote or draw returns the two portraits with the rating receipt, keyed to the primary shots. Only original members receive uploaded portraits. Other voters see illustrations. Undo restores the question marks.

Undo applies only to the last active decision. It queues the original pair and its order ahead of the pair currently on screen. The next deal has a new ballot ID, expiration and prediction. A one-use reference to the previous assignment authorizes this replay even when someone else now holds that pair. Multiple undos work backward. Voting again brings the displaced pairs forward in order. All other eligibility checks still apply.

The [scheduler](../src/upcoming.ts) plans up to three additional pairs from the current fit. For locked accounts, these short-lived previews authorize primary crops. Members on the original group list can also preload full scenes. Each image request checks membership and ballot access. They expire with the ballot that requested them and create no assignment or vote events. Each new assignment checks eligibility and prior exposure, randomizes sides and computes its probability from the latest read of the ledger. This means the next few comparisons may reflect an earlier selection of opponents. Neither previewing an image nor its Messages reactions contribute to a rating.

For each new matchup, the scheduler prefers photos from two different contributors. It then tries to avoid a third consecutive appearance by one contributor, followed by avoiding individual plates from the previous two matchups. The contributor is the person who submitted the first approved photo, the one shown on the ballot. A small or nearly exhausted contest can still use any otherwise eligible pair. Undo restores the exact previous matchup.

The scheduler also compares each contributor's recent appearances to their share of the catalog. In a ten-choice round, someone who submitted three of thirty plates has a target of two of the twenty photo slots. The target rounds up to the next whole slot. Each appearance above that target subtracts 1.5 from a candidate's selection score. A new or rarely seen plate can still take priority. This window slides forward one choice at a time, includes queued matchups and does not reset at the rankings screen. Multiple shots of one entry count only once toward the catalog share.

These preferences affect which pairs appear, never the weight of a vote. Within equally varied matchups, unseen entries and disconnected comparison groups get priority. The scheduler favors comparisons expected to reduce uncertainty. It uses the quantity below, with p from the current fit.

```text
log(1 + p × (1 - p) × Var(s_A - s_B))
```

The policy discounts recent and pending exposures, rewards coverage and puts extra weight near the podium and top ten. One in five slots emphasizes exploration. The final 24 hours increase the boundary weight. Individual preferences and fatigue can still bias outcomes. See the [seeded benchmark](benchmark.md).

## What counts as evidence

At the defaults, entries with fewer than four decisions or three distinct voters are provisional. Unlocking results after ten personal choices does not establish the accuracy of the group ranking. The divisiveness view describes observed splits. Estimated uncertainty measures how little is known about an entry’s skill. The member view uses broad tiers for sparse histories. Agreement compares outcomes to a refit excluding the selected voter.

The admin review checks response timing, bursts, support concentration, participation share, repeated shared preferences, network overlap and the largest movement when leaving one voter out. An alert is an invitation to inspect evidence. Every exclusion or restoration requires a fresh preview and an explicit reason. No alert changes the scores on its own.

The [voting guard](../migrations/0007.sql) applies the deadline during writes. A complete snapshot must match the active ledger and the previous snapshot when it is inserted. At close, the first final snapshot is revision one. Later corrections publish linked revisions. See [recovery and compilation](recovery.md).

## References

- [Bradley and Terry, 1952](https://doi.org/10.1093/biomet/39.3-4.324)
- [Hunter, 2004](https://doi.org/10.1214/aos/1079120141)
- [Wauthier, Jordan and Jojic, 2013](https://proceedings.mlr.press/v28/wauthier13.html)

## People

A garage is every plate one person entered. Its rating is the average of its rated plates, weighted by the votes on each plate, together with 40 imaginary votes at the 1500 base. That is about ten typical plates. It keeps a couple of lucky uploads from outranking a deep collection. Best five averages the top five plates and counts an empty spot as 1500.

Plate GOAT combines four contributor metrics: Garage rating (35%), Output (20%, plate count), Aces (25%, the existing best five average) and Thumbs (20%, Thumbscore). Garage, Output and Aces are converted to 0–100 percentiles among visible contributors with rated plates. Equal values share the midpoint of their positions; a single eligible contributor or an entirely tied metric receives 50.

Thumbs has four views: Total (all reactions), Rate (reactions per plate), Hits (reactions on the five most-reacted-to plates, empty slots zero), and Thumbscore. Thumbscore combines their tie-aware percentiles among visible contributors with at least one plate: 25% Total, 25% Rate and 50% Hits. Plate GOAT uses that composite directly, without re-ranking it. People without a rated plate are not ranked in Plate GOAT, and people without visible plate credit have no contributor score. This is a separate contributor leaderboard; neither reactions nor Plate GOAT alter individual plate Elo or voting eligibility.

Taste compares each voter with a refit that excludes all of their choices, the same measure Activity uses. It needs ten comparable votes. Fans and rivals need three matchups. Matchups between two plates in one garage are left out of both. The arrows compare garage ratings with the last snapshot at least a day old.

The head-to-head percentage averages the model’s win chance over every pairing of the two garages. The series is a browser simulation that uses those chances. It never records a vote.

`people.credits` decides who sees a member’s plates by name. The default, 0, is the original group. 1 is every voter and −1 is nobody else. Voting activity stays visible to every voter who has unlocked results.
