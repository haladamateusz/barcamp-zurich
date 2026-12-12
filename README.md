# Barcamp Zürich

The public Astro site and the Solid maintainer dashboard share a Cloudflare Worker.

## Project structure

```text
/
├── apps/site/        Astro pages, components, and configuration
├── apps/dashboard/   Solid dashboard
├── worker/           Cloudflare entry, Hono dashboard API, and backend services
├── shared/           API contracts, styles, and frontend helpers
├── public/           Static assets used by both apps
├── migrations/       D1 migrations
└── tests/e2e/        Browser tests against the combined Worker
```

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev -- --background` | Applies local D1 migrations and starts the Worker at `localhost:4321` |
| `npm run dev:dashboard`    | Starts the dashboard at `localhost:5173` |
| `npm run data:seed:local`  | Seeds local demo venues, voting data, R2 speaker photos, and participation QR codes |
| `npm run data:purge:local` | Deletes local events, venues, talks, polls, votes, speakers, speaker photos, and QR codes |
| `npm run build`           | Builds the production site and dashboard to `./dist/` |
| `npm run build:development` | Build the deployed development environment to `./dist/` |
| `npm run test:e2e`        | Run the voting flow in Chromium against a fresh local Worker |
| `npm run test:local-data` | Verify seed, QR recovery, and purge against isolated local storage |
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

Open the maintainer dashboard at `https://dash.barcamp.zuerich`. The existing Worker serves
both the public Astro site and the Solid dashboard. Old dashboard page bookmarks redirect
to their Solid equivalents after sign-in.

### Cloudflare setup

1. In **Zero Trust**, enable the **Cloudflare** identity provider if needed. Note the
   team domain, for example `your-team.cloudflareaccess.com`.
