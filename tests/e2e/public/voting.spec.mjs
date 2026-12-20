import { expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { test } from '../fixtures/worker.mjs';
import { addPollTalks, expectCenteredOutcome, openPoll, skipFonts } from '../fixtures/helpers.mjs';

async function recordedChoices(db, pollId) {
	const { results } = await db
		.prepare('SELECT talk_id FROM votes WHERE poll_id = ? ORDER BY choice_number')
		.bind(pollId)
		.all();
	return results.map(({ talk_id }) => talk_id);
}

test('centers empty and unavailable poll and submission pages', async ({ page, worker }) => {
	const { url, db } = worker;
	const missingPoll = '12345678-1234-4234-8234-123456789abc';
	await skipFonts(page);

	async function expectOutcome(path, status, heading, iconPath) {
		const response = await page.goto(new URL(path, url).href);
		expect(response.status()).toBe(status);
		const main = page.getByRole('main');
		await expect(main.getByRole('heading')).toHaveCount(1);
		await expect(main.getByRole('paragraph')).toHaveCount(0);
		await expect(main.locator('svg path')).toHaveAttribute('d', iconPath);
		await expectCenteredOutcome(page, main.getByRole('heading', { name: heading, exact: true }));
	}

	await expectOutcome(`/vote/${missingPoll}`, 404, 'Voting has closed', 'M12 6.5V12l3.5 2');
	await expectOutcome(
		`/vote/${missingPoll}/results`,
		404,
		'No poll to display',
		'm8 8 8 8m0-8-8 8',
	);

	await db.prepare('ALTER TABLE events RENAME TO unavailable_events').run();
	await expectOutcome(`/vote/${missingPoll}`, 503, 'Voting has closed', 'M12 6.5V12l3.5 2');
	await expectOutcome(
		`/submit-talk/${missingPoll}`,
		503,
		'Talk submissions are closed',
		'm8 8 8 8m0-8-8 8',
	);
	await expectOutcome(
		`/vote/${missingPoll}/results`,
		503,
		'No poll to display',
		'm8 8 8 8m0-8-8 8',
	);
});

test('redirects legacy links and keeps a legacy vote scoped to its original poll', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const startsAt = new Date();
	const day = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Zurich',
		dateStyle: 'short',
	}).format(startsAt);
	const { id: original } = await openPoll(db, startsAt);
	const { id: second } = await openPoll(db, startsAt);
	const [oldTalk] = await addPollTalks(db, original, 'Original talk');
	await db
		.prepare(
			`INSERT INTO talks (event_id, speaker_id, title)
		 SELECT polls.event_id, talks.speaker_id, 'Second poll talk'
		 FROM polls JOIN talks ON talks.id = ? WHERE polls.id = ?`,
		)
		.bind(oldTalk, second)
		.run();
	await db.prepare('UPDATE polls SET legacy_voter_day = ? WHERE id = ?').bind(day, original).run();
	await skipFonts(page);
	await page.goto(new URL(`/vote/${original}`, url).href);
	const cookie = (await page.context().cookies()).find(
		({ name }) => name === `__Host-barcamp-vote-${day}`,
	);
	expect(cookie).toBeDefined();
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(`${day}:${cookie.value}`),
	);
	await db
		.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
		.bind(original, Buffer.from(hash).toString('hex'), oldTalk)
		.run();

	await page.goto(new URL(`/vote?poll=${original}`, url).href);
	await expect(page).toHaveURL(new URL(`/vote/${original}`, url).href);
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
	await page.goto(new URL(`/vote/results?poll=${original}`, url).href);
	await expect(page).toHaveURL(new URL(`/vote/${original}/results`, url).href);
	await expect(page.getByText('1 vote cast', { exact: true })).toBeVisible();

	await page.goto(new URL(`/vote/${second}`, url).href);
	await page.getByRole('checkbox', { name: /Second poll talk/ }).check();
	await page.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
});

