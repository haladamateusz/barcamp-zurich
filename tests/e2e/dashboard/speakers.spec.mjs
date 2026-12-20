import { expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { test } from '../fixtures/dashboard.mjs';
import { addUpcomingEvent, skipFonts } from '../fixtures/helpers.mjs';

test('loads additional speakers in Solid and opens a profile with its assigned talks', async ({
	page,
	worker,
}) => {
	const { dashboard: dash, db, token } = worker;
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
	const { dashboard: dash, url, db, token, speakerPhotos } = worker;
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
	const fixture = new URL('../../../public/android-chrome-192x192.png', import.meta.url).pathname;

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
