import { expect } from '@playwright/test';
import { test, chooseOption, chooseStart, setVisibility } from './fixtures/dashboard.mjs';
import { stubTurnstile } from './fixtures/worker.mjs';
import { addPollTalks, addUpcomingEvent, openPoll, skipFonts } from './fixtures/helpers.mjs';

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
