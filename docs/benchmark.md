# Simulated seasons

Run `npm run benchmark -- 48 5` for 48 seeds with up to five workers. The [simulation](../scripts/benchmark.mjs) uses the current model, assignment policy and review rules, including contributor rotation. Both strategies now allow voters to judge their own entries. The cache key includes the code, round length and rating parameters. Running the script replaces `docs/benchmark.json` with the new aggregate results.

The [published results](benchmark.json) and table below are a historical baseline from model and policy version 2, before contributor rotation and voting on your own entries. They contain synthetic statistics only.

Each seed draws 195 independent standard-normal skills and simulates five scenarios for two policies. The baseline samples uniform eligible pairs. The adaptive policy recomputes a fit for every assignment. Both account for prior assignments, outstanding reservations, random skips and abandonment. Only the historical runs excluded each voter's own plates. The last 15% of choices simulate the final-day weighting.

The table shows the mean number of true top-ten entries recovered out of ten.

| Scenario | Choices | Adaptive | Uniform |
| --- | ---: | ---: | ---: |
| Shared preferences | 130 | 1.35 | 1.56 |
| Shared preferences | 450 | 4.21 | 2.90 |
| Shared preferences | 1,300 | 6.21 | 4.83 |
| Shared preferences | 2,600 | 7.08 | 6.04 |
| Individual preferences | 1,300 | 5.69 | 4.60 |
| Uneven participation | 1,300 | 6.15 | 5.02 |
| Fatigue and side bias | 1,300 | 4.48 | 4.04 |
| Two coordinated voters | 1,300 | 0.13 | 0.10 |

At 130 choices the adaptive scheduler exposed every entry on average under shared preferences. Uniform sampling left about 50 unseen. Early coverage can come at the expense of top-ten accuracy. Accuracy at any turnout depends on the participants, their preferences and the distribution of skill.

The personal-preference scenarios add independent per-voter, per-entry offsets with a standard deviation of 0.55. The uneven scenario gives successive participants between one and 100 decisions. The fatigue scenario flattens preferences as a participant votes more and adds a side bias. Most other scenarios have 13 voters.

In the stress case, two members have disproportionately many turns, promote one entry and always oppose true top-ten plates against outsiders. Removing those voters and refitting the observed pairs recovered only 2.48 of ten for the adaptive policy at 1,300 choices. The original pairing decisions had already been affected. At 2,600 choices in all 48 adaptive runs, the review rules flagged both coordinated voters and no other participant. In the other four scenarios they flagged no participants at that checkpoint. Real voting patterns can differ, and the review signals can also flag legitimate preferences. Never use them for automatic disqualification.

The JSON reports the sample standard error of top-ten recovery, unobserved and provisional counts, voter count, abandonment, share of voters flagged by the simulation and the effect of exclusion. The simulation omits actual network signals and the separately displayed leave-one-out review threshold. Its results do not predict a particular contest.