test('fits the poll and rankings to the screen and keeps the last talk reachable after resizing', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	await skipFonts(page);
	const { id } = await openPoll(db);
	const speaker = await db
		.prepare("INSERT INTO speakers (name) VALUES ('Test Speaker') RETURNING id")
		.first();
	await db
		.prepare(
			`
		WITH RECURSIVE ranks(number) AS (
			SELECT 1 UNION ALL SELECT number + 1 FROM ranks WHERE number < 20
		)
		INSERT INTO talks (event_id, title, speaker_id, published)
		SELECT event_id, printf('Talk %02d', number), ?, 1
		FROM polls CROSS JOIN ranks WHERE polls.id = ?
	`,
		)
		.bind(speaker.id, id)
		.run();

	const viewports = [
		{ width: 1440, height: 1200 },
		{ width: 390, height: 650 },
	];
	await page.setViewportSize(viewports[0]);
	await page.goto(new URL(`/vote/${id}`, url).href);
	const choices = page.getByRole('region', { name: 'Talks on this poll' });
	const voteButton = page.getByRole('button', { name: 'Vote', exact: true });
	await expect(choices).toHaveAttribute('data-virtual');
	await expect(choices).toHaveAttribute('tabindex', '0');
	await expect(choices).toHaveCSS('scrollbar-gutter', 'stable');
	await expect(choices).toHaveCSS('scroll-snap-type', 'none');
	await expect(
		choices.getByRole('checkbox', { name: 'Talk 06 Test Speaker', exact: true }),
	).toBeInViewport();

	for (const viewport of viewports) {
		await page.setViewportSize(viewport);
		await expect
			.poll(async () => {
				const box = await voteButton.boundingBox();
				return viewport.height - (box.y + box.height);
			})
			.toBeCloseTo(64, 0);
	}

	const choicesBox = await choices.boundingBox();
	const voteBox = await voteButton.boundingBox();
	expect(voteBox.x).toBeCloseTo(choicesBox.x, 0);
	expect(voteBox.width).toBeCloseTo(choicesBox.width, 0);

	await choices
		.getByRole('checkbox', { name: 'Talk 01 Test Speaker', exact: true })
		.press('ArrowUp');
	const lastChoice = choices.getByRole('checkbox', { name: 'Talk 20 Test Speaker', exact: true });
	await expect(lastChoice).toBeFocused();
	await expect(lastChoice).toBeInViewport({ ratio: 1 });

	await page.setViewportSize(viewports[0]);
	await page.goto(new URL(`/vote/${id}/results`, url).href);
	const rankings = page.getByRole('region', { name: 'Talk rankings' });
	await expect(rankings).toHaveAttribute('data-virtual');
	await expect(rankings).toHaveAttribute('tabindex', '0');
	await expect(rankings).toHaveCSS('scrollbar-gutter', 'stable');
	await expect(rankings).toHaveCSS('scroll-snap-type', 'none');
	await expect(rankings.getByText('Talk 06', { exact: true })).toBeInViewport();
	const heading = page.getByRole('heading', { name: 'Live voting results' });
	const voteCount = page.getByText('0 votes cast', { exact: true });

	for (const viewport of viewports) {
		await page.setViewportSize(viewport);
		const headingBox = await heading.boundingBox();
		const countBox = await voteCount.boundingBox();
		expect(countBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
		expect(countBox.y).toBeLessThan(headingBox.y + headingBox.height);
		await expect
			.poll(async () => {
				const box = await rankings.boundingBox();
				return viewport.height - (box.y + box.height);
			})
			.toBeCloseTo(64, 0);
	}

	await rankings.focus();
	await page.keyboard.press('End');
	await expect(rankings.getByText('Talk 20', { exact: true })).toBeInViewport({ ratio: 1 });
});

test('records choices from the start, middle and end of a virtualized poll', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id } = await openPoll(db);
	const talks = Array.from(
		{ length: 31 },
		(_, index) => `Talk ${String(index + 1).padStart(2, '0')}`,
	);
	const ids = await addPollTalks(db, id, ...talks);
	await skipFonts(page);
	await page.setViewportSize({ width: 390, height: 650 });
	await page.goto(new URL(`/vote/${id}`, url).href);

	const list = page.getByRole('region', { name: 'Talks on this poll' });
	const choice = (index) => list.getByRole('checkbox', { name: `${talks[index]} Test Speaker` });
	await expect(list).toHaveAttribute('data-virtual');
	await choice(0).check();
	await list.evaluate((element) => {
		element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
	});
	await choice(15).check();
	await list.press('End');
	await choice(30).check();
	// The form must include selections even after the list removes their inputs.
	for (const id of [ids[0], ids[15]]) {
		await expect(list.locator(`input[value="${id}"]`)).not.toBeAttached();
	}
	await expect(page.getByText('3 of 3 selected')).toBeVisible();
	await page.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
	expect(await recordedChoices(db, id)).toEqual([ids[0], ids[15], ids[30]]);
});

