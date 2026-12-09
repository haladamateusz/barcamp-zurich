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
| `npm run seed-local`      | Cleans up orphans and seeds local D1 voting data   |
| `npm run reset-poll`    | Reopens today's local poll for one hour         |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run test:e2e`        | Run the voting flow in Chromium against a fresh local Worker |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

`npm run check` generates Cloudflare binding types and checks TypeScript and Astro files.
Run `npm run lint` for ESLint and `npm run format:check` for Prettier. Use
`npm run format` to apply formatting. The Quality checks workflow runs on pull
requests and alongside Playwright on pushes to `main`.

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).

## Maintainer dashboard

`/dashboard` shows the authenticated maintainer's email. Keep future admin endpoints
under `/dashboard/` so they run through the same authentication middleware.

### Cloudflare setup

1. In **Zero Trust**, enable the **Cloudflare** identity provider if needed. Note the
   team domain, for example `your-team.cloudflareaccess.com`.
2. Go to **Access controls → Applications → Add an application** and create a
   **Self-hosted** application with public hostname entries for both
   `barcamp.zuerich/dashboard` and `barcamp.zuerich/dashboard/*`. Put both entries in
   the same application so the Worker can validate one audience. Select **Cloudflare**
   as the login method. [Application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
3. Attach the existing staging maintainer policy if its allowlist matches the
   production maintainers. Otherwise, add an **Allow** policy with **Include → Emails**
   and enter their exact Cloudflare sign-in addresses. Save the application.
4. Edit the Access application and copy its **Application Audience (AUD) Tag** under
   **Additional settings**. In **Workers & Pages → barcamp-zurich → Settings →
   Variables and Secrets**, add these values as **Secret** bindings so subsequent
   Wrangler deploys retain them. [Find the audience tag](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/#get-your-aud-tag)

   | Binding | Value |
   | --- | --- |
   | `DASHBOARD_ACCESS_TEAM_DOMAIN` | Team hostname only, such as `your-team.cloudflareaccess.com` |
   | `DASHBOARD_ACCESS_AUD` | Audience tag for the production dashboard application |

5. Deploy the app and open `https://barcamp.zuerich/dashboard` in a private window.
   Confirm that Access prompts for sign-in and a maintainer lands on the dashboard.
   Check that an unlisted account is denied and that the public homepage remains
   reachable without signing in.

If you deploy a staging Worker, configure the same two bindings there with the
staging Access application's audience. Keep the production dashboard and staging
as separate Access applications so each Worker accepts only its own audience.

### Local setup

1. Use the Node version in `.node-version` and install dependencies with `npm ci`.
2. If Astro is already running, stop it with `npm run astro -- dev stop`. Start it
   with `npm run dev:local -- --background`. This selects `wrangler.local.jsonc`,
   which enables a fake maintainer identity for the Astro development server on a
   loopback hostname.
3. Open `http://localhost:4321/dashboard`. The page should show
   `maintainer@example.test`. The dashboard landing page needs no database seed or
   Cloudflare credentials.
4. To check the denied state, stop that server with `npm run astro -- dev stop`,
   start `npm run dev -- --background`, and revisit the same URL. It should return
   HTTP 403. Use staging to test Cloudflare's actual sign-in flow.

## Talk voting

`/vote` opens today's poll in Europe/Zurich. Share `/vote?poll=<poll-uuid>` for a specific poll.
`/vote/results?poll=<poll-uuid>` is the public chart for that poll. It shows all talks for the event
with zero votes from the start and updates over WebSockets after each vote.
The same Worker deploys the `VOTE_RESULTS` Durable Object binding and keeps polls in D1.

Run `npm run seed-local` to apply local D1 migrations. If there is no event linked to
today's Zürich poll, the command removes current and upcoming events without polls,
polls without events, talks without a past or poll-backed event, and votes with missing
or removed references. It then creates a one-hour demo poll with 15 talks and sample
votes. The command also tops up today's existing demo poll to 15 talks while keeping
its voting window, and adds a published demo event for tomorrow at 10:00 Zürich time.
It seeds three published past events on unoccupied Zürich dates, each with three to
eight talks, a closed poll, and sample votes. Demo events get randomized venue names.
Rerunning the seed reuses the past events and the upcoming event for the same date,
and replaces any fixture's original `Test venue` placeholder.

Run `npm run reset-poll` to reset the voting window of today's existing local poll
to one hour starting now. The command updates only the opening and closing times.
The poll and results each show five talks at a time in a scrollable list.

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
`npx wrangler d1 migrations apply DB --local`. The production deploy workflow applies pending
migrations before publishing the Worker.

For each poll, use an existing published event and add one `polls` row for that day and event with `opens_at` and `closes_at` as Unix seconds. Open talk submissions for the same event. The poll includes every talk with that `event_id` as soon as the talk is saved.

D1 generates a UUID for each new event, talk, and poll when you omit its `id`. Use those UUIDs when creating related rows.

D1 accepts one submission per poll and browser cookie, with one to three distinct talks per submission. Each selected talk adds one vote to the results. A different browser or cleared cookie permits another submission. Vote rows store the poll UUID, the chosen talk, and a hash of the random poll-specific token. Keep cookie headers and vote request bodies out of logs.

To tally a closed poll in D1, use its UUID in this query:

```sql
SELECT talks.title, talks.speaker_name, COUNT(*) AS votes
FROM votes
JOIN talks ON talks.id = votes.talk_id
WHERE votes.poll_id = '<poll-uuid>'
GROUP BY talks.id
ORDER BY votes DESC, talks.rowid;
```

## Talk submissions

`/submit-talk` sends the talk title, speaker name, optional company name, one optional HTTPS link, and two optional website publication permissions to `POST /api/submissions`. The Worker validates the form and verifies the Turnstile token before writing to D1. The same form can be retried without creating a second talk. The form collects no email address.

Talk submissions are available on the event's calendar day in Europe/Zurich. The form saves each talk under an existing published event with `talk_submissions_open = 1`. If several events qualify on the same day, the earliest is selected.

### Local development

1. Run `npx wrangler d1 migrations apply DB --local`. In local D1, set `talk_submissions_open = 1` on a published event scheduled for today.
2. Start the app with `astro dev --background` and open `/submit-talk` on localhost. The dev server uses [Cloudflare's Turnstile test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) by default. Develop against local D1 and use a separate D1 database for any deployed preview that needs sample data.

### Production

1. Give the production `CLOUDFLARE_API_TOKEN` account-level **D1 Edit** permission alongside its existing deploy permissions. The deploy workflow applies pending migrations to production D1 and stops if a migration fails.
2. Create a managed [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/) and authorize each public hostname in the widget settings. Add `TURNSTILE_SITE_KEY` and `TURNSTILE_HOSTNAME` under `vars` in Wrangler configuration. Use a comma-separated list of exact hostnames without schemes or ports. Store the widget secret with `npx wrangler secret put TURNSTILE_SECRET_KEY`.
3. Set `talk_submissions_open = 1` on the published event in production D1 to enable the form on the event day. Set it back to `0` to close the form early.

Review submission permissions in the Cloudflare dashboard. Check that `allow_talk_publication` is `1` before featuring the title and speaker name elsewhere on the website. Check that `allow_photo_publication` is `1` before posting a photo of the speaker. A value of `0` means the form recorded no permission, including for submissions received before the checkboxes were added.
