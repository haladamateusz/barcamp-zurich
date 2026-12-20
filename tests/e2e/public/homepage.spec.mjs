import { expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { test } from '../fixtures/worker.mjs';
import { addUpcomingEvent, skipFonts } from '../fixtures/helpers.mjs';

test('returns from each legal page through the public mobile navigation', async ({
	page,
	worker,
}) => {
	const { url } = worker;
	await page.setViewportSize({ width: 390, height: 844 });
	await skipFonts(page);
	await page.goto(url.href);
	const menu = page.getByLabel('Navigation menu', { exact: true });
	const panel = page.getByRole('navigation', { name: 'Mobile navigation' });
	const legal = page.getByRole('navigation', { name: 'Legal' });
	await expect(menu).toHaveAttribute('aria-expanded', 'false');
	await menu.click();
	await panel.getByRole('link', { name: 'What?' }).focus();
	await page.keyboard.press('Escape');
	await expect(menu).toBeFocused();
	await expect(menu).toHaveAttribute('aria-expanded', 'false');
	await expect(panel).toBeHidden();

	for (const [policy, path, link, anchor] of [
		['Code of Conduct', '/code-of-conduct', 'What?', '#what'],
		['Privacy Policy', '/privacy', 'Where?', '#where'],
		['Imprint', '/imprint', 'Why?', '#why'],
	]) {
		const policyLink = legal.getByRole('link', { name: policy });
		await policyLink.click();
		await expect(page).toHaveURL(new URL(path, url).href);
		await expect(page.getByRole('heading', { name: policy, level: 1 })).toBeVisible();
		await expect(policyLink).toHaveAttribute('aria-current', 'page');
		await expect(menu).toHaveAttribute('aria-expanded', 'false');
		await menu.click();
		await expect(menu).toHaveAttribute('aria-expanded', 'true');
		await panel.getByRole('link', { name: link, exact: true }).click();
		await expect(page).toHaveURL(new URL(anchor, url).href);
		await expect(menu).toHaveAttribute('aria-expanded', 'false');
		await expect(panel).toBeHidden();
		await expect(page.locator(anchor).getByRole('heading', { level: 2 })).toBeInViewport({
			ratio: 1,
		});
	}

	// A same-page anchor must close the menu without relying on a document reload.
	await menu.click();
	await panel.getByRole('link', { name: 'What?' }).click();
	await expect(page).toHaveURL(new URL('#what', url).href);
	await expect(menu).toHaveAttribute('aria-expanded', 'false');
	await expect(panel).toBeHidden();
	await expect(page.getByRole('heading', { name: 'What is Barcamp?' })).toBeInViewport();
});

test('keeps the production canonical URL and serves the social preview on each host', async ({
	page,
	worker,
}) => {
	const { app } = worker;
	// Dispatch the public URLs to the local Worker without contacting either deployment.
	const canonical = 'https://barcamp.zuerich/';
	for (const home of [canonical, 'https://dev.barcamp.zuerich/']) {
		const response = await app.fetch(home);
		expect(response.status).toBe(200);
		const metadata = await page.evaluate(
			(html) => {
				const doc = new DOMParser().parseFromString(html, 'text/html');
				return {
					canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute('href'),
					url: doc.querySelector('meta[property="og:url"]')?.content,
					image: doc.querySelector('meta[property="og:image"]')?.content,
					width: doc.querySelector('meta[property="og:image:width"]')?.content,
					height: doc.querySelector('meta[property="og:image:height"]')?.content,
					twitterImage: doc.querySelector('meta[name="twitter:image"]')?.content,
				};
			},
			await response.text(),
		);
		const image = new URL('/social-preview.png', home).href;
		expect(metadata).toMatchObject({ canonical, url: canonical, image, twitterImage: image });
		const preview = await app.fetch(metadata.image);
		expect(preview.status).toBe(200);
		expect(preview.headers.get('content-type')).toContain('image/png');
		const png = Buffer.from(await preview.arrayBuffer()).toString('base64');
		const dimensions = await page.evaluate(async (data) => {
			const img = new Image();
			img.src = `data:image/png;base64,${data}`;
			await img.decode();
			return [img.naturalWidth, img.naturalHeight];
		}, png);
		expect(dimensions).toEqual([Number(metadata.width), Number(metadata.height)]);
	}
});

for (const width of [390, 1496]) {
	test(`homepage navbar stays in place during hydration at ${width}px`, async ({
		page,
		worker,
	}) => {
		const { url } = worker;
		await page.setViewportSize({ width, height: 850 });
		await skipFonts(page);

		const { promise: scriptsReady, resolve: releaseScripts } = Promise.withResolvers();
		await page.route('**/*', async (route) => {
			if (route.request().resourceType() === 'script') await scriptsReady;
			await route.fallback();
		});

		const header = page.getByRole('banner');
		const navbar = page.locator('[data-site-navbar]');
		let initialBox;
		try {
			await page.goto(url.href, { waitUntil: 'commit' });
			await expect(header).toHaveCSS('box-shadow', 'none');
			initialBox = await header.boundingBox();
			await expect(page.locator('astro-island[ssr]').filter({ has: header })).toHaveCount(1);
		} finally {
			releaseScripts();
		}

		await expect(page.locator('astro-island[ssr]').filter({ has: header })).toHaveCount(0);
		expect(await header.boundingBox()).toEqual(initialBox);

		await page.evaluate(() => window.scrollTo({ top: 200, behavior: 'instant' }));
		await expect(navbar).not.toHaveAttribute('data-at-top');
		await expect
			.poll(async () => (await header.boundingBox()).width)
			.toBeLessThan(initialBox.width);

		await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
		await expect(navbar).toHaveAttribute('data-at-top', '');
		await expect.poll(() => header.boundingBox()).toEqual(initialBox);
	});
}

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