test('blocks empty ballots and a fourth choice but allows replacing a selection', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id } = await openPoll(db);
	const [alpha, , charlie, delta] = await addPollTalks(
		db,
		id,
		'Alpha',
		'Bravo',
		'Charlie',
		'Delta',
	);
	await skipFonts(page);
	const poll = new URL(`/vote/${id}`, url).href;
	let posts = 0;
	page.on('request', (request) => {
		if (request.url() === poll && request.method() === 'POST') posts++;
	});
	await page.goto(poll);
	const vote = page.getByRole('button', { name: 'Vote', exact: true });
	const choice = (name) => page.getByRole('checkbox', { name: `${name} Test Speaker` });
	await vote.click();
	await expect(page.getByText('Select a talk to vote.')).toBeVisible();
	await expect(choice('Alpha')).toBeFocused();
	expect(posts).toBe(0);

	for (const name of ['Alpha', 'Bravo', 'Charlie']) await choice(name).check();
	await expect(page.getByText('3 of 3 selected')).toBeVisible();
	await choice('Delta').click();
	await expect(choice('Delta')).not.toBeChecked();
	await expect(page.getByText('Limit of 3 reached.')).toBeVisible();
	await choice('Bravo').uncheck();
	await expect(page.getByText('2 of 3 selected')).toBeVisible();
	await choice('Delta').check();
	await expect(page.getByText('3 of 3 selected')).toBeVisible();
	await vote.click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
	expect(posts).toBe(1);
	expect(await recordedChoices(db, id)).toEqual([alpha, charlie, delta]);
});

test('records one ballot per browser and rejects a mixed-event ballot atomically', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	const [firstTalk, secondTalk, thirdTalk] = await addPollTalks(
		db,
		pollId,
		'First choice',
		'Second choice',
		'Third choice',
	);
	const otherEvent = await db
		.prepare(
			"INSERT INTO events (title, starts_at, venue_id, public) SELECT 'Another Barcamp', starts_at + 86400, venue_id, 1 FROM events WHERE id = (SELECT event_id FROM polls WHERE id = ?) RETURNING id",
		)
		.bind(pollId)
		.first();
	const foreignTalk = await db
		.prepare(
			"INSERT INTO talks (event_id, title, speaker_id) SELECT ?, 'Another event talk', speaker_id FROM talks WHERE id = ? RETURNING id",
		)
		.bind(otherEvent.id, firstTalk)
		.first();
	const poll = new URL(`/vote/${pollId}`, url).href;
	const votes = () => recordedChoices(db, pollId);
	const submit = (tab, ...talks) =>
		tab.request.post(poll, {
			headers: { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' },
			data: new URLSearchParams(talks.map((talk) => ['talk', talk])).toString(),
			maxRedirects: 0,
		});

	await skipFonts(page);
	await page.goto(poll);
	const secondTab = await page.context().newPage();
	await skipFonts(secondTab);
	await secondTab.goto(poll);

	const invalid = await submit(page, firstTalk, foreignTalk.id);
	expect(invalid.status()).toBe(400);
	expect(await votes()).toEqual([]);

	// Both tabs have the same voter cookie and submit before either sees confirmation.
	const duplicate = await Promise.all([
		submit(page, firstTalk, secondTalk),
		submit(secondTab, firstTalk, secondTalk),
	]);
	expect(duplicate.map((response) => response.status())).toEqual([303, 303]);
	expect(await votes()).toEqual([firstTalk, secondTalk]);
	expect((await submit(secondTab, thirdTalk)).status()).toBe(303);
	expect(await votes()).toEqual([firstTalk, secondTalk]);
	await secondTab.reload();
	await expect(secondTab.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
});
