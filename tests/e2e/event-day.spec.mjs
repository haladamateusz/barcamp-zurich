import { expect, test as base } from '@playwright/test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { http, HttpResponse } from 'msw';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { addPollTalks, openPoll, stubTurnstile, withVotingWorker } from './worker.mjs';

const test = base.extend({
	// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring for fixture dependencies.
	worker: async ({}, use, testInfo) => {
		const team = 'event-day-test.cloudflareaccess.com';
		const issuer = `https://${team}`;
		const audience = 'event-day-dashboard';
		const email = 'organizer@example.test';
		const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
		const key = { ...(await exportJWK(publicKey)), kid: 'event-day-key' };
		const token = await new SignJWT({ email })
			.setProtectedHeader({ alg: 'RS256', kid: key.kid })
			.setIssuer(issuer)
			.setAudience(audience)
			.setSubject('event-day-organizer')
			.setExpirationTime('5m')
			.sign(privateKey);

		await withVotingWorker(
			(worker) => {
				const dashboard = new URL(worker.url);
				dashboard.hostname = 'localhost';
				return use({ ...worker, dashboard, token });
			},
			testInfo,
			{
				vars: {
					DASHBOARD_ACCESS_TEAM_DOMAIN: team,
					DASHBOARD_ACCESS_AUD: audience,
					DASHBOARD_HOST: 'localhost',
				},
				handlers: [
					http.get(`${issuer}/cdn-cgi/access/certs`, () => HttpResponse.json({ keys: [key] })),
				],
			},
		);
	},
	organizer: async ({ browser, worker }, use) => {
		const organizer = await browser.newPage({
			extraHTTPHeaders: { 'Cf-Access-Jwt-Assertion': worker.token },
		});
		try {
			await organizer.route('**/*', (route) =>
				new URL(route.request().url()).origin === worker.dashboard.origin
					? route.continue()
					: route.abort(),
			);
			await use(organizer);
		} finally {
			await organizer.close();
		}
	},
});

async function addUpcomingEvent(db, title, startsAt, visibility = 1) {
	const venue = await db
		.prepare(
			"INSERT INTO venues (title, street, city) VALUES ('Event Hall', 'Teststrasse 10', 'Zürich') RETURNING id",
		)
		.first();
	return db
		.prepare(
			'INSERT INTO events (title, starts_at, venue_id, public) VALUES (?, ?, ?, ?) RETURNING id',
		)
		.bind(title, Date.parse(startsAt) / 1000, venue.id, visibility)
		.first('id');
}

async function chooseOption(page, field, option) {
	await page.getByRole('button', { name: new RegExp(`^${field}\\b`) }).click();
	await page.getByRole('option', { name: option, exact: true }).click();
}

async function chooseStart(page, date, time) {
	await page.getByRole('button', { name: /^Start date\b/ }).click();
	const grid = page.getByRole('grid');
	const day = grid.locator(`[data-type="day"][data-value="${date}"]`);
	const firstDay = await grid.locator('[data-type="day"]').first().getAttribute('data-value');
	if ((await day.count()) === 0) {
		const direction = date < firstDay ? 'Previous' : 'Next';
		await page.getByRole('button', { name: direction, exact: true }).click();
	}
	await day.click();
	await page.getByLabel('Start time', { exact: true }).fill(time);
}

async function setVisibility(organizer, visibility) {
	await organizer.getByRole('link', { name: 'Edit event' }).click();
	await chooseOption(organizer, 'Visibility', visibility);
	await organizer.getByRole('button', { name: 'Save changes' }).click();
	await expect(organizer.getByRole('heading', { name: 'Edit event' })).toHaveCount(0);
	await expect(organizer.getByText(visibility, { exact: true })).toBeVisible();
}

function skipFonts(page) {
	return page.route('https://fonts.googleapis.com/**', (route) => route.abort());
}

test('rejects invalid dashboard settings writes without changing the event', async ({
	request,
	worker,
}) => {
	const { db, dashboard, token } = worker;
	const eventId = await addUpcomingEvent(db, 'Settings validation', '2099-01-01T18:00:00Z');
	const endpoint = new URL(`/api/events/${eventId}/settings`, dashboard).href;
	const auth = { 'Cf-Access-Jwt-Assertion': token };
	const headers = {
		...auth,
		Origin: dashboard.origin,
		'Content-Type': 'application/x-www-form-urlencoded',
	};
	const enabled = 'talk_submissions_open=1';
	const readSetting = () =>
		db
			.prepare('SELECT talk_submissions_open FROM events WHERE id = ?')
			.bind(eventId)
			.first('talk_submissions_open');

	const missingOrigin = await request.patch(endpoint, {
		headers: auth,
		form: { talk_submissions_open: '1' },
	});
	expect(missingOrigin.status()).toBe(403);
	expect(await missingOrigin.json()).toEqual({ error: 'Submit this request from the dashboard.' });

	for (const [label, data] of [
		['duplicate switch', `${enabled}&talk_submissions_open=0`],
		['unknown switch', 'public=1'],
		['invalid value', 'talk_submissions_open=true'],
		['oversized body', `${enabled}${'&'.repeat(256)}`],
	]) {
		const rejected = await request.patch(endpoint, { headers, data });
		expect(rejected.status(), label).toBe(400);
		expect(await rejected.json(), label).toEqual({
			error: 'The switch could not be saved. Try again.',
		});
	}
	expect(await readSetting()).toBe(0);

	const accepted = await request.patch(endpoint, { headers, data: enabled });
	expect(accepted.status()).toBe(204);
	expect(await readSetting()).toBe(1);
});

