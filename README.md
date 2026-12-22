<div align="center">

<img src="public/icon-192.png" width="88" alt="">

# Compair

**Settle any “which one is better?” with your group chat.**<br>
The open-source app that runs [plates.askachatbotbro.com](https://plates.askachatbotbro.com).

[![Verify](https://github.com/alexjamesgodfrey/compair/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/alexjamesgodfrey/compair/actions/workflows/verify.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-132f50.svg)](LICENSE)
[![Node 24.13+](https://img.shields.io/badge/node-24.13%2B-12835b.svg)](package.json)
[![Runs on Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-bf381d.svg)](docs/deployment.md)

[Live demo](https://compair-staging.alexjamesgodfrey.workers.dev/) · [Run it locally](#run-it-locally) · [Host your own](docs/setup.md) · [How ratings work](docs/ranking.md) · [Contribute](CONTRIBUTING.md)

<img src="docs/images/vote.webp" width="820" alt="Voting between two illustrated license plates. Each choice shows both new ratings.">

</div>

Compair turns a pile of photos into a proper competition. People pick a favorite from two at a time, and every vote refits an Elo-style rating for the whole field. It started as a way for one group chat to crown the best license plate of the year.

> Everything pictured here is the fictional demo contest. The real group’s photos, names and votes are private and are not in this repository.

## See it work

**People** ranks everyone by the plates they found. Switch the stat and the whole field races to its new order. Open anyone’s profile, or run a best-of-seven between two garages.

<img src="docs/images/people.webp" width="820" alt="The People page. Avatars race to new positions, a profile opens and a head-to-head series plays out.">

| Rankings | Stats | Trophies |
| :---: | :---: | :---: |
| <img src="docs/images/rankings.webp" alt="Rankings with a podium and top ten table"> | <img src="docs/images/stats.webp" alt="Stats with an interactive Elo distribution"> | <img src="docs/images/trophies.webp" alt="Trophy case with twelve awards"> |

Made for the phone it will be opened on.

<p align="center">
  <img src="docs/images/phone-vote.webp" width="23%" alt="Voting on a phone">
  <img src="docs/images/phone-rankings.webp" width="23%" alt="Rankings on a phone">
  <img src="docs/images/phone-people.webp" width="23%" alt="People on a phone">
  <img src="docs/images/phone-stats.webp" width="23%" alt="Stats on a phone">
</p>

## Features

- **Quick voting.** Tap a card or use the arrow keys. `D` draws and `U` undoes. The next pairs load ahead of time.
- **Ratings you can check.** A regularized Bradley–Terry fit on the Elo scale, with uncertainty, ties and the history behind every score.
- **Fair matchups.** The picker favors close calls and plates with fewer votes, and rotates who posted them.
- **Results you earn.** Standings unlock after ten votes. You choose the number.
- **Private by default.** Members sign in with an invited phone number. Guests see redacted photos.
- **An honest ledger.** Votes are append-only. Organizers can exclude or restore a voter with a recorded reason.
- **Backups that get tested.** The three newest encrypted copies are kept, with an offline restore command.

## Run it locally

You need [Git](https://git-scm.com) and [Node.js 24.13 or newer](https://nodejs.org). No accounts, keys or cloud services.

```sh
git clone https://github.com/alexjamesgodfrey/compair.git
cd compair
npm ci
npm run dev
```

Open <http://127.0.0.1:5173> and choose **Start voting**, **Explore rankings** or **Try admin**. Refresh after an edit to see it.

There are three ways to run it:

| | Command | What you get |
| --- | --- | --- |
| **Demo** | `npm run dev` | The whole app in one browser tab, with 72 illustrated plates, eight fictional members and their votes. Sign out to reset. |
| **Local server** | `npm run dev:server` | The real server code with an in-memory database at <http://localhost:4187>. Sign in as several people at once, in separate windows. Restart to reset. |
| **Docker** | See below | The demo, without installing Node. |

For the local server, sign in with any number from `(202) 555-0101` to `(202) 555-0116` and the code `424242`. No text is sent.

```sh
docker build -t compair https://github.com/alexjamesgodfrey/compair.git
docker run --rm -p 127.0.0.1:5173:5173 compair
```

To run a real contest with your own photos and sign-in, follow [Hosting a season](docs/setup.md). It uses Cloudflare Workers, D1 and R2, with Clerk for phone verification.

## How it works

```mermaid
flowchart LR
  A[React app] -->|vote| B[Cloudflare Worker]
  C[Clerk] -->|verified phone| B
  B --> D[(D1 ledger)]
  B --> E[(Private R2<br>photos and backups)]
  D -->|refit every vote| F[Ratings]
  F --> A
```

The demo runs this same Worker code in the browser, with SQLite in place of D1.

| Folder | What’s inside |
| --- | --- |
| [`web`](web) | React interface |
| [`src`](src) | Worker, sign-in checks, ledger, rating model and backups |
| [`config`](config) | Contest name, dates, colors and rules |
| [`demo`](demo) | Fictional artwork and in-browser contest |
| [`migrations`](migrations) | Database tables and guards |
| [`infra`](infra) | Deployment plans and release checks |
| [`scripts`](scripts), [`test`](test) | Tooling, and the unit, server, browser and recovery tests |

### Is this really what runs the live site?

Yes. Production deploys only from tested commits on `main` in this repository. A few things stay out of it: the group’s photos, votes and phone numbers, the secret keys, and the photo collage behind the live sign-in page. A clone uses illustrated plates in its place.

## Make it yours

Change the title, dates, colors and rules in [`competition.json`](config/competition.json), then run `npm run brand` to redraw the plate, wordmark and social card. Replace the icon before you publish your own version. It is Apple artwork and the MIT license doesn’t cover it. See [NOTICE](NOTICE.md).

## Contributing

Bug fixes, ideas and new kinds of contests are welcome. Start with [CONTRIBUTING](CONTRIBUTING.md), or [open an issue](https://github.com/alexjamesgodfrey/compair/issues/new/choose). Please report security problems [privately](SECURITY.md).

```sh
npm run check && npm test          # types and unit tests
npx playwright install chromium webkit
npm run test:ui                    # full browser suite
```

More guides: [Add photos to a contest](docs/adding-plates.md) · [Deploy](docs/deployment.md) · [Back up and restore](docs/recovery.md) · [Benchmarks](docs/benchmark.md)

## License

[MIT](LICENSE). Third-party fonts, icons and artwork are listed in [NOTICE](NOTICE.md).
