# Astro Starter Kit: Minimal

```sh
npm create astro@latest -- --template minimal
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
├── src/
│   └── pages/
│       └── index.astro
└── package.json
```

Astro looks for `.astro` or `.md` files in the `src/pages/` directory. Each page is exposed as a route based on its file name.

There's nothing special about `src/components/`, but that's where we like to put any Astro/React/Vue/Svelte/Preact components.

Any static assets, like images, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run seed-local`      | Cleans and seeds local D1 voting data             |
| `npm run reset-ballot`    | Reopens today's local ballot for one hour         |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run test:e2e`        | Run the voting flow in Chromium against a fresh local Worker |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).

## Talk voting

`/vote` opens today's ballot in Europe/Zurich. Share `/vote?poll=<poll-uuid>` for a specific ballot.
`/vote/results?poll=<poll-uuid>` is the public chart for that ballot. It shows all talks for the event
with zero votes from the start and updates over WebSockets after each vote.
The same Worker deploys the `VOTE_RESULTS` Durable Object binding and keeps ballots in D1.

Run `npm run seed-local` to apply local D1 migrations and delete votes and talks outside
today's Zürich ballot. If today's ballot is missing, the command creates a one-hour demo
ballot with 15 talks and sample votes. It also tops up existing demo ballots to 15 talks
while keeping their voting window, talks, and votes.

Run `npm run reset-ballot` to reset the voting window of today's existing local ballot
to one hour starting now. The command updates only the opening and closing times.
The ballot and results each show five talks at a time in a scrollable list.

Start Astro separately with `npm run dev -- --background`. Open `/vote` and `/vote/results`
in separate tabs and cast a vote to check that the chart updates without a reload.

### Browser test

Run `npx playwright install chromium` once, then run `npm run test:e2e`.
The test builds the Worker and starts it with a fresh local D1 database. It stubs
Turnstile, submits five talks through the form, and checks the sixth submission's
rate-limit screen. Separate browser sessions cast votes while the results page
stays open, and the test verifies WebSocket delivery, bar growth, and rank movement.
To watch the flow in a browser window, run `npm run test:e2e -- --headed`.

Apply the voting schema to the local D1 database with
`npx wrangler d1 migrations apply DB --local`. Apply it with `--remote` when rolling out the route.

For each ballot, use an existing published event and add one `vote_polls` row for that day and event with `opens_at` and `closes_at` as Unix seconds. Open talk submissions for the same event. The ballot includes every talk with that `event_id` as soon as the talk is saved.

D1 generates a UUID for each new event, talk, and poll when you omit its `id`. Use those UUIDs when creating related rows.

D1 accepts one ballot per poll and browser cookie, with one to three distinct talks per ballot. Each selected talk adds one vote to the results. A different browser or cleared cookie permits another ballot. Vote rows store the poll UUID, the chosen talk, and a hash of the random poll-specific token. Keep cookie headers and vote request bodies out of logs.

To tally a closed ballot in D1, use the event date in this query:

```sql
SELECT talks.title, talks.speaker_name, COUNT(*) AS votes
FROM talk_votes
JOIN talks ON talks.id = talk_votes.talk_id
WHERE talk_votes.poll_id = '<poll-uuid>'
GROUP BY talks.id
ORDER BY votes DESC, talks.rowid;
```

## Talk submissions

`/submit-talk` sends the talk title, speaker name, optional company name, one optional HTTPS link, and two optional website publication permissions to `POST /api/submissions`. The Worker validates the form and verifies the Turnstile token before writing to D1. The same form can be retried without creating a second talk. The form collects no email address.

### Local development

1. Run `npx wrangler d1 migrations apply DB --local`. In local D1, set `talk_submissions_open = 1` on the published event that should accept talks.
2. Start the app with `astro dev --background` and open `/submit-talk` on localhost. The dev server uses [Cloudflare's Turnstile test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) by default. Develop against local D1 and use a separate D1 database for any deployed preview that needs sample data.

### Production

1. Apply the migrations to production D1 with `npx wrangler d1 migrations apply DB --remote` before deploying the Worker.
2. Create a managed [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/) and authorize each public hostname in the widget settings. Add `TURNSTILE_SITE_KEY` and `TURNSTILE_HOSTNAME` under `vars` in Wrangler configuration. Use a comma-separated list of exact hostnames without schemes or ports. Store the widget secret with `npx wrangler secret put TURNSTILE_SECRET_KEY`.
3. Set `talk_submissions_open = 1` on the published event in production D1 when ready. Set it back to `0` to close the form. If several published events are open, the earliest event is selected.

Review submission permissions in the Cloudflare dashboard. Check that `allow_talk_publication` is `1` before featuring the title and speaker name elsewhere on the website. Check that `allow_photo_publication` is `1` before posting a photo of the speaker. A value of `0` means the form recorded no permission, including for submissions received before the checkboxes were added.
