import { expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { test } from '../fixtures/dashboard.mjs';
import { addUpcomingEvent, openPoll, skipFonts } from '../fixtures/helpers.mjs';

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