2. Go to **Access controls → Applications → Add an application** and create a
   **Self-hosted** application with public hostname entries for `dash.barcamp.zuerich`
   (leave **Path** empty), `barcamp.zuerich/dashboard`, and `barcamp.zuerich/dashboard/*`.
   Put all entries in the same application so the Worker can validate one audience.
   Select **Cloudflare** as the login method. [Application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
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

5. Attach `dash.barcamp.zuerich` as a Custom Domain on the existing Worker. Deploy the app
   and open `https://barcamp.zuerich/dashboard` in a private window. Confirm that Access
   prompts for sign-in and a maintainer lands on the Solid dashboard at `dash.barcamp.zuerich`.
   Check that an unlisted account is denied and that the public homepage remains
   reachable without signing in.

The development and production Workers share one Access application and its
maintainer policy. Configure both Workers with the same team domain and audience.
Separate Access applications remain an option if the environments later need
different authentication settings or audiences.

### Maintainer display names

If Cloudflare Access omits a maintainer's display name, open **Workers & Pages** in Cloudflare,
select `barcamp-zurich`, and go to **Settings → Variables and Secrets**. Add a **Secret**
named `DASHBOARD_DISPLAY_NAMES` and enter a JSON object that maps each lowercase Access
sign-in email to its display name.

```json
{"maintainer@example.com":"Example Maintainer"}
```

Select **Deploy** to apply the setting. Add the same secret to `barcamp-zurich-dev` if
you want it on the hosted development dashboard as well. The navbar displays the first
word of the configured name.

### Deployed development environment

The `dev` environment in `wrangler.jsonc` deploys a separate Worker,
`barcamp-zurich-dev`, serving `https://dev.barcamp.zuerich` and
`https://dev.dash.barcamp.zuerich`. Its `DB`, `SPEAKER_PHOTOS`, and `QR_CODES`
bindings point to the development D1 database and EU R2 buckets. The
`VOTE_RESULTS` Durable Objects and talk submission rate limiter also use separate
development storage and a separate rate limit namespace. Local development still
uses `wrangler.local.jsonc`.

Complete these account settings before using the deployed dashboard:

1. Add `dev.dash.barcamp.zuerich`, `dev.barcamp.zuerich/dashboard`, and
   `dev.barcamp.zuerich/dashboard/*` to the existing production Cloudflare Access
   application, keeping its current production entries and maintainer policy.
   Use that application's team domain and audience tag for the dev Worker too.
2. Create a separate Turnstile widget named `barcamp-zurich-dev`, using Managed
   mode and `dev.barcamp.zuerich` as its hostname. Its public site key is configured
   in `env.dev.vars.TURNSTILE_SITE_KEY`. Use the widget's matching secret on the
   dev Worker. The dashboard
   uses Cloudflare Access and does not need a Turnstile hostname entry.
3. Configure the development secrets (these commands prompt for values):

   ```sh
   npx wrangler secret put DASHBOARD_ACCESS_TEAM_DOMAIN --env dev
   npx wrangler secret put DASHBOARD_ACCESS_AUD --env dev
   npx wrangler secret put TURNSTILE_SECRET_KEY --env dev
   ```

To deploy manually from the repository root:

```sh
npm run build:development
npx wrangler d1 migrations apply DB --remote --env dev --config wrangler.jsonc
npx wrangler deploy --config dist/server/wrangler.json
```

Select the environment at build time. The generated
`dist/server/wrangler.json` is already configured for development, so deploy it
without `--env dev`. A plain `npm run build` regenerates production output.
Custom Domains provision DNS and certificates for both dev hostnames. The dev
Worker disables its `workers.dev` hostname and version preview URLs.

For GitHub Actions, create a GitHub environment named `development` with the
`ENVIRONMENT_ACCOUNT_ID` variable and `CLOUDFLARE_API_TOKEN` secret. The token needs
Worker deployment, D1 migration, and Custom Domain permissions for the intended
account and zone. Pushes to `develop` run quality checks and browser tests before
building the dev Worker, applying pending D1 migrations, and deploying to Cloudflare.
Pushes to `main` deploy production through the production workflow.

You can also run **Deploy development** from the Actions tab and select a branch.
The manual run resets demo data after deployment. It deletes existing dev events,
venues, talks, polls, votes, speakers, and the contents of both dev R2 buckets,
then seeds fresh demo data. Old QR codes and event links stop working after a reset.
GitHub shows the manual trigger once the workflow is on the default branch.

Verify that the public dev homepage opens, the dev dashboard requires Access
authentication, and a test event's photos and QR codes appear only in the dev R2
buckets. To run the same reset after a manual deployment, use
`npm run data:reset:development` with Wrangler authenticated to the dev account.
This runs `npm run data:purge:development` and, after the purge succeeds,
`npm run data:seed:development`.

### Solid dashboard

The `apps/dashboard` npm workspace contains event management and event detail
pages, including live talk updates on the event day. It can create, edit, remove
and publish events, change their participation settings, and mark or remove talks.
The shared navigation, speaker directory, speaker profiles, venue directory, and
speaker photo upload and removal run in Solid.
The root build places the Solid bundle under `dist/client/__dash/` and packages
both frontends for the same Worker. The deploy workflow uses Astro's generated
`dist/server/wrangler.json`. The Worker mounts Hono for the dashboard's `/api/*`
routes and forwards live-talk WebSocket upgrades to the existing Durable Object.

Event creation also generates two SVG QR codes using `qr-code-styling`: one for
`/vote/<poll UUID>` and one for `/submit-talk/<poll UUID>`. Both use
`DASHBOARD_WEBSITE_ORIGIN`, the brand blue, the Barcamp lion, and a transparent
background. They are saved in the `QR_CODES` R2 binding under
`polls/<poll UUID>/vote.svg` and
`polls/<poll UUID>/submit-talk.svg`. Before deploying this feature, create the EU
bucket with `npx wrangler r2 bucket create barcamp-zurich-qr-codes --jurisdiction eu`.
Local development and tests use an emulated bucket.

The dashboard QR icons open the public Astro pages `/vote/<poll UUID>/qr` and
`/submit-talk/<poll UUID>/qr`. Each page displays the QR on the site's light or
dark background. The QR encodes the form URL without `/qr`. Draft events and
closed participation controls do not expose a QR on these pages.

Authenticated maintainers can `POST /api/events/<event UUID>/qr-codes` to generate
missing codes for existing events, update older designs, or retry an interrupted
generation. Codes with matching destinations and the current design are reused.
The response contains links to `GET /api/events/<event UUID>/qr-codes/vote` and
`.../submit-talk`, which serve the current SVG design, generating it on read for
older stored codes. Event creation only returns success after both objects are
stored. Retrying with the same `request_id` repairs a partial save without
creating a new event or poll. Removing an event schedules deletion of its QR codes.

The dashboard serves Swagger UI at `/api/docs` and the OpenAPI document at
`/api/openapi.json`. Both use the existing Cloudflare Access session. For local
development, open `http://localhost:5173/api/docs` while both dev servers are running.

For local development, start the Worker with `npm run dev -- --background`.
This applies pending migrations to the local D1 database before Astro starts.
Then run `npm run dev:dashboard` and open `http://localhost:5173`. Vite forwards
dashboard API requests to the local Worker, which uses the same local D1 data as Astro.
If Astro is already running when new migrations arrive, apply them with
`npm run db:migrate:local`.

For another deployment, set `DASHBOARD_HOST` to its dashboard hostname and
`DASHBOARD_WEBSITE_ORIGIN` to its public website origin. The Worker validates
the Access audience before serving dashboard pages, assets, or API responses.
Keep the legacy paths in the Access application so old page links can redirect
after sign-in and existing photo URLs remain protected.

### Local setup

1. Use the Node version in `.node-version` and install dependencies with `npm ci`.
2. If Astro is already running, stop it with `npm run astro -- dev stop`. Start it
   with `npm run dev -- --background`. This selects `wrangler.local.jsonc`,
   which enables a fake maintainer identity for the Astro development server on a
   loopback hostname.
3. Start the Solid app with `npm run dev:dashboard`. Open `http://localhost:5173`.
   The old local link `http://localhost:4321/dashboard` redirects to the Solid Events page.
4. Use staging to test Cloudflare's actual sign-in flow.

## Talk voting

Share `/vote/<poll-uuid>` to let attendees vote. The event dashboard links to that page
when voting is open. The public chart is at `/vote/<poll-uuid>/results`.
Previously shared links using `?poll=<poll-uuid>` redirect to the new pages. The
chart shows all talks from the start and updates over WebSockets after each vote.
The same Worker deploys the `VOTE_RESULTS` Durable Object binding and keeps polls in D1.

Run `npm run data:seed:local` to apply local D1 migrations. If there is no poll for any of
today's Zürich events, the command removes current and upcoming events without polls
while preserving tomorrow's demo event. It also removes
polls without events, talks without a past or poll-backed event, and votes with missing
or removed references. It then creates a closed demo poll with 15 talks and sample
votes. Each run schedules today's demo event up to three hours ahead, within the
same Zürich calendar day. It tops up the poll to 15 talks and keeps its voting setting
on repeat runs. If tomorrow's date is available, the command prepares a published demo
event at 10:00 with a closed poll. When that event's date arrives, the next seed run
uses it as today's voting demo and keeps its voting setting.
It seeds three published past events on unoccupied Zürich dates, each with three to
eight talks, a closed poll, and sample votes. Demo events get randomized venue names.
Rerunning the seed reuses the past events and the upcoming event for the same date,
and replaces any fixture's original `Test venue` placeholder.

The seed also generates both participation QR codes for every local poll with an
event, including previously created polls. It uses the same generator as the Worker
and stores the SVGs in the local `QR_CODES` bucket. The codes link to
`http://localhost:4321/vote/<poll UUID>` and
`http://localhost:4321/submit-talk/<poll UUID>`, using `DASHBOARD_WEBSITE_ORIGIN` in
`wrangler.seed.jsonc`. Repeated runs reuse matching codes and repair missing ones.

New demo talks get randomized consent for talk and photo publication. The seed
fetches Pravatar portraits for consenting speakers from past demo events into local R2
and leaves one consenting speaker per newly seeded past event without a photo. Today's generated lineup
reuses some of those speakers. Rerunning the seed skips stored portraits and retries
missing ones. The dashboard serves 64, 128, and 192px WebP versions on demand. For
today's event, a speaker needs a talk from a previous Zürich calendar day as well as
consent on today's talk for their photo to appear.

Run `npm run data:purge:local && npm run data:seed:local` for a fresh demo lineup. The purge
deletes all local events and venues, including manually created ones, along with
talks, polls, votes, speakers, and the contents of both local R2 buckets (speaker
photos and QR codes). The seed recreates the demo venues before assigning them to events.

To run either script against isolated storage, set `BARCAMP_LOCAL_PERSIST_PATH` to
a separate directory. Both the D1 commands and R2 bindings use that directory;
omitting it keeps the normal shared local storage.

For production, the Worker binds to the private R2 bucket
`barcamp-zurich-speaker-photos` in the EU jurisdiction.
Maintainers can add or replace a speaker’s photo from **Upload photo** on an eligible
dashboard talk card. The form accepts JPEG, PNG and WebP files up to 5 MB and stores
a WebP version in R2. The photo follows the speaker across talks that meet the
publication rules. **Remove photo** deletes the current image from R2 and clears it
from all of the speaker’s talks.

The poll and results each show five talks at a time in a scrollable list.

Start Astro with `npm run dev -- --background` and turn on **Voting** for today's
demo event in the dashboard. Open the voting and results links in separate tabs and
cast a vote to check that the chart updates without a reload.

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

Saving a new event creates one closed poll. Multiple events and polls can share the
same Zürich calendar date. Events can be rescheduled after voting starts with the
same poll link and votes. For an older event without a poll, add a `polls` row with its
`event_id`. The **Voting** switch controls whether visitors can vote on a public
event. The poll includes every talk attached to the event.

Migration 0019 removes the transitional `polls.day` column and its triggers.
The Worker still uses `legacy_voter_day` for voter cookies issued before
poll-specific voting. After applying migration 0019, roll back only to Worker
versions that already use poll-specific voting.

D1 generates a UUID for each new event, talk, and poll when you omit its `id`. Use those UUIDs when creating related rows.

D1 accepts one submission per poll and browser cookie, with one to three distinct talks per submission. Each selected talk adds one vote to the results. Removing a talk deletes those votes. A browser whose only choice was removed can vote again. A different browser or cleared cookie permits another submission. Vote rows store the poll UUID, the chosen talk, and a hash of the random poll-specific token. Keep cookie headers and vote request bodies out of logs.

To tally a closed poll in D1, use its UUID in this query:

```sql
SELECT talks.title, speakers.name AS speaker_name, COUNT(*) AS votes
FROM votes
JOIN talks ON talks.id = votes.talk_id
JOIN speakers ON speakers.id = talks.speaker_id
WHERE votes.poll_id = '<poll-uuid>'
GROUP BY talks.id
ORDER BY votes DESC, talks.rowid;
```

## Talk submissions

`/submit-talk/<poll-uuid>` sends the talk title, speaker name, optional company name, one optional HTTPS link, and two optional website publication permissions to `POST /api/submissions`. The Worker validates the form and verifies the Turnstile token before writing to D1. The same form can be retried without creating a second talk. The form collects no email address.

Talk submissions are available on the event's calendar day in Europe/Zurich. The form URL and API submission both require the poll UUID. The form saves talks to that poll's published event while its **Talk submissions** switch is on.

### Local development

1. Run `npx wrangler d1 migrations apply DB --local`. In the local dashboard, publish an event scheduled for today and turn on **Talk submissions**.
2. Start the app with `npm run dev -- --background` and follow **Open talk submission page** from the dashboard event. The dev server uses [Cloudflare's Turnstile test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) by default. Develop against local D1 and use a separate D1 database for any deployed preview that needs sample data.

### Production

1. Give the production `CLOUDFLARE_API_TOKEN` account-level **D1 Edit** permission alongside its existing deploy permissions. The deploy workflow applies pending migrations to production D1 and stops if a migration fails.
2. Create a managed [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/) and authorize each public hostname in the widget settings. Add `TURNSTILE_SITE_KEY` and `TURNSTILE_HOSTNAME` under `vars` in Wrangler configuration. Use a comma-separated list of exact hostnames without schemes or ports. Store the widget secret with `npx wrangler secret put TURNSTILE_SECRET_KEY`.
3. In the dashboard, turn on **Talk submissions** for a published event to enable the form on the event day. Turn the switch off to close the form early.

Review submission permissions in the Cloudflare dashboard. Check that `allow_talk_publication` is `1` before featuring the title and speaker name elsewhere on the website. Check that `allow_photo_publication` is `1` before posting a photo of the speaker. A value of `0` means the form recorded no permission, including for submissions received before the checkboxes were added.
