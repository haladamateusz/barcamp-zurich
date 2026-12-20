import { expect } from '@playwright/test';

export function skipFonts(page) {
	return page.route('https://fonts.googleapis.com/**', (route) => route.abort());
}

export async function addUpcomingEvent(db, title, startsAt, visibility = 1) {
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

export async function addPollTalks(db, pollId, ...titles) {
	const speaker = await db
		.prepare("INSERT INTO speakers (name) VALUES ('Test Speaker') RETURNING id")
		.first();
	const inserts = await db.batch(
		titles.map((title) =>
			db
				.prepare(
					'INSERT INTO talks (event_id, title, speaker_id) SELECT event_id, ?, ? FROM polls WHERE id = ? RETURNING id',
				)
				.bind(title, speaker.id, pollId),
		),
	);
	return inserts.map(({ results: [talk] }) => talk.id);
}

export async function openPoll(db, startsAt = new Date()) {
	const venue = await db
		.prepare(
			"INSERT INTO venues (title, street) VALUES ('Test venue', 'Test address') RETURNING id",
		)
		.first();
	const event = await db
		.prepare(
			`
		INSERT INTO events (title, starts_at, venue_id, public, talk_submissions_open)
		VALUES ('Test Barcamp', ?, ?, 1, 1)
		RETURNING id
	`,
		)
		.bind(Math.floor(startsAt.getTime() / 1000), venue.id)
		.first();
	return db
		.prepare(
			`
		INSERT INTO polls (event_id, voting_open) VALUES (?, 1) RETURNING id
	`,
		)
		.bind(event.id)
		.first();
}

export async function expectCenteredOutcome(page, heading, action) {
	const originalViewport = page.viewportSize();
	const main = page.getByRole('main');
	await expect(heading).toBeVisible();
	await expect(heading).toHaveCSS('text-align', 'center');
	for (const viewport of [
		{ width: 390, height: 650 },
		{ width: 1440, height: 900 },
	]) {
		await page.setViewportSize(viewport);
		const { first, last, top, height, topPadding } = await main.evaluate((element) => {
			const items = Array.from(element.children).filter((child) => child.getClientRects().length);
			const bounds = element.getBoundingClientRect();
			return {
				first: items[0].getBoundingClientRect().top,
				last: items.at(-1).getBoundingClientRect().bottom,
				top: bounds.top,
				height: bounds.height,
				topPadding: Number.parseFloat(getComputedStyle(element).paddingTop),
			};
		});
		const desktopOffset = viewport.width >= 1024 ? viewport.height * 0.15 : 0;
		expect((first + last) / 2).toBeCloseTo(top + (height + topPadding - 32) / 2 - desktopOffset, 0);
		const icon = main.locator('svg:visible');
		const headingLabel = heading.locator(':scope > span');
		const headingBox = await ((await headingLabel.count()) ? headingLabel : heading).boundingBox();
		const iconBox = await icon.boundingBox();
		const pageWidth = await page.locator('body').evaluate((body) => body.clientWidth);
		expect(iconBox.y + iconBox.height).toBeLessThan(headingBox.y);
		for (const box of [iconBox, headingBox, ...(action ? [await action.boundingBox()] : [])]) {
			expect(box.x + box.width / 2).toBeCloseTo(pageWidth / 2, 0);
		}
	}
	await page.setViewportSize(originalViewport);
}

export async function submitTalk(page, title) {
	await page.getByRole('textbox', { name: 'Talk title' }).fill(title);
	await page.getByRole('textbox', { name: 'Speaker name' }).fill('Test Speaker');
	const [response] = await Promise.all([
		page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname === '/api/submissions' &&
				response.request().method() === 'POST',
		),
		page.getByRole('button', { name: 'Submit talk', exact: true }).click(),
	]);
	return response;
}