test('can retry opening voting after a dashboard settings save fails', async ({
	organizer,
	worker,
}) => {
	const { db, dashboard } = worker;
	const title = 'Voting switch retry';
	const eventId = await addUpcomingEvent(db, title, '2099-01-01T18:00:00Z');
	const pollId = await db
		.prepare('INSERT INTO polls (event_id, voting_open) VALUES (?, 0) RETURNING id')
		.bind(eventId)
		.first('id');
	const eventUrl = new URL(`/events/${eventId}`, dashboard).href;
	await organizer.goto(eventUrl);
	await expect(organizer.getByRole('heading', { name: title })).toBeVisible();
	const participation = organizer.getByRole('region', { name: 'Participation controls' });
	const voting = participation.getByRole('switch', { name: 'Voting', exact: true });
	const form = participation.getByRole('link', { name: 'Voting (opens in a new tab)' });
	const qr = participation.getByRole('link', { name: 'Open voting QR code' });
	const alert = participation.getByRole('alert');
	await expect(voting).not.toBeChecked();
	await organizer.route(
		`**/api/events/${eventId}/settings`,
		(route) => route.fulfill({ status: 503 }),
		{ times: 1 },
	);

	await voting.click();
	await expect(alert).toHaveText('The switch could not be saved. Try again.');
	await expect(voting).toBeEnabled();
	await expect(voting).not.toBeChecked();
	await expect(form).toHaveCount(0);
	await expect(qr).toHaveAttribute('aria-disabled', 'true');

	await voting.click();
	await expect(voting).toBeChecked();
	await expect(alert).toHaveCount(0);
	await expect(form).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}`);
	await expect(qr).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}/qr`);
	await organizer.reload();
	await expect(voting).toBeChecked();
	await expect(form).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}`);
});

test('scopes dashboard talk updates and removal to the event in the URL', async ({
	request,
	worker,
}) => {
	const { db, dashboard, token } = worker;
	const { id: pollId } = await openPoll(db);
	const [talkId] = await addPollTalks(db, pollId, 'Talk in another event');
	const otherEventId = await addUpcomingEvent(db, 'Other event', '2099-01-01T18:00:00Z');
	const endpoint = new URL(`/api/events/${otherEventId}/talks/${talkId}`, dashboard).href;
	const headers = { 'Cf-Access-Jwt-Assertion': token, Origin: dashboard.origin };

	const update = await request.patch(endpoint, { headers, form: { presented: '1' } });
	expect(update.status()).toBe(404);
	expect(await update.json()).toEqual({ error: 'Talk not found.' });

	const removal = await request.delete(endpoint, { headers, form: { confirm: talkId } });
	expect(removal.status()).toBe(404);
	expect(await removal.json()).toEqual({ error: 'Talk not found.' });
	expect(
		await db.prepare('SELECT presented FROM talks WHERE id = ?').bind(talkId).first('presented'),
	).toBe(0);
});

test('stores scannable participation QR codes on creation and repairs missing codes idempotently', async ({
	page,
	worker,
}) => {
	const { db, dashboard, token, qrCodes } = worker;
	const headers = { 'Cf-Access-Jwt-Assertion': token, Origin: dashboard.origin };
	const venueId = await db.prepare('SELECT id FROM venues LIMIT 1').first('id');
	const id = crypto.randomUUID();
	const form = {
		request_id: id,
		title: 'QR event',
		starts_at: '2099-01-01T18:00',
		venue_id: venueId,
	};
	const createUrl = new URL('/api/events', dashboard).href;
	const created = await page.request.post(createUrl, { headers, form });
	expect(created.status()).toBe(201);
	const pollId = await db.prepare('SELECT id FROM polls WHERE event_id = ?').bind(id).first('id');
	await page.addScriptTag({ path: fileURLToPath(import.meta.resolve('jsqr')) });
	const versions = [];
	for (const kind of ['vote', 'submit-talk']) {
		const target = `https://barcamp.zuerich/${kind}/${pollId}`;
		const stored = await qrCodes.get(`polls/${pollId}/${kind}.svg`);
		expect(stored.customMetadata.target).toBe(target);
		expect(stored.httpMetadata.contentType).toBe('image/svg+xml; charset=utf-8');
		versions.push(stored.version);
		const endpoint = new URL(`/api/events/${id}/qr-codes/${kind}`, dashboard).href;
		const response = await page.request.get(endpoint, { headers });
		expect(response.status()).toBe(200);
		expect(response.headers()['cache-control']).toBe('private, no-store');
		const svg = await response.text();
		await test.info().attach(`${kind}.svg`, { body: svg, contentType: 'image/svg+xml' });
		expect(svg).toContain('#258dd0');
		const decoded = await page.evaluate(async (svg) => {
			const image = new Image();
			image.src = `data:image/svg+xml;base64,${btoa(svg)}`;
			await image.decode();
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 600;
			const context = canvas.getContext('2d');
			context.drawImage(image, 0, 0);
			const pixels = context.getImageData(0, 0, 600, 600);
			const backgroundAlpha = pixels.data[3];
			let logoPixels = 0;
			for (let y = 270; y < 330; y++) {
				for (let x = 270; x < 330; x++) {
					const offset = (y * 600 + x) * 4;
					if (pixels.data[offset + 2] > pixels.data[offset] + 100) logoPixels++;
				}
			}
			const targets = ['#ffffff', '#0a0a0a'].map((background) => {
				context.fillStyle = background;
				context.fillRect(0, 0, 600, 600);
				context.drawImage(image, 0, 0);
				const { data } = context.getImageData(0, 0, 600, 600);
				return window.jsQR(data, 600, 600)?.data;
			});
			return { targets, backgroundAlpha, logoPixels };
		}, svg);
		expect(decoded.targets).toEqual([target, target]);
		expect(decoded.backgroundAlpha).toBe(0);
		expect(decoded.logoPixels).toBeGreaterThan(100);
		expect((await page.request.head(endpoint, { headers })).status()).toBe(200);
		expect((await page.request.get(endpoint)).status()).toBe(403);
	}
	const generateUrl = new URL(`/api/events/${id}/qr-codes`, dashboard).href;
	expect(
		(
			await page.request.post(generateUrl, {
				headers: { ...headers, Origin: 'https://elsewhere.test' },
			})
		).status(),
	).toBe(403);
	expect((await page.request.post(generateUrl, { headers })).status()).toBe(200);
	expect((await qrCodes.head(`polls/${pollId}/vote.svg`)).version).toBe(versions[0]);
	await qrCodes.delete(`polls/${pollId}/submit-talk.svg`);
	expect((await page.request.post(createUrl, { headers, form })).status()).toBe(201);
	expect(await qrCodes.head(`polls/${pollId}/submit-talk.svg`)).not.toBeNull();
	expect(
		await db
			.prepare('SELECT COUNT(*) AS count FROM polls WHERE event_id = ?')
			.bind(id)
			.first('count'),
	).toBe(1);
	const missing = new URL(`/api/events/${crypto.randomUUID()}/qr-codes`, dashboard).href;
	expect((await page.request.post(missing, { headers })).status()).toBe(404);
	const unpolled = await addUpcomingEvent(db, 'No poll', '2099-01-01T18:00:00Z');
	expect(
		(
			await page.request.post(new URL(`/api/events/${unpolled}/qr-codes`, dashboard).href, {
				headers,
			})
		).status(),
	).toBe(409);
});

test('serves public Astro QR pages with stored images and respects participation availability', async ({
	page,
	worker,
}) => {
	const { url, db, dashboard, token, qrCodes } = worker;
	const { id: pollId } = await openPoll(db);
	const eventId = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first('event_id');
	const generated = await page.request.post(
		new URL(`/api/events/${eventId}/qr-codes`, dashboard).href,
		{
			headers: { 'Cf-Access-Jwt-Assertion': token, Origin: dashboard.origin },
		},
	);
	expect(generated.status()).toBe(200);
	await skipFonts(page);
	for (const kind of ['vote', 'submit-talk']) {
		const path = `/${kind}/${pollId}/qr`;
		const heading = kind === 'vote' ? 'Scan to vote' : 'Scan to submit a talk';
		const linkLabel = kind === 'vote' ? 'Open voting page' : 'Open talk submission page';
		const response = await page.goto(new URL(path, url).href);
		expect(response.status()).toBe(200);
		expect(response.headers()['cache-control']).toBe('private, no-store');
		await expect(page.getByRole('heading', { name: heading })).toBeVisible();
		const image = page.getByRole('img', { name: `${heading} · Test Barcamp` });
		await expect(image).toHaveJSProperty('naturalWidth', 600);
		const stored = await qrCodes.get(`polls/${pollId}/${kind}.svg`);
		expect(await image.getAttribute('src')).toBe(
			`data:image/svg+xml;base64,${Buffer.from(await stored.text()).toString('base64')}`,
		);
		await expect(page.getByRole('link', { name: linkLabel })).toHaveCount(0);
		for (const width of [1280, 390]) {
			await page.setViewportSize({ width, height: 900 });
			// A stable scrollbar gutter can make the body narrower than the viewport.
			await expect
				.poll(() => page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth))
				.toBe(0);
			for (const colorScheme of ['light', 'dark']) {
				await page.emulateMedia({ colorScheme });
				await expect(page.locator('html')).toHaveCSS(
					'background-color',
					colorScheme === 'dark' ? 'rgb(10, 10, 10)' : 'rgb(255, 255, 255)',
				);
				await page.screenshot({
					path: test.info().outputPath(`${kind}-qr-${width}-${colorScheme}.png`),
					fullPage: true,
				});
			}
		}
		expect((await page.request.head(new URL(path, url).href)).status()).toBe(200);
		expect((await page.request.post(new URL(path, url).href)).status()).toBe(405);
	}
	const voteKey = `polls/${pollId}/vote.svg`;
	const currentVoteQr = await qrCodes.get(voteKey);
	const currentSvg = await currentVoteQr.text();
	const legacyQr = await qrCodes.put(
		voteKey,
		currentSvg.replace('fill="transparent"', 'fill="#ffffff"'),
		{
			customMetadata: { ...currentVoteQr.customMetadata, designHash: 'previous-design' },
			httpMetadata: currentVoteQr.httpMetadata,
		},
	);
	await page.goto(new URL(`/vote/${pollId}/qr`, url).href);
	const updatedImage = page.getByRole('img', { name: 'Scan to vote · Test Barcamp' });
	const updatedSrc = await updatedImage.getAttribute('src');
	const updatedSvg = Buffer.from(updatedSrc.split(',')[1], 'base64').toString();
	expect(updatedSvg).toContain('fill="transparent"');
	expect((await qrCodes.head(voteKey)).version).toBe(legacyQr.version);
	expect(
		(
			await page.request.post(new URL(`/api/events/${eventId}/qr-codes`, dashboard).href, {
				headers: { 'Cf-Access-Jwt-Assertion': token, Origin: dashboard.origin },
			})
		).status(),
	).toBe(200);
	expect((await qrCodes.head(voteKey)).customMetadata).toEqual(currentVoteQr.customMetadata);
	await db.prepare('UPDATE polls SET voting_open = 0 WHERE id = ?').bind(pollId).run();
	await page.goto(new URL(`/vote/${pollId}/qr`, url).href);
	await expect(page.getByRole('heading', { name: 'Voting is closed' })).toBeVisible();
	await expect(page.locator('.participation-qr-image')).toHaveCount(0);
	await db.prepare('UPDATE events SET talk_submissions_open = 0 WHERE id = ?').bind(eventId).run();
	await page.goto(new URL(`/submit-talk/${pollId}/qr`, url).href);
	await expect(page.getByRole('heading', { name: 'Talk submissions are closed' })).toBeVisible();
	await db.prepare('UPDATE events SET public = 0 WHERE id = ?').bind(eventId).run();
	for (const kind of ['vote', 'submit-talk']) {
		expect((await page.goto(new URL(`/${kind}/${pollId}/qr`, url).href)).status()).toBe(404);
		await expect(page.locator('.participation-qr-image')).toHaveCount(0);
		expect((await page.request.get(new URL(`/${kind}/invalid/qr`, url).href)).status()).toBe(400);
		expect(
			(await page.request.get(new URL(`/${kind}/${crypto.randomUUID()}/qr`, url).href)).status(),
		).toBe(404);
	}
	await db
		.prepare('UPDATE events SET public = 1, talk_submissions_open = 1 WHERE id = ?')
		.bind(eventId)
		.run();
	await qrCodes.delete(`polls/${pollId}/submit-talk.svg`);
	expect((await page.goto(new URL(`/submit-talk/${pollId}/qr`, url).href)).status()).toBe(503);
	await expect(page.getByRole('heading', { name: 'QR code unavailable' })).toBeVisible();
});

