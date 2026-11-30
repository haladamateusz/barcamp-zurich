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
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).

## Talk submissions

`/talk-submission` sends the talk title, speaker name and one optional HTTPS link to `POST /api/submissions`. The Worker validates the form and verifies the Turnstile token before writing to D1. The same form can be retried without creating a second talk. The form collects no email address.

### Local development

1. Run `npx wrangler d1 migrations apply DB --local`. In local D1, set `talk_submissions_open = 1` on the published event that should accept talks.
2. Start the app with `astro dev --background` and open `/talk-submission` on localhost. The dev server uses [Cloudflare's Turnstile test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) by default. Develop against local D1 and use a separate D1 database for any deployed preview that needs sample data.

### Production

1. Apply the migrations to production D1 with `npx wrangler d1 migrations apply DB --remote` before deploying the Worker.
2. Create a managed [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/) for the form's public hostname. Add `TURNSTILE_SITE_KEY` and `TURNSTILE_HOSTNAME` (the exact hostname, without a scheme or port) under `vars` in Wrangler configuration. Store its secret with `npx wrangler secret put TURNSTILE_SECRET_KEY`.
3. Set `talk_submissions_open = 1` on the published event in production D1 when ready. Set it back to `0` to close the form. If several published events are open, the earliest event is selected.

Review submissions in the Cloudflare dashboard. Talks are private by default. Set a talk's `published` flag to `1` when it is ready to appear on the ballot.
