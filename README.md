# Compair

Run a private photo competition. Each voter picks a favorite from two entries. Compair refits the standings after each choice and briefly shows both ratings and their signed changes.

[Try the fictional contest](https://compair-staging.alexjamesgodfrey.workers.dev/) · [Add plates](docs/adding-plates.md) · [Contribute](CONTRIBUTING.md) · [Host a contest](docs/setup.md) · [See how ratings work](docs/ranking.md)

## Run it locally

Use Node 24.13 or newer and npm.

```sh
git clone https://github.com/alexjamesgodfrey/compair.git
cd compair
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. Choose **Start voting**, **Explore rankings** or **Try admin**. The demo has 72 illustrated plates, fictional members, example reactions, votes, history and admin tools. It uses SQLite in the browser and makes no authentication or API requests. Reload to resume in the same tab. Sign out to reset the demo. No accounts or local exports are needed.

## Add photos to a running contest

Authorized publishers can use the [photo guide](docs/adding-plates.md) or ask a local coding assistant to follow [AGENTS.md](AGENTS.md). Run `npm run plates:connect` from a trusted clone, then pair your computer in **Account → Plate uploads**. You can also review and publish one prepared file directly in Account. Photos stay out of git. No code deployment or cloud credentials are needed.

The production Worker keeps the three most recent verified encrypted database backups in private R2. See [recovery](docs/recovery.md) for the schedule and offline restore checks.

## What voters see

- Each choice shows the entire photo and a plate close-up together. Tap either card or press the matching arrow key. Draw (D) counts as a tie. Undo (U) brings back the previous pair in its original order.
- A signed-in refresh restores the current screen and any unexpired ballot. Anonymous reactions come from the displayed shot. The uploader avatars appear together with the new ratings after a vote or draw is saved. Reduced motion shows the final values immediately.
- The browser prepares up to three pairs ahead, including both photos and close-ups for original members. After each round, keep voting or open the standings.
- Everyone can vote on their own plates. These votes count equally. The picker balances exposure across plates, rotates contributors and avoids showing the same plate again in the next two matchups when possible.
- The first ten active choices unlock Rankings, Stats, Activity and individual score histories. Undoing the tenth relocks them. The threshold is configurable.
- Drag across the live Elo distribution to inspect a plate, use the arrows to step through ties or select a standard deviation band to see how many plates fall inside it.
- The board shows coverage, provisional results, ties and score uncertainty. Voters can inspect opponents, member choices and their own agreement with the group. People compares everyone’s plates and voting. By default it names a contributor only to the original group. Each member can open that up or hide it in Account.
- In Account, edit your username, shuffle the random racing helmet or upload a photo. Avatars accompany names in contributor standings, activity, vote histories and admin tools. Only the uploader and original group see a profile photo. Other voters see illustrations and redacted scenes.
- The organizer can invite people, open enrollment, preview corrections, restore excluded votes, inspect revisions and download a ranked sequence.

Compair uses a regularized Bradley–Terry model on the Elo scale. Every displayed vote change compares the complete fit immediately before that event with the complete fit immediately after it. The [ranking notes](docs/ranking.md) describe the algorithm and its limitations.

## Project layout

| Path | Purpose |
| --- | --- |
| [config](config) | Competition copy, dates, branding, access threshold and rating settings |
| [web](web) | React screens, sign-in, voting, results and administration |
| [src](src) | Cloudflare Worker, authentication, ledger, model, history and backup |
| [migrations](migrations) | D1 tables, views, indexes and transactional guards |
| [demo](demo) | Fictional artwork and in-browser contest |
| [infra](infra) | Alchemy resources, adoption, protected plans and release transport |
| [test](test) | SQLite, workerd, browser and recovery tests |
| [scripts](scripts) | Branding, builds, demo, import, restore, compilation and simulation |

## Make it yours

Edit [competition.json](config/competition.json). Use `npm run brand` to regenerate the illustrated plate, wordmark and social card. The example uses the Plates brand. Supply your own icon with `COMPAIR_ICON=path/to/icon.png npm run brand`. Review the [rights notice](NOTICE.md) before redistributing artwork.

The public infrastructure file intentionally includes this installation’s nonsecret service names, domains, public Clerk key and resource IDs. Use your own settings for a fork. Running the demo never connects to those resources. The [deployment guide](docs/deployment.md) covers protected releases and adoption of existing resources.

## Tests

```sh
npm run build
npm test
npm run test:worker
npm run test:release
npm run build:staging
npm run test:staging
npm ci --prefix infra
npm run check:infra
npx playwright install chromium webkit
npm run test:ui
```

The browser suite checks small phones, a folded and open Duo, tablets, landscape, desktop, keyboard operation, motion preferences, errors, accessibility, voting and admin corrections. All tests run locally with generated data. See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete checks.

Original software is [MIT licensed](LICENSE). See [NOTICE.md](NOTICE.md) for third-party materials and branding.