test('moves authenticated bookmarks to Solid and keeps legacy read endpoints working', async ({
	page,
	worker,
}) => {
	const { url, db, token } = worker;
	const headers = { 'Cf-Access-Jwt-Assertion': token };
	const dash = new URL(url);
	dash.hostname = 'localhost';

	const { id: pollId } = await openPoll(db);
	const [talkId] = await addPollTalks(db, pollId, 'A talk for the redirect test');
	const { event_id: eventId, speaker_id: speakerId } = await db
		.prepare('SELECT event_id, speaker_id FROM talks WHERE id = ?')
		.bind(talkId)
		.first();
	const eventPath = `/events/${eventId}`;
	const speakerPath = `/speakers/${speakerId}`;

	expect((await page.request.get(new URL('/dashboard', url).href)).status()).toBe(403);
	for (const [legacy, target] of [
		['/', '/events'],
		['?events=past', '/events?events=past'],
		['/events?create=1', '/events/new'],
		['/events?create=1&events=past', '/events/new?events=past'],
		[`${eventPath}/?photo=saved`, `${eventPath}?photo=saved`],
		[`${eventPath}/edit`, `${eventPath}/edit`],
		[`${eventPath}/remove`, `${eventPath}/remove`],
		[`${eventPath}/talks/${talkId}/remove`, `${eventPath}/talks/${talkId}/remove`],
		['/speakers', '/speakers'],
		[speakerPath, speakerPath],
		[`${speakerPath}/edit?from=profile`, `${speakerPath}/edit?from=profile`],
		[`${speakerPath}/edit/remove`, `${speakerPath}/edit/remove`],
		['/venues/', '/venues'],
	]) {
		const response = await page.request.get(new URL(`/dashboard${legacy}`, url).href, {
			headers,
			maxRedirects: 0,
		});
		expect(response.status(), legacy).toBe(307);
		expect(response.headers()['location']).toBe(new URL(target, dash).href);
		expect(response.headers()['cache-control']).toBe('private, no-store');
	}

	const head = await page.request.head(new URL('/dashboard/venues', url).href, {
		headers,
		maxRedirects: 0,
	});
	expect(head.status()).toBe(307);
	expect(head.headers()['location']).toBe(new URL('/venues', dash).href);

	const retiredForm = await page.request.post(new URL(`/dashboard${eventPath}`, url).href, {
		headers: { ...headers, Origin: url.origin },
		form: { talk_id: talkId, presented: '1' },
		maxRedirects: 0,
	});
	expect(retiredForm.status()).toBe(405);
	expect(retiredForm.headers()['allow']).toBe('GET, HEAD');
	const talks = await page.request.get(new URL(`/dashboard${eventPath}/talks`, url).href, {
		headers,
	});
	expect(talks.status()).toBe(200);
	expect(await talks.json()).toEqual([expect.objectContaining({ id: talkId, presented: 0 })]);
	const photo = await page.request.get(
		new URL(`/dashboard/speaker-photos/${speakerId}`, url).href,
		{ headers, maxRedirects: 0 },
	);
	expect(photo.status()).toBe(404);

	await page.context().setExtraHTTPHeaders(headers);
	await skipFonts(page);
	await page.goto(new URL(`/dashboard${eventPath}?photo=saved#talks-heading`, url).href);
	await expect(page).toHaveURL(new URL(`${eventPath}?photo=saved#talks-heading`, dash).href);
	await expect(page.getByRole('heading', { name: 'Talks', exact: true })).toBeFocused();
	await expect(page.getByRole('status')).toHaveText('Speaker photo saved.');
});

