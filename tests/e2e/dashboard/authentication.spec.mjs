import { expect } from '@playwright/test';
import { test, chooseOption } from '../fixtures/dashboard.mjs';
import { addUpcomingEvent } from '../fixtures/helpers.mjs';

test('validates Access assertions and masks the maintainer’s email', async ({
	page,
	request,
	worker,
}) => {
	const { url, dashboard, signToken } = worker;
	const [valid, wrongAudience, expired] = await Promise.all([
		signToken({ email: 'maintainer@example.test' }),
		signToken({ audience: 'staging-audience' }),
		signToken({ expires: Math.floor(Date.now() / 1000) - 60 }),
	]);
	const [header, claims, signature] = valid.split('.');
	const invalidSignature = `${header}.${claims}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
	const session = (token) =>
		request.get(new URL('/api/session', dashboard).href, {
			headers: { 'Cf-Access-Jwt-Assertion': token },
		});

	for (const path of ['/events', '/api/session', '/api/events', '/__dash/']) {
		const response = await request.get(new URL(path, dashboard).href);
		expect(response.status(), path).toBe(403);
		expect(response.headers()['cache-control']).toBe('private, no-store');
	}
	for (const token of ['invalid', wrongAudience, expired, invalidSignature]) {
		expect((await session(token)).status()).toBe(403);
	}
	const legacy = new URL('/dashboard/events', url).href;
	const deniedRedirect = await request.get(legacy, {
		headers: { 'Cf-Access-Jwt-Assertion': wrongAudience },
		maxRedirects: 0,
	});
	expect(deniedRedirect.status()).toBe(403);

	const response = await session(valid);
	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('private, no-store');
	expect(await response.json()).toEqual({
		maskedEmail: 'ma...r@e...e.test',
		websiteOrigin: 'https://barcamp.zuerich',
	});

	for (const [address, maskedEmail] of [
		['a@b.ch', 'a...a@b...b.ch'],
		['abc@example.com', 'a...c@e...e.com'],
		['maintainer@sub.example.com', 'ma...r@s...e.com'],
		['missing-domain', undefined],
	]) {
		const token = await signToken({ email: address });
		const maskedSession = await session(token);
		expect(maskedSession.status()).toBe(200);
		expect(await maskedSession.json()).toEqual({
			...(maskedEmail && { maskedEmail }),
			websiteOrigin: 'https://barcamp.zuerich',
		});
	}

	const headers = { 'Cf-Access-Jwt-Assertion': valid };
	const head = await request.head(new URL('/api/session', dashboard).href, { headers });
	expect(head.status()).toBe(200);
	expect(await head.text()).toBe('');

	const speakers = await request.get(new URL('/api/SPEAKERS/', dashboard).href, { headers });
	expect(speakers.status()).toBe(200);
	expect(await speakers.json()).toMatchObject({ speakers: [] });

	const id = crypto.randomUUID().toUpperCase();
	const event = await request.get(new URL(`/api/Events/${id}`, dashboard).href, { headers });
	expect(event.status()).toBe(404);
	expect(await event.json()).toEqual({ error: 'Event not found.' });
	const settings = await request.head(new URL(`/api/events/${id}/settings`, dashboard).href, {
		headers,
	});
	expect(settings.status()).toBe(405);
	expect(settings.headers()['allow']).toBe('PATCH');

	const unmatched = await request.get(new URL('/api/events/invalid-id', dashboard).href, {
		headers,
	});
	expect(unmatched.status()).toBe(404);
	expect(await unmatched.text()).toBe('Not found');
	expect(unmatched.headers()['cache-control']).toBe('private, no-store');

	for (const path of [
		'/api/docs',
		'/api/openapi.json',
		'/api/docs/swagger-ui.js',
		'/api/docs/swagger-ui.css',
		'/api/docs/init.js',
	]) {
		const denied = await request.get(new URL(path, dashboard).href);
		expect(denied.status(), path).toBe(403);
		const publicResponse = await request.get(new URL(path, url).href, { headers });
		expect(publicResponse.status(), path).toBe(404);
	}

	const spec = await request.get(new URL('/api/openapi.json', dashboard).href, { headers });
	expect(spec.status()).toBe(200);
	expect(spec.headers()['cache-control']).toBe('private, no-store');
	const document = await spec.json();
	expect(document.openapi).toBe('3.1.0');
	expect(document.paths['/events/{eventId}/talks/{talkId}'].delete.responses[204]).toBeDefined();
	expect(
		document.paths['/speakers/{speakerId}/photo'].put.requestBody.content['multipart/form-data'],
	).toBeDefined();

	await page.context().setExtraHTTPHeaders(headers);
	const docs = await page.goto(new URL('/api/docs', dashboard).href);
	expect(docs.status()).toBe(200);
	expect(docs.headers()['cache-control']).toBe('private, no-store');
	await expect(page.getByRole('heading', { name: /Barcamp Zürich dashboard API/ })).toBeVisible();
	const listEvents = page.locator('.opblock').filter({ hasText: 'List events' });
	await listEvents.getByRole('button', { name: /List events/ }).click();
	await listEvents.getByRole('button', { name: 'Try it out' }).click();
	const [events] = await Promise.all([
		page.waitForResponse((response) => new URL(response.url()).pathname === '/api/events'),
		listEvents.getByRole('button', { name: 'Execute' }).click(),
	]);
	expect(events.status()).toBe(200);
	expect(await events.json()).toMatchObject({ events: [] });
});

test('preserves event edits when the dashboard session expires before saving', async ({
	organizer,
	worker,
}) => {
	const { dashboard, db, token, signToken } = worker;
	const id = await addUpcomingEvent(db, 'Original event', '2099-02-19T17:00:00Z', 0);
	const eventPath = `/events/${id}`;
	const endpoint = new URL(`/api${eventPath}`, dashboard).href;
	const edit = new URL(`${eventPath}/edit`, dashboard).href;
	const savedEvent = () =>
		db.prepare('SELECT title, starts_at, public FROM events WHERE id = ?').bind(id).first();
	const original = await savedEvent();
	await organizer.goto(edit);
	const title = organizer.getByLabel('Event title');
	const time = organizer.getByLabel('Start time', { exact: true });
	const save = organizer.getByRole('button', { name: 'Save changes' });
	await title.fill('Updated event');
	await time.fill('19:30');
	await chooseOption(organizer, 'Visibility', 'Public');

	await organizer.setExtraHTTPHeaders({
		'Cf-Access-Jwt-Assertion': await signToken({ expires: '-1m' }),
	});
	const [denied] = await Promise.all([organizer.waitForResponse(endpoint), save.click()]);
	expect(denied.status()).toBe(403);
	await expect(organizer.getByRole('alert')).toHaveText(
		'Sign in with a maintainer account to continue.',
	);
	await expect(organizer).toHaveURL(edit);
	await expect(title).toHaveValue('Updated event');
	await expect(time).toHaveValue('19:30');
	await expect(organizer.getByRole('button', { name: /^Visibility\b/ })).toContainText('Public');
	expect(await savedEvent()).toEqual(original);

	await organizer.setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await save.click();
	await expect(organizer).toHaveURL(new URL(eventPath, dashboard).href);
	await expect(organizer.getByRole('heading', { name: 'Updated event' })).toBeVisible();
	expect(await savedEvent()).toEqual({
		title: 'Updated event',
		starts_at: Date.parse('2099-02-19T18:30:00Z') / 1000,
		public: 1,
	});
});
