import { expect, test } from '@playwright/test';
import { withVotingWorker } from './worker.mjs';

for (const width of [390, 1496]) {
	test(`homepage navbar stays in place during hydration at ${width}px`, async ({
		page,
	}, testInfo) => {
		await withVotingWorker(async ({ url }) => {
			await page.setViewportSize({ width, height: 850 });
			await page.route('https://fonts.googleapis.com/**', (route) => route.abort());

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
		}, testInfo);
	});
}