test('runs an event from Solid dashboard creation through attendee voting and final results', async ({
	page,
	organizer,
	worker,
}) => {
	const { url, dashboard } = worker;
	const eventTitle = 'Event-day Barcamp';
	const talkTitle = 'How to build offline apps';
	const today = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Zurich',
		dateStyle: 'short',
	}).format(new Date());

	await organizer.goto(new URL('/events', dashboard).href);
	await organizer.getByRole('link', { name: 'Create event' }).click();
	await organizer.getByLabel('Event title').fill(eventTitle);
	await chooseOption(organizer, 'Venue', 'LivingDocs · Tellstrasse 31, 8004 Zürich');
	await chooseStart(organizer, today, '12:00');
	await organizer.getByRole('button', { name: 'Create event' }).click();
	await expect(organizer.getByRole('heading', { name: eventTitle, exact: true })).toBeVisible();
	await setVisibility(organizer, 'Public');
	const submissions = organizer.getByRole('switch', { name: 'Talk submissions' });
	await submissions.click();
	await expect(submissions).toBeChecked();

	await skipFonts(page);
	await stubTurnstile(page);
	const submissionLink = organizer.getByRole('link', { name: 'Open talk submission QR code' });
	await expect(submissionLink).toHaveAttribute('href', /\/submit-talk\/[a-f0-9-]{36}\/qr$/);
	const submissionQrPath = new URL(await submissionLink.getAttribute('href')).pathname;
	const submissionPath = submissionQrPath.replace(/\/qr$/, '');
	await page.goto(new URL(submissionQrPath, url).href);
	await expect(page.getByRole('heading', { name: 'Scan to submit a talk' })).toBeVisible();
	await page.goto(new URL(submissionPath, url).href);
	await page.getByRole('textbox', { name: 'Talk title' }).fill(talkTitle);
	await page.getByRole('textbox', { name: 'Speaker name' }).fill('Attendee Speaker');
	await page.getByRole('button', { name: 'Submit talk', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
	await expect(organizer.getByRole('heading', { name: talkTitle })).toBeVisible();

	const voting = organizer.getByRole('switch', { name: 'Voting', exact: true });
	await voting.click();
	await expect(voting).toBeChecked();

	const votingHref = await organizer
		.getByRole('link', { name: 'Open voting QR code' })
		.getAttribute('href');
	const votingQrPath = new URL(votingHref).pathname;
	const votingPath = votingQrPath.replace(/\/qr$/, '');
	expect(votingPath).toMatch(/^\/vote\/[a-f0-9-]{36}$/);
	expect(submissionPath).toBe(votingPath.replace('/vote/', '/submit-talk/'));
	await page.goto(new URL(votingQrPath, url).href);
	await expect(page.getByRole('heading', { name: 'Scan to vote' })).toBeVisible();
	await page.goto(new URL(votingPath, url).href);
	await page.getByRole('checkbox', { name: new RegExp(talkTitle) }).check();
	await page.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();

	await page.getByRole('link', { name: 'View voting results' }).click();
	await expect(page.getByRole('heading', { name: 'Live voting results' })).toBeVisible();
	await expect(page.getByText('1 vote cast', { exact: true })).toBeVisible();
	await expect(page.getByText(eventTitle, { exact: true })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Talk rankings' })).toContainText(talkTitle);

	await voting.click();
	await expect(voting).not.toBeChecked();
	await expect(page.getByRole('heading', { name: 'Voting results', exact: true })).toBeVisible();
	await expect(page.getByText('1 vote cast', { exact: true })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Talk rankings' })).toContainText(talkTitle);

	await voting.click();
	await expect(page.getByRole('heading', { name: 'Live voting results' })).toBeVisible();
});

test('catches up on organizer talks after the socket drops and resumes live updates', async ({
	page,
	organizer,
	worker,
}) => {
	const { dashboard, db, url } = worker;
	const { id: pollId } = await openPoll(db);
	await addPollTalks(db, pollId, 'Existing talk');
	const eventId = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first('event_id');
	const eventPath = `/events/${eventId}`;
	const isTalksEndpoint = (address) => address.pathname === `/api${eventPath}/talks`;
	const submissionUrl = new URL(`/submit-talk/${pollId}`, url);
	const talks = organizer.getByRole('region', { name: 'Talks assigned to this event' });
	let connection;
	let offline = false;

	await organizer.routeWebSocket(isTalksEndpoint, async (client) => {
		if (offline) {
			await client.close({ code: 1011 });
			return;
		}
		const server = client.connectToServer();
		const active = { client, server, refreshFrames: 0 };
		connection = active;
		server.onMessage((message) => {
			if (offline || connection !== active) return;
			if (message === 'refresh') active.refreshFrames++;
			client.send(message);
		});
	});

	async function submitTalk(title) {
		await page.goto(submissionUrl.href);
		await page.getByRole('textbox', { name: 'Talk title' }).fill(title);
		await page.getByRole('textbox', { name: 'Speaker name' }).fill('Attendee Speaker');
		await page.getByRole('button', { name: 'Submit talk', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
	}

	await skipFonts(page);
	await stubTurnstile(page);
	await organizer.goto(new URL(eventPath, dashboard).href);
	await expect(talks.getByRole('heading', { name: 'Existing talk' })).toBeVisible();
	await expect.poll(() => connection?.refreshFrames).toBe(1);

	const disconnected = connection;
	offline = true;
	await Promise.all([
		disconnected.client.close({ code: 1011 }),
		disconnected.server.close({ code: 1011 }),
	]);
	const offlineTalk = 'Talk while disconnected';
	await Promise.all([
		organizer.waitForResponse(
			async (response) =>
				isTalksEndpoint(new URL(response.url())) &&
				response.ok() &&
				(await response.json()).some((talk) => talk.title === offlineTalk),
		),
		submitTalk(offlineTalk),
	]);
	await expect(talks.getByRole('heading', { name: offlineTalk })).toBeVisible();

	offline = false;
	await expect.poll(() => (connection === disconnected ? 0 : connection.refreshFrames)).toBe(1);
	await submitTalk('Talk after reconnect');
	await expect.poll(() => connection.refreshFrames).toBeGreaterThan(1);
	await expect(talks.getByRole('heading', { name: 'Talk after reconnect' })).toBeVisible();
});

test('renders the Solid FAQ in Astro and opens one answer at a time', async ({
	browser,
	page,
	worker,
}) => {
	await skipFonts(page);
	const response = await page.goto(worker.url.href);
	expect(response.status()).toBe(200);
	const faq = page.getByRole('region', { name: 'Frequently asked questions' });
	const admission = faq.getByRole('button', { name: 'Is Barcamp Zürich free?' });
	const language = faq.getByRole('button', { name: 'What language will the event be in?' });
	await admission.focus();
	await expect(admission).toHaveAttribute('aria-expanded', 'false');
	await admission.press('Enter');
	await expect(admission).toHaveAttribute('aria-expanded', 'true');
	await language.click();
	await expect(language).toHaveAttribute('aria-expanded', 'true');
	await expect(admission).toHaveAttribute('aria-expanded', 'false');
	await language.click();
	await expect(language).toHaveAttribute('aria-expanded', 'false');
	const withoutJavaScript = await browser.newPage({ javaScriptEnabled: false });
	try {
		await skipFonts(withoutJavaScript);
		await withoutJavaScript.goto(worker.url.href);
		await withoutJavaScript.locator('summary').getByText('Is Barcamp Zürich free?').click();
		await expect(
			withoutJavaScript.locator('details[open]').getByText(/Yes, it’s 100% free!/),
		).toBeVisible();
	} finally {
		await withoutJavaScript.close();
	}
});

test('shows the nearest public event with local time, directions, and Meetup RSVP', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	await addUpcomingEvent(db, 'Later Barcamp', '2099-02-20T17:00:00Z');
	await addUpcomingEvent(db, 'Next Barcamp', '2099-02-19T17:00:00Z');

	await skipFonts(page);
	await page.goto(url.href);
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
	const event = page.getByRole('region', { name: 'Next Barcamp' });
	await expect(event.getByRole('heading')).toHaveText('Next Barcamp');
	await expect(event.locator('time')).toHaveText('19 February 2099 at 18:00');
	await expect(event.getByText('Event Hall', { exact: true })).toBeVisible();
	const location = page.getByRole('region', { name: 'Where do we meet?' });
	const directions = location.getByRole('link', { name: /Tellstrasse 31/ });
	await expect(directions).toBeVisible();
	const maps = new URL(await directions.getAttribute('href'));
	expect(maps.origin + maps.pathname).toBe('https://www.google.com/maps/search/');
	expect(maps.searchParams.get('query')).toBe('Tellstrasse 31, Zürich');
	await expect(event.getByRole('link', { name: 'RSVP on Meetup' })).toHaveAttribute(
		'href',
		'https://www.meetup.com/barcamp-zurich/events/',
	);
});

test('publishes and unpublishes the next event on the public homepage', async ({
	page,
	organizer,
	worker,
}) => {
	const { url, db, dashboard } = worker;
	const title = 'A Barcamp announced from the dashboard';
	const eventId = await addUpcomingEvent(db, title, '2099-07-05T16:00:00Z', 0);
	await skipFonts(page);
	await page.goto(url.href);
	const nextEvent = page.getByRole('region', { name: 'Next event', exact: true });
	const follow = nextEvent.getByRole('link', { name: 'Follow on Meetup' });
	await expect(follow).toBeVisible();

	await organizer.goto(new URL(`/events/${eventId}`, dashboard).href);
	await setVisibility(organizer, 'Public');
	await page.reload();
	const published = page.getByRole('region', { name: title });
	await expect(published.getByRole('heading', { name: title })).toBeVisible();
	await expect(published.locator('time')).toHaveText('5 July 2099 at 18:00');
	await expect(published.getByRole('link', { name: 'RSVP on Meetup' })).toHaveAttribute(
		'href',
		'https://www.meetup.com/barcamp-zurich/events/',
	);

	await setVisibility(organizer, 'Draft');
	await page.reload();
	await expect(published).toHaveCount(0);
	await expect(nextEvent.getByText('The next event will be announced soon.')).toBeVisible();
	await expect(follow).toHaveAttribute('href', 'https://www.meetup.com/barcamp-zurich/');
});

test('removing a talk updates live rankings and leaves other votes intact', async ({
	page,
	browser,
	organizer,
	worker,
}) => {
	const { url, dashboard, db } = worker;
	const { id: pollId } = await openPoll(db);
	const [removedId, remainingId] = await addPollTalks(db, pollId, 'Removed talk', 'Remaining talk');
	const { event_id: eventId } = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first();
	const poll = new URL(`/vote/${pollId}`, url).href;

	await skipFonts(page);
	await page.goto(poll);
	for (const title of ['Removed talk', 'Remaining talk']) {
		await page.getByRole('checkbox', { name: new RegExp(title) }).check();
	}
	await page.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
	const soleVoter = await browser.newPage();
	await skipFonts(soleVoter);
	await soleVoter.goto(poll);
	await soleVoter.getByRole('checkbox', { name: /Removed talk/ }).check();
	await soleVoter.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(soleVoter.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();

	const [socket] = await Promise.all([
		page.waitForEvent(
			'websocket',
			(socket) => new URL(socket.url()).pathname === '/vote/results/live',
		),
		page.getByRole('link', { name: 'View voting results' }).click(),
	]);
	const rankings = page.getByRole('region', { name: 'Talk rankings' });
	await expect(rankings).toContainText('Removed talk');
	await expect(page.getByText('3 votes cast', { exact: true })).toBeVisible();

	const staleVoter = await browser.newPage();
	try {
		await skipFonts(staleVoter);
		await staleVoter.goto(poll);
		for (const title of ['Removed talk', 'Remaining talk']) {
			await staleVoter.getByRole('checkbox', { name: new RegExp(title) }).check();
		}

		await organizer.goto(new URL(`/events/${eventId}`, dashboard).href);
		const card = organizer.getByRole('article').filter({ hasText: 'Removed talk' });
		await card.hover();
		await card.getByRole('link', { name: 'Remove talk' }).click();
		await Promise.all([
			socket.waitForEvent('framereceived', {
				predicate: ({ payload }) => JSON.parse(String(payload)).totalVotes === 1,
			}),
			organizer.getByRole('button', { name: 'Remove talk' }).click(),
		]);

		await expect(rankings).not.toContainText('Removed talk');
		await expect(rankings).toContainText('Remaining talk');
		await expect(page.getByText('1 vote cast', { exact: true })).toBeVisible();
		const [response] = await Promise.all([
			staleVoter.waitForResponse(
				(response) => response.url() === poll && response.request().method() === 'POST',
			),
			staleVoter.getByRole('button', { name: 'Vote', exact: true }).click(),
		]);
		expect(response.status()).toBe(400);
		const { results } = await db
			.prepare('SELECT talk_id FROM votes WHERE poll_id = ? AND talk_id IN (?, ?)')
			.bind(pollId, removedId, remainingId)
			.all();
		expect(results).toEqual([{ talk_id: remainingId }]);

		// The browser with a surviving choice still has a recorded ballot.
		await page.goto(poll);
		await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
		await soleVoter.goto(poll);
		await soleVoter.getByRole('checkbox', { name: /Remaining talk/ }).check();
		await soleVoter.getByRole('button', { name: 'Vote', exact: true }).click();
		await expect(soleVoter.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
	} finally {
		await staleVoter.close();
		await soleVoter.close();
	}
});

test('unpublishing an open event hides its saved vote and results links', async ({
	page,
	organizer,
	worker,
}) => {
	const { url, dashboard, db } = worker;
	const { id: pollId } = await openPoll(db, new Date(Date.now() + 86_400_000));
	await addPollTalks(db, pollId, 'A talk in the open poll');
	await addUpcomingEvent(db, 'Following Barcamp', '2099-03-01T17:00:00Z');
	const { event_id: eventId } = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first();
	const vote = new URL(`/vote/${pollId}`, url).href;
	const results = new URL(`/vote/${pollId}/results`, url).href;
	const live = new URL(`/vote/results/live?poll=${pollId}`, url).href;

	await skipFonts(page);
	await page.goto(url.href);
	await expect(page.getByRole('heading', { name: 'Test Barcamp' })).toBeVisible();
	await page.goto(vote);
	await expect(page.getByRole('checkbox', { name: /A talk in the open poll/ })).toBeVisible();
	await page.goto(results);
	await expect(page.getByRole('heading', { name: 'Live voting results' })).toBeVisible();
	expect((await page.request.get(live)).status()).toBe(200);

	await organizer.goto(new URL(`/events/${eventId}`, dashboard).href);
	await setVisibility(organizer, 'Draft');
	await expect(organizer.getByRole('switch', { name: 'Voting', exact: true })).toBeChecked();
	await expect(page.getByRole('heading', { name: 'No poll to display' })).toBeVisible();

	expect((await page.goto(vote)).status()).toBe(404);
	await expect(page.getByRole('heading', { name: 'Voting has closed' })).toBeVisible();
	expect((await page.goto(results)).status()).toBe(404);
	await expect(page.getByRole('heading', { name: 'No poll to display' })).toBeVisible();
	expect((await page.request.get(live)).status()).toBe(404);
	await page.goto(url.href);
	await expect(page.getByRole('heading', { name: 'Following Barcamp' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Test Barcamp' })).toHaveCount(0);
});

test('serves the authenticated Solid event directory and deep links on the dashboard host', async ({
	page,
	worker,
}) => {
	const { url, db, token } = worker;
	const eventId = await addUpcomingEvent(db, 'Solid event', '2099-03-01T17:00:00Z');
	await addUpcomingEvent(db, 'Past Solid event', '2020-03-01T17:00:00Z');
	const dash = new URL(url);
	dash.hostname = 'localhost';
	const events = new URL('/events', dash);
	const api = new URL('/api/events', dash);
	const denied = await page.request.get(events.href);
	expect(denied.status()).toBe(403);
	expect((await page.request.get(api.href)).status()).toBe(403);

	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	const response = await page.goto(events.href);
	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('private, no-store');
	await expect(page.getByRole('link', { name: 'Solid event', exact: true })).toBeVisible();
	const eventViews = page.getByRole('navigation', { name: 'Event views' });
	const selectedView = eventViews.locator('[aria-current="page"]');
	const past = eventViews.getByRole('link', { name: 'Past', exact: true });
	const upcoming = eventViews.getByRole('link', { name: 'Upcoming', exact: true });
	await expect(selectedView).toHaveText(['Upcoming']);
	await past.hover();
	await expect(past).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	await past.click();
	await expect(page.getByRole('link', { name: 'Past Solid event' })).toBeVisible();
	await expect(selectedView).toHaveText(['Past']);
	await upcoming.click();
	await expect(selectedView).toHaveText(['Upcoming']);
	await page.getByRole('link', { name: 'Solid event', exact: true }).click();
	await expect(page).toHaveURL(new URL(`/events/${eventId}`, dash).href);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Solid event' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Edit event' })).toHaveAttribute(
		'href',
		`/events/${eventId}/edit`,
	);

	const dashboardBundle = await page.locator('script[type="module"][src]').getAttribute('src');
	expect((await page.request.get(new URL(dashboardBundle, url).href)).status()).toBe(404);
	expect((await page.request.get(new URL('/api/events', url).href)).status()).toBe(404);
	expect((await page.request.get(url.href)).status()).toBe(200);

	const { id: pollId } = await openPoll(db);
	const [talkId] = await addPollTalks(
		db,
		pollId,
		'Live preview talk',
		...Array.from({ length: 5 }, (_, index) => `Other talk ${index + 1}`),
	);
	const liveEventId = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first('event_id');
	const liveEventPath = `/events/${liveEventId}`;
	const [socket] = await Promise.all([
		page.waitForEvent(
			'websocket',
			(connection) => new URL(connection.url()).pathname === `/api${liveEventPath}/talks`,
		),
		page.goto(new URL(liveEventPath, dash).href),
	]);
	const talks = page.getByRole('region', { name: 'Talks assigned to this event' });
	await expect(talks).toHaveAttribute('tabindex', '0');
	await expect(talks).toHaveCSS('scrollbar-gutter', 'stable');
	await expect(talks.getByRole('listitem')).toHaveCount(6);
	await expect(page.getByRole('link', { name: 'Voting results' })).toHaveAttribute(
		'href',
		`https://barcamp.zuerich/vote/${pollId}/results`,
	);
	const lastTalk = talks.getByText('Other talk 5');
	await expect(lastTalk).not.toBeInViewport();
	await talks.focus();
	await page.keyboard.press('PageDown');
	await expect(lastTalk).toBeInViewport();
	await page.keyboard.press('Home');

	const liveTalk = page.getByRole('listitem').filter({ hasText: 'Live preview talk' });
	await expect(liveTalk).toBeVisible();
	const presented = liveTalk.getByRole('switch', { name: 'Presented' });
	await expect(presented).not.toBeChecked();
	const [, changed] = await Promise.all([
		socket.waitForEvent('framereceived', { predicate: ({ payload }) => payload === 'refresh' }),
		page.request.patch(new URL(`/api${liveEventPath}/talks/${talkId}`, dash).href, {
			headers: { Origin: dash.origin, 'Cf-Access-Jwt-Assertion': token },
			form: { presented: '1' },
		}),
	]);
	expect(changed.status()).toBe(204);
	await expect(presented).toBeChecked();

	await liveTalk.hover();
	await presented.click();
	await expect(presented).not.toBeChecked();
	expect(
		await db.prepare('SELECT presented FROM talks WHERE id = ?').bind(talkId).first('presented'),
	).toBe(0);

	for (const voter of ['a', 'b']) {
		await db
			.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
			.bind(pollId, voter.repeat(64), talkId)
			.run();
	}
	await liveTalk.hover();
	await liveTalk.getByRole('link', { name: 'Remove talk' }).click();
	const removalUrl = new URL(`${liveEventPath}/talks/${talkId}/remove`, dash).href;
	await expect(page).toHaveURL(removalUrl);
	expect((await page.reload()).status()).toBe(200);
	await expect(page.getByRole('heading', { name: 'Remove talk' })).toBeVisible();
	await expect(page.getByText('This also deletes any votes for this talk.')).toBeVisible();
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page.getByRole('heading', { name: 'Talks', exact: true })).toBeFocused();
	await expect(liveTalk).toBeVisible();
	await page.goto(removalUrl);
	await page.getByRole('button', { name: 'Remove talk' }).click();
	await expect(page).toHaveURL(new URL(`${liveEventPath}#talks-heading`, dash).href);
	await expect(page.getByRole('heading', { name: 'Talks', exact: true })).toBeFocused();
	await expect(liveTalk).toHaveCount(0);
	await expect(talks).not.toHaveAttribute('tabindex', '0');
	expect(
		await db
			.prepare('SELECT COUNT(*) AS count FROM votes WHERE talk_id = ?')
			.bind(talkId)
			.first('count'),
	).toBe(0);
	await page.goto(removalUrl);
	await expect(page.getByRole('heading', { name: 'Talk not found' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to event' })).toHaveAttribute(
		'href',
		`${liveEventPath}#talks-heading`,
	);

	await page.route(
		new URL(`/api/events/${eventId}`, dash).href,
		(route) => route.fulfill({ status: 503, json: { error: 'Dashboard unavailable. Try again.' } }),
		{ times: 1 },
	);
	await page.goto(new URL(`/events/${eventId}/edit`, dash).href);
	await expect(page.getByRole('heading', { name: 'Event unavailable' })).toBeVisible();
	await expect(page.getByRole('alert')).toHaveText('Dashboard unavailable. Try again.');
	await page.getByRole('link', { name: 'Back to events' }).click();
	await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
});

test('keeps the selected event view when an earlier request is delayed', async ({
	page,
	worker,
}) => {
	const { dashboard, db, token } = worker;
	await addUpcomingEvent(db, 'Upcoming Barcamp', '2099-03-01T17:00:00Z');
	await addUpcomingEvent(db, 'Past Barcamp', '2020-03-01T17:00:00Z');
	const upcomingUrl = new URL('/events', dashboard).href;
	const pastUrl = new URL('/events?events=past', dashboard).href;
	const upcomingApi = new URL('/api/events?events=upcoming', dashboard).href;
	const selectedView = page
		.getByRole('navigation', { name: 'Event views' })
		.locator('[aria-current="page"]');
	const upcomingEvent = page.getByRole('link', { name: 'Upcoming Barcamp', exact: true });
	const pastEvent = page.getByRole('link', { name: 'Past Barcamp', exact: true });

	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	const delayed = Promise.withResolvers();
	await page.route(upcomingApi, (route) => delayed.resolve(route), { times: 1 });
	await page.goto(upcomingUrl);
	const upcomingRequest = await delayed.promise;
	const response = await page.request.get(upcomingApi, {
		headers: { 'Cf-Access-Jwt-Assertion': token },
	});
	expect(response.ok()).toBe(true);

	const abandoned = page.waitForEvent('requestfailed', (request) => request.url() === upcomingApi);
	await expect(selectedView).toHaveText('Upcoming');
	await page.getByRole('link', { name: 'Past', exact: true }).click();
	await expect(pastEvent).toBeVisible();
	await upcomingRequest.fulfill({ response });
	await abandoned;
	await expect(page).toHaveURL(pastUrl);
	await expect(selectedView).toHaveText('Past');
	await expect(pastEvent).toBeVisible();
	await expect(upcomingEvent).toHaveCount(0);

	await page.goBack();
	await expect(page).toHaveURL(upcomingUrl);
	await expect(selectedView).toHaveText('Upcoming');
	await expect(upcomingEvent).toBeVisible();
	await expect(pastEvent).toHaveCount(0);
});

test('replays the staggered timeline entrance when switching event views', async ({
	page,
	worker,
}) => {
	const { dashboard, db, token } = worker;
	await addUpcomingEvent(db, 'First upcoming event', '2099-03-01T17:00:00Z');
	await addUpcomingEvent(db, 'Second upcoming event', '2099-03-02T17:00:00Z');
	await addUpcomingEvent(db, 'First past event', '2020-03-02T17:00:00Z');
	await addUpcomingEvent(db, 'Second past event', '2020-03-01T17:00:00Z');
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.addInitScript(() => {
		document.addEventListener('animationstart', (event) => {
			if (
				event.animationName === 'event-timeline-enter' &&
				event.target.matches('.event-details')
			) {
				event.target.dataset.entranceStarted = 'true';
			}
			if (event.animationName === 'event-timeline-draw' && event.pseudoElement === '::before') {
				event.target.dataset.lineStarted = 'true';
			}
		});
	});
	await page.goto(new URL('/events', dashboard).href);

	const views = page.getByRole('navigation', { name: 'Event views' });
	const rows = page.locator('.event-timeline > li');
	for (const view of ['Past', 'Upcoming', 'Past']) {
		await views.getByRole('link', { name: view }).click();
		const firstEvent = page.getByRole('link', { name: `First ${view.toLowerCase()} event` });
		await expect(firstEvent).toHaveAttribute('data-entrance-started', 'true');
		await expect(rows.first()).toHaveAttribute('data-line-started', 'true');
		await expect(rows.nth(1).locator('.event-details')).toHaveCSS('animation-delay', '0.15s');
		const timing = await rows.evaluateAll(([first, second]) => {
			const line = getComputedStyle(first, '::before');
			return {
				lineArrival: parseFloat(line.animationDelay) + parseFloat(line.animationDuration),
				dotEntrance: parseFloat(getComputedStyle(second, '::after').animationDelay),
			};
		});
		expect(timing).toEqual({ lineArrival: 0.15, dotEntrance: 0.15 });
	}

	await page.emulateMedia({ reducedMotion: 'reduce' });
	await views.getByRole('link', { name: 'Upcoming' }).click();
	await expect(page.getByRole('link', { name: 'First upcoming event' })).toHaveCSS(
		'animation-name',
		'none',
	);
	expect(
		await rows.first().evaluate((row) => getComputedStyle(row, '::before').animationName),
	).toBe('none');
});

test('creates, edits, controls and removes an event from Solid', async ({ page, worker }) => {
	const { url, db, token } = worker;
	const dash = new URL(url);
	dash.hostname = 'localhost';
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(new URL('/events', dash).href);
	const venuesReady = Promise.withResolvers();
	await page.route(
		'**/api/venues',
		async (route) => {
			await venuesReady.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	await page.getByRole('link', { name: 'Create event' }).click();
	await expect(page.getByRole('heading', { name: 'Create event' })).toBeVisible();
	const venue = page.getByRole('button', { name: /^Venue\b/ });
	const startDate = new Date();
	startDate.setUTCDate(15);
	startDate.setUTCMonth(startDate.getUTCMonth() + 1);
	const date = startDate.toISOString().slice(0, 10);
	try {
		await expect(venue).toBeDisabled();
		for (const dots of ['', '.', '..', '...', '']) {
			await expect(venue).toHaveText(`Loading venues${dots}`);
		}
	} finally {
		venuesReady.resolve();
	}
	await expect(venue).toBeEnabled();
	await expect(venue).toHaveText('Select a venue');
	await page.getByLabel('Event title').fill('   ');
	await chooseOption(page, 'Venue', 'LivingDocs · Tellstrasse 31, 8004 Zürich');
	await chooseStart(page, date, '16:00');
	await page.getByRole('button', { name: 'Create event' }).click();
	await expect(page.getByRole('alert')).toHaveText('Enter an event title within the field limit.');

	const created = 'Solid management event';
	await page.getByLabel('Event title').fill(created);
	await page.getByRole('button', { name: 'Create event' }).click();
	await expect(page.getByRole('heading', { name: created })).toBeVisible();
	const {
		id,
		public: visibility,
		pollId,
	} = await db
		.prepare(
			'SELECT events.id, events.public, polls.id AS pollId FROM events JOIN polls ON polls.event_id = events.id WHERE events.title = ?',
		)
		.bind(created)
		.first();
	expect(visibility).toBe(0);

	const voting = page.getByRole('switch', { name: 'Voting', exact: true });
	const participation = page.getByRole('region', { name: 'Participation controls' });
	const votingForm = participation.getByRole('link', { name: 'Voting (opens in a new tab)' });
	const submissionsForm = participation.getByRole('link', {
		name: 'Talk submissions (opens in a new tab)',
	});
	await expect(votingForm).toHaveCount(0);
	await expect(submissionsForm).toHaveCount(0);
	await participation.locator('.participation-label').filter({ hasText: 'Voting' }).click();
	await expect(voting).not.toBeChecked();
	const votingQr = participation.getByRole('link', { name: 'Open voting QR code' });
	await expect(votingQr).toHaveAttribute('aria-disabled', 'true');
	await expect(votingQr).not.toHaveAttribute('href');
	const wrongOrigin = await page.request.patch(new URL(`/api/events/${id}/settings`, dash).href, {
		headers: { Origin: url.origin },
		form: { voting_open: '1' },
	});
	expect(wrongOrigin.status()).toBe(403);
	await expect(voting).not.toBeChecked();

	const editEvent = page.getByRole('link', { name: 'Edit event' });
	const removeEvent = page.getByRole('link', { name: 'Remove event' });
	for (const action of [editEvent, removeEvent]) {
		await expect(action.locator('svg')).toBeVisible();
		await expect(action).toHaveText('');
	}

	await editEvent.click();
	await expect(page.getByRole('heading', { name: 'Edit event' })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Venue\b/ })).toContainText('LivingDocs');
	await expect(page.locator('input[name="start_date"]')).toHaveValue(date);
	await expect(page.getByLabel('Start time', { exact: true })).toHaveValue('16:00');
	await page.getByLabel('Event title').fill('Edited Solid event');
	await chooseOption(page, 'Visibility', 'Public');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByRole('heading', { name: 'Edited Solid event' })).toBeVisible();
	const submissions = page.getByRole('switch', { name: 'Talk submissions' });
	const settingsReady = Promise.withResolvers();
	await page.route(
		`**/api/events/${id}/settings`,
		async (route) => {
			await settingsReady.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	try {
		await voting.click();
		for (const control of [voting, submissions]) {
			await expect(control).toBeDisabled();
			const track = participation
				.locator('.ui-switch')
				.filter({ has: control })
				.locator('.switch-track');
			await expect(track).toHaveCSS('opacity', '1');
		}
		await expect(voting).not.toBeChecked();
		await expect(votingForm).toHaveCount(0);
	} finally {
		settingsReady.resolve();
	}
	await expect(voting).toBeChecked();
	await expect(votingForm).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}`);
	await expect(votingForm).toHaveAttribute('target', '_blank');
	await expect(page.getByRole('link', { name: 'Open voting QR code' })).toHaveAttribute(
		'href',
		`https://barcamp.zuerich/vote/${pollId}/qr`,
	);
	await submissions.click();
	await expect(submissions).toBeChecked();
	await expect(submissionsForm).toHaveAttribute(
		'href',
		`https://barcamp.zuerich/submit-talk/${pollId}`,
	);
	await expect(submissionsForm).toHaveAttribute('target', '_blank');
	await page.reload();
	await expect(voting).toBeChecked();
	await expect(submissions).toBeChecked();
	await participation.screenshot({ path: test.info().outputPath('participation-mobile.png') });
	await voting.click();
	await expect(votingForm).toHaveCount(0);
	await expect(
		participation
			.locator('.participation-label')
			.filter({ hasText: 'Voting' })
			.locator('.participation-form-icon'),
	).toBeVisible();
	await expect(submissionsForm).toBeVisible();

	const [talkId] = await addPollTalks(db, pollId, 'Talk removed with the event');
	await db
		.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
		.bind(pollId, 'a'.repeat(64), talkId)
		.run();

	await removeEvent.click();
	await expect(
		page.locator('strong').getByText('Edited Solid event', { exact: true }),
	).toBeVisible();
	await page.getByRole('button', { name: 'Remove event' }).click();
	await expect(page).toHaveURL(new URL('/events', dash).href);
	await expect(page.getByRole('link', { name: 'Edited Solid event' })).toHaveCount(0);
	expect(await db.prepare('SELECT id FROM events WHERE id = ?').bind(id).first()).toBeNull();
	expect(await db.prepare('SELECT id FROM polls WHERE id = ?').bind(pollId).first()).toBeNull();
	await expect
		.poll(async () => (await worker.qrCodes.list({ prefix: `polls/${pollId}/` })).objects.length)
		.toBe(0);
	expect(await db.prepare('SELECT id FROM talks WHERE id = ?').bind(talkId).first()).toBeNull();
	expect(
		await db.prepare('SELECT poll_id FROM votes WHERE poll_id = ?').bind(pollId).first(),
	).toBeNull();
});

test('shares dashboard navigation and breadcrumbs across desktop and mobile', async ({
	page,
	worker,
}) => {
	const { url, token } = worker;
	const dash = new URL(url);
	dash.hostname = 'localhost';
	const venues = new URL('/venues', dash);
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(new URL('/events', dash).href);
	const nav = page.getByRole('navigation', { name: 'Dashboard navigation' });
	const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
	const heading = page.getByRole('heading', { level: 1 });
	await expect(heading).toHaveText('Events');
	await expect(page.locator('.desktop-account-label')).toHaveText('or...r@e...e.test');
	const desktopNavItems = page.locator(
		'.dashboard-header .brand-logo, .desktop-nav a, .desktop-account-label',
	);
	await expect(desktopNavItems).toHaveCount(6);
	for (const width of [1024, 1440]) {
		await page.setViewportSize({ width, height: 900 });
		const gaps = await desktopNavItems.evaluateAll((items) => {
			const boxes = items.map((item) => item.getBoundingClientRect());
			return boxes.slice(1).map((box, index) => box.left - boxes[index].right);
		});
		expect(gaps[0]).toBeGreaterThan(0);
		expect(gaps[0]).toBeCloseTo(gaps.at(-1), 1);
		for (const gap of gaps.slice(1, -1)) expect(gap).toBeCloseTo(24, 1);
	}
	const eventsHeading = await heading.boundingBox();
	await expect(nav.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute(
		'aria-current',
		'page',
	);
	await expect(page.getByTitle('or...r@e...e.test', { exact: true })).toBeVisible();
	await nav.getByRole('link', { name: 'Speakers' }).click();
	await expect(heading).toHaveText('Speakers');
	const speakersHeading = await heading.boundingBox();
	expect(speakersHeading.x).toBeCloseTo(eventsHeading.x, 0);
	expect(speakersHeading.y).toBeCloseTo(eventsHeading.y, 0);
	expect(speakersHeading.height).toBeCloseTo(eventsHeading.height, 0);
	await nav.getByRole('link', { name: 'Venues', exact: true }).click();
	await expect(page).toHaveURL(venues.href);
	await expect(nav.getByRole('link', { name: 'Venues' })).toHaveAttribute('aria-current', 'page');
	await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Venues');
	await expect(page.getByText('LivingDocs', { exact: true })).toBeVisible();
	const venuesHeading = await heading.boundingBox();
	expect(venuesHeading.x).toBeCloseTo(eventsHeading.x, 0);
	expect(venuesHeading.y).toBeCloseTo(eventsHeading.y, 0);
	expect(venuesHeading.height).toBeCloseTo(eventsHeading.height, 0);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Venues' })).toBeVisible();

	await page.setViewportSize({ width: 320, height: 844 });
	const menu = page.getByLabel('Navigation menu', { exact: true });
	await expect(nav).toHaveCount(0);
	await menu.click();
	await expect(menu).toHaveAttribute('aria-expanded', 'true');
	await expect(nav.getByRole('link', { name: 'Venues' })).toBeVisible();
	await expect(nav.getByText('or...r@e...e.test', { exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(menu).toBeFocused();
	await expect(menu).toHaveAttribute('aria-expanded', 'false');

	await menu.click();
	await nav.getByRole('link', { name: 'Events', exact: true }).click();
	await expect(page).toHaveURL(new URL('/events', dash).href);
	await expect(menu).toHaveAttribute('aria-expanded', 'false');
	await page.getByRole('link', { name: 'Create event' }).click();
	await expect(breadcrumb.getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
	await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Create');
	await expect(breadcrumb.locator('.ui-breadcrumb-separator[aria-hidden="true"] svg')).toHaveCount(
		2,
	);

	const navbar = page.locator('[data-site-navbar]');
	await page.setViewportSize({ width: 320, height: 480 });
	await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
	await expect(navbar).toHaveAttribute('data-at-top', '');
	await page.evaluate(() => window.scrollTo({ top: 160, behavior: 'instant' }));
	await expect(navbar).not.toHaveAttribute('data-at-top');
	await expect(navbar.locator('header')).toHaveCSS('transition-timing-function', 'ease-out');
});

test('loads additional speakers in Solid and opens a profile with its assigned talks', async ({
	page,
	worker,
}) => {
	const { url, db, token } = worker;
	const dash = new URL(url);
	dash.hostname = 'localhost';
	const eventId = await addUpcomingEvent(db, 'Speaker archive event', '2020-03-01T17:00:00Z');
	await db.batch(
		Array.from({ length: 61 }, (_, index) =>
			db
				.prepare('INSERT INTO speakers (name) VALUES (?)')
				.bind(`Speaker ${String(index).padStart(2, '0')}`),
		),
	);
	const speaker = await db
		.prepare(
			"INSERT INTO speakers (name, company, social) VALUES ('Zoe Speaker', 'Example Studio', 'https://example.test/zoe') RETURNING id",
		)
		.first();
	await db.batch(
		[
			'A past talk',
			'A particularly long title that wraps when there is less room for the assigned talk list on a narrow mobile screen',
			...Array.from({ length: 4 }, (_, index) => `Talk ${index + 3}`),
		].map((title) =>
			db
				.prepare(
					'INSERT INTO talks (event_id, speaker_id, title, allow_photo_publication) VALUES (?, ?, ?, 1)',
				)
				.bind(eventId, speaker.id, title),
		),
	);
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto(new URL('/speakers', dash).href);
	await expect(page.getByRole('heading', { name: 'Speakers', exact: true })).toBeVisible();
	await expect(page.locator('.speaker-grid li')).toHaveCount(30);
	const grid = page.locator('.speaker-grid');
	for (const [width, columns] of [
		[1280, 5],
		[560, 4],
		[320, 3],
	]) {
		await page.setViewportSize({ width, height: 700 });
		expect(
			await grid.evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(' ')),
		).toHaveLength(columns);
		expect(await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(
			0,
		);
	}
	await page.route(
		(url) => url.pathname === '/api/speakers' && url.searchParams.has('afterId'),
		(route) => route.fulfill({ status: 503 }),
		{ times: 1 },
	);
	const cards = grid.locator('li');
	const more = page.getByRole('button', { name: 'Load more speakers' });
	await expect(more).toHaveCount(0);
	await cards.last().scrollIntoViewIfNeeded();
	await expect(page.getByRole('status')).toHaveText('Could not load more speakers. Try again.');
	await expect(cards).toHaveCount(30);
	await more.press('Enter');
	await expect(cards).toHaveCount(60);
	await expect(cards.nth(30).getByRole('link')).toBeFocused();
	await expect(more).toHaveCount(0);
	await cards.last().scrollIntoViewIfNeeded();
	await expect(cards).toHaveCount(62);
	await expect(page.getByRole('status')).toBeEmpty();
	await expect(more).toHaveCount(0);
	await page.getByRole('link', { name: /Zoe Speaker/ }).click();
	await expect(page).toHaveURL(new URL(`/speakers/${speaker.id}`, dash).href);
	await expect(page.getByRole('heading', { name: 'Zoe Speaker' })).toBeVisible();
	await expect(page.getByText('Example Studio')).toBeVisible();
	await expect(page.getByRole('link', { name: 'https://example.test/zoe' })).toBeVisible();
	const talks = page.getByRole('region', { name: 'Talks assigned to this speaker' });
	await expect(talks).toContainText('A past talk');
	await expect(talks).toHaveAttribute('tabindex', '0');
	await expect(talks).toHaveCSS('scrollbar-gutter', 'stable');
	await expect
		.poll(() =>
			talks.evaluate((region) => {
				const rows = region.querySelectorAll('li');
				const bottom = region.getBoundingClientRect().bottom;
				return (
					rows[4].getBoundingClientRect().bottom <= bottom &&
					rows[5].getBoundingClientRect().top > bottom
				);
			}),
		)
		.toBe(true);
	await expect(page.getByRole('link', { name: 'Change photo' })).toHaveAttribute(
		'href',
		`/speakers/${speaker.id}/edit?from=profile`,
	);
	await expect(
		page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Speakers' }),
	).toHaveAttribute('href', '/speakers');
});

test('uploads, replaces, and removes a speaker photo in Solid', async ({ page, worker }) => {
	const { url, db, token, speakerPhotos } = worker;
	const dash = new URL(url);
	dash.hostname = 'localhost';
	const pastEvent = await addUpcomingEvent(db, 'Earlier photo event', '2020-03-01T17:00:00Z');
	const speaker = await db
		.prepare("INSERT INTO speakers (name) VALUES ('Solid Photo Speaker') RETURNING id")
		.first();
	const talk = await db
		.prepare(
			"INSERT INTO talks (event_id, speaker_id, title, allow_photo_publication) VALUES (?, ?, 'Photo talk', 1) RETURNING id",
		)
		.bind(pastEvent, speaker.id)
		.first();
	const profilePath = `/speakers/${speaker.id}`;
	const eventPath = `/events/${pastEvent}`;
	const api = new URL(`/api${profilePath}/photo`, dash);
	const headers = { 'Cf-Access-Jwt-Assertion': token, Origin: dash.origin };
	const readPhoto = () =>
		db
			.prepare('SELECT photo_url, photo_version FROM speakers WHERE id = ?')
			.bind(speaker.id)
			.first();
	const fixture = new URL('../../public/android-chrome-192x192.png', import.meta.url).pathname;

	expect((await page.request.get(api.href)).status()).toBe(403);
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	const photoHead = await page.request.head(api.href);
	expect(photoHead.status()).toBe(200);
	expect(await photoHead.text()).toBe('');
	await skipFonts(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(new URL(profilePath, dash).href);
	await page.getByRole('link', { name: 'Change photo' }).click();
	await expect(page).toHaveURL(new URL(`${profilePath}/edit?from=profile`, dash).href);
	const upload = page.getByLabel('Choose photo');
	await upload.setInputFiles({
		name: 'not-a-photo.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('test'),
	});
	await expect(page.getByRole('alert')).toHaveText('Choose a supported image type.');
	await upload.setInputFiles(fixture);
	await expect(page.getByRole('status')).toHaveText('android-chrome-192x192.png');
	await expect(page.locator('[data-selected-photo]')).toBeVisible();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL(new URL(`${profilePath}?photo=saved`, dash).href);
	await expect(page.getByRole('status')).toHaveText('Speaker photo saved.');
	const first = await readPhoto();
	const oldKey = `speakers/${speaker.id}/${first.photo_version}`;
	expect(await speakerPhotos.head(oldKey)).not.toBeNull();
	for (const width of [64, 128, 192]) {
		const path = `${first.photo_url}?v=${first.photo_version}&w=${width}`;
		const solidImage = await page.request.get(new URL(path, dash).href);
		const legacyImage = await page.request.get(new URL(path, url).href);
		expect(solidImage.status()).toBe(200);
		expect(legacyImage.status()).toBe(200);
		expect(solidImage.headers()['content-type']).toContain('image/webp');
		expect(await legacyImage.body()).toEqual(await solidImage.body());
	}
	expect((await page.request.get(new URL(`${first.photo_url}?w=999`, dash).href)).status()).toBe(
		400,
	);

	await page.getByRole('link', { name: 'Change photo' }).click();
	await expect(page.locator('[data-current-photo]')).toBeVisible();
	const replacementBytes = Array.from(await readFile(fixture));
	await page.locator('[data-photo-drop-zone]').evaluate((zone, bytes) => {
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(
			new File([new Uint8Array(bytes)], 'replacement.png', { type: 'image/png' }),
		);
		zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
	}, replacementBytes);
	await expect(page.getByRole('status')).toHaveText('replacement.png');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL(new URL(`${profilePath}?photo=saved`, dash).href);
	const replacement = await readPhoto();
	expect(replacement.photo_version).not.toBe(first.photo_version);
	await expect.poll(() => speakerPhotos.head(oldKey)).toBeNull();
	const newKey = `speakers/${speaker.id}/${replacement.photo_version}`;

	// A stale confirmation and a cross-origin request must not remove the current version.
	expect(
		(
			await page.request.delete(api.href, { headers, form: { confirm: first.photo_version } })
		).status(),
	).toBe(409);
	expect(
		(
			await page.request.delete(api.href, {
				headers: { ...headers, Origin: url.origin },
				form: { confirm: replacement.photo_version },
			})
		).status(),
	).toBe(403);
	expect(await speakerPhotos.head(newKey)).not.toBeNull();

	await db.prepare('UPDATE talks SET allow_photo_publication = 0 WHERE id = ?').bind(talk.id).run();
	await page.goto(new URL(eventPath, dash).href);
	const card = page.getByRole('article').filter({ hasText: 'Photo talk' });
	await card.hover();
	const presented = card.getByRole('switch', { name: 'Presented' });
	const presentedX = await presented.evaluate((element) => element.getBoundingClientRect().x);
	await card.getByRole('link', { name: 'Manage photo' }).click();
	await expect(page.getByRole('heading', { name: 'Photo unavailable' })).toBeVisible();
	await expect(
		page.getByText('The speaker did not give photo publication consent for this talk.'),
	).toBeVisible();
	await page.getByRole('link', { name: 'Remove photo' }).click();
	await expect(page.getByRole('heading', { name: 'Remove photo' })).toBeVisible();
	await page.getByRole('button', { name: 'Remove photo' }).click();
	await expect(page).toHaveURL(new URL(`${eventPath}?photo=removed#talks-heading`, dash).href);
	await expect(page.getByRole('status')).toHaveText('Speaker photo removed.');
	expect(await readPhoto()).toEqual({ photo_url: null, photo_version: null });
	expect(await speakerPhotos.head(newKey)).toBeNull();
	await expect(card.getByRole('img', { name: 'Do not publish the speaker’s photo' })).toBeVisible();
	await expect(
		card.getByRole('link', { name: /change speaker photo|manage photo/i, includeHidden: true }),
	).toHaveCount(0);
	await expect(
		card.getByRole('button', {
			name: 'Speaker refused permission to post their photo',
			includeHidden: true,
		}),
	).toHaveCount(0);
	expect(await presented.evaluate((element) => element.getBoundingClientRect().x)).toBe(presentedX);
});
