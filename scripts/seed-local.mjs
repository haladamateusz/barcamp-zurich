import { faker } from '@faker-js/faker';
import { randomUUID } from 'node:crypto';
import { speakerPhotoPath } from '../shared/speaker-photos.ts';
import { dayInZurich, parseZurichDateTime, zurichDayBounds } from '../shared/zurich-day.ts';
import { demoVenues, fillDemoVenues, insertDemoVenues } from './helpers/demo-venues.mjs';
import { d1Local, day, openLocalStorage, sqlString } from './helpers/local-poll.mjs';
import { seedSpeakerPhotos } from './helpers/seed-speaker-photos.mjs';
import { openDevelopmentStorage } from './helpers/development-storage.mjs';
import { purgeDemoData } from './helpers/purge-demo-data.mjs';
import { seedPollQrCodes } from './helpers/seed-poll-qr-codes.mjs';

const [todayVenue, upcomingVenue, ...pastVenues] = faker.helpers
	.arrayElements(demoVenues, 5)
	.map(({ title }) => sqlString(title));

const zurichVenues = `SELECT id FROM venues WHERE city = 'Zürich' OR street = 'Zürich'`;
const isZurichVenue = `events.venue_id IN (${zurichVenues})`;

function demoVenueId(title) {
	return `(SELECT id FROM venues WHERE title = ${title} AND (city = 'Zürich' OR street = 'Zürich')
    ORDER BY id LIMIT 1)`;
}

function replaceTestVenue(venue, demoEvent) {
	return `UPDATE events SET venue_id = ${demoVenueId(venue)}
    WHERE venue_id IN (SELECT id FROM venues WHERE title = 'Test venue') AND ${demoEvent}`;
}

function sampleTalks(demoPoll, voteCounts, pastSpeakerCutoff) {
	const topics = [
		...faker.helpers.arrayElements(
			[
				'accessible web forms',
				'offline-first apps',
				'browser rendering',
				'event queues',
				'game development',
				'design systems',
				'database migrations',
				'Web Components',
				'API testing',
				'local-first collaboration',
			],
			5,
		),
		'CSS container queries',
		'distributed tracing',
		'SQLite on the edge',
		'optimistic updates',
		'incremental builds',
		'command-line tools',
		'browser storage',
		'feature flags',
		'static site search',
		'real-time dashboards',
	];
	const usesReturningSpeakers = pastSpeakerCutoff !== undefined;
	const positions = voteCounts.map((_, index) => index);
	const talkPublicationPositions = new Set(
		faker.helpers.arrayElements(positions, Math.ceil(voteCounts.length / 2)),
	);
	const photoPositions = new Set(
		faker.helpers.arrayElements(positions, Math.floor(voteCounts.length / 2)),
	);
	const consentWithoutPhotoPosition = usesReturningSpeakers
		? undefined
		: faker.helpers.arrayElement(positions.filter((index) => !photoPositions.has(index)));
	let photoSlot = 0;
	const rows = topics.slice(0, voteCounts.length).map((topic, index) => {
		const title = faker.helpers.arrayElement([
			`What I learned building ${topic}`,
			`A practical guide to ${topic}`,
			`Common mistakes with ${topic}`,
		]);
		const speaker = `${faker.person.firstName()} ${faker.person.lastName()}`;
		const speakerId = randomUUID();
		// Cycle through both fields, company only, neither, and link only.
		const profileVariant = index % 4;
		const company = profileVariant < 2 ? sqlString(faker.company.name()) : 'NULL';
		const social =
			profileVariant === 0 || profileVariant === 3
				? sqlString(`https://example.com/speakers/${speakerId}`)
				: 'NULL';
		const slot = photoPositions.has(index) ? ++photoSlot : 0;
		const allowsTalkPublication = Number(talkPublicationPositions.has(index));
		const allowsPhoto = Number(slot > 0 || index === consentWithoutPhotoPosition);
		return `(${index + 1}, ${sqlString(title)}, ${sqlString(speaker)}, ${sqlString(speakerId)},
			${company}, ${social}, ${voteCounts[index]}, ${slot}, ${allowsTalkPublication}, ${allowsPhoto})`;
	});
	const generated = `generated_talks(position, title, speaker, speaker_id, company, social, votes,
		photo_slot, allows_talk_publication, allows_photo)
		AS (VALUES ${rows.join(', ')})`;
	const fixtures = usesReturningSpeakers
		? `${generated}, returning_speakers AS (
			SELECT speakers.name, row_number() OVER (ORDER BY speakers.id) AS photo_slot
			FROM speakers WHERE photo_url = ${sqlString(speakerPhotoPath)} || speakers.id
			AND EXISTS (
				SELECT 1 FROM talks JOIN events ON events.id = talks.event_id
				WHERE talks.speaker_id = speakers.id AND talks.allow_photo_publication = 1
				AND talks.public_submission_key IS NULL AND events.starts_at < ${pastSpeakerCutoff}
				AND events.title IN ('Local past event #1', 'Local past event #2', 'Local past event #3')
			)
		), demo_talks AS (
			SELECT position, title, coalesce(returning_speakers.name, speaker) AS speaker, speaker_id,
				company, social, votes, allows_talk_publication, allows_photo
			FROM generated_talks LEFT JOIN returning_speakers USING (photo_slot)
		)`
		: `${generated}, demo_talks AS (
			SELECT position, title, speaker, speaker_id, company, social, votes, photo_slot,
				allows_talk_publication, allows_photo
			FROM generated_talks
		)`;
	const photoUrl = usesReturningSpeakers
		? 'NULL'
		: `CASE WHEN photo_slot > 0 THEN ${sqlString(speakerPhotoPath)} || speaker_id END`;

	return [
		`WITH ${fixtures}, ${demoPoll}
     INSERT INTO speakers (id, name, company, social, photo_url)
     SELECT speaker_id, speaker, company, social, ${photoUrl}
     FROM demo_talks CROSS JOIN demo_poll
     WHERE position > (SELECT COUNT(*) FROM talks WHERE event_id = demo_poll.event_id)
     ON CONFLICT (name) DO NOTHING`,
		`WITH ${fixtures}, ${demoPoll}
     INSERT INTO talks (event_id, title, speaker_id, allow_talk_publication, allow_photo_publication)
     SELECT demo_poll.event_id, demo_talks.title, speakers.id,
       demo_talks.allows_talk_publication, demo_talks.allows_photo
     FROM demo_talks CROSS JOIN demo_poll
     JOIN speakers ON speakers.name = demo_talks.speaker
     WHERE position > (SELECT COUNT(*) FROM talks WHERE event_id = demo_poll.event_id)
     ORDER BY position`,
		`WITH RECURSIVE ${fixtures}, ${demoPoll},
       vote_numbers(number) AS (
         SELECT 1
         UNION ALL
         SELECT number + 1 FROM vote_numbers WHERE number < (SELECT MAX(votes) FROM demo_talks)
       )
     INSERT INTO votes (poll_id, voter_hash, talk_id)
     SELECT demo_poll.id, printf('%064x', demo.position * 100 + numbers.number), talks.id
     FROM demo_talks AS demo CROSS JOIN demo_poll
     JOIN speakers ON speakers.name = demo.speaker
     JOIN talks ON talks.event_id = demo_poll.event_id AND talks.title = demo.title AND talks.speaker_id = speakers.id
     JOIN vote_numbers AS numbers ON numbers.number <= demo.votes
     ON CONFLICT (poll_id, voter_hash, choice_number) DO NOTHING`,
	];
}

function samplePoll(todayStart, todayEnd) {
	const eventId = sqlString(randomUUID());
	const titleSql = sqlString('Local voting test');
	const startsAt = Math.min(Math.floor(Date.now() / 1000) + 3 * 60 * 60, todayEnd - 1);
	const arrivingDemo = `events.starts_at = ${parseZurichDateTime(`${day}T10:00`)}
    AND ${numberedUpcomingDemo}`;
	const todayDemo = `events.title = ${titleSql} AND ${isZurichVenue}
    AND events.starts_at >= ${todayStart} AND events.starts_at < ${todayEnd}`;
	const demoPoll = `demo_poll(id, event_id) AS (
    SELECT polls.id, events.id FROM polls JOIN events ON events.id = polls.event_id
    WHERE ${todayDemo} ORDER BY events.id LIMIT 1
  )`;

	return [
		`UPDATE events SET title = ${titleSql} WHERE ${arrivingDemo}
     AND NOT EXISTS (SELECT 1 FROM events WHERE ${todayDemo})`,
		replaceTestVenue(todayVenue, todayDemo),
		`UPDATE events SET starts_at = ${startsAt} WHERE ${todayDemo}`,
		`INSERT INTO events (id, title, starts_at, venue_id, public)
     SELECT ${eventId}, ${titleSql}, ${startsAt}, ${demoVenueId(todayVenue)}, 1
     WHERE NOT EXISTS (SELECT 1 FROM events WHERE ${todayDemo})`,
		`INSERT INTO polls (event_id)
     SELECT id FROM events WHERE ${todayDemo}
     ON CONFLICT (event_id) DO NOTHING`,
		...sampleTalks(demoPoll, [12, 8, 5, 3, 0, 2, 7, 4, 0, 6, 2, 1, 0, 3, 0], todayStart),
	];
}

function pastPolls(todayStart, results) {
	const occupied = new Set(results.map((row) => dayInZurich.format(row.starts_at * 1000)));
	const candidate = new Date(`${day}T00:00:00Z`);
	return [
		[9, 6, 2],
		[12, 9, 7, 4, 1],
		[14, 11, 8, 5, 3, 2, 1, 0],
	].flatMap((voteCounts, index) => {
		let eventDay;
		do {
			candidate.setUTCDate(candidate.getUTCDate() - 7);
			eventDay = candidate.toISOString().slice(0, 10);
		} while (occupied.has(eventDay));

		const [start, end] = zurichDayBounds(candidate);
		const eventStart = parseZurichDateTime(`${eventDay}T18:00`);
		if (eventStart === undefined)
			throw new Error(`Could not schedule the demo event for ${eventDay}.`);
		const eventId = sqlString(randomUUID());
		const title = sqlString(`Local past event #${index + 1}`);
		const pastDemo = `starts_at < ${todayStart} AND title = ${title} AND ${isZurichVenue}
      AND EXISTS (SELECT 1 FROM polls WHERE event_id = events.id)`;
		const demoPoll = `demo_poll(id, event_id) AS (
      SELECT id, event_id FROM polls WHERE event_id = ${eventId}
    )`;

		return [
			replaceTestVenue(pastVenues[index], pastDemo),
			`INSERT INTO events (id, title, starts_at, venue_id, public)
       SELECT ${eventId}, ${title}, ${eventStart}, ${demoVenueId(pastVenues[index])}, 1
       WHERE NOT EXISTS (SELECT 1 FROM events WHERE starts_at >= ${start} AND starts_at < ${end})
         AND NOT EXISTS (SELECT 1 FROM events WHERE ${pastDemo})`,
			`INSERT INTO polls (event_id)
       SELECT id
       FROM events WHERE id = ${eventId}`,
			...sampleTalks(demoPoll, voteCounts),
		];
	});
}

const nextDay = new Date(`${day}T00:00:00Z`);
nextDay.setUTCDate(nextDay.getUTCDate() + 1);
const tomorrow = nextDay.toISOString().slice(0, 10);
const upcomingStart = parseZurichDateTime(`${tomorrow}T10:00`);
if (upcomingStart === undefined)
	throw new Error(`Could not schedule the demo event for ${tomorrow}.`);

const upcomingTitle = 'Local upcoming event';
const numberedTitle = sqlString(`${upcomingTitle} #${faker.number.int({ min: 1, max: 999 })}`);
const numberedUpcomingDemo = `${isZurichVenue} AND events.title LIKE ${sqlString(`${upcomingTitle} #%`)}`;
const upcomingDemo = `events.starts_at = ${upcomingStart} AND (${numberedUpcomingDemo}
  OR (${isZurichVenue} AND events.title = ${sqlString(upcomingTitle)}))`;
const [todayStart, todayEnd] = zurichDayBounds(new Date(`${day}T00:00:00Z`));
const resetDevelopment = process.argv.includes('--reset-development');
if (!resetDevelopment) d1Local(['migrations', 'apply', 'DB']);

const { env, dispose } = await (resetDevelopment ? openDevelopmentStorage() : openLocalStorage());
try {
	if (resetDevelopment) {
		// Check both remote buckets before deleting database rows.
		await Promise.all([env.SPEAKER_PHOTOS.list({ limit: 1 }), env.QR_CODES.list({ limit: 1 })]);
		await purgeDemoData(env);
	}
	const { results: pastEvents } = await env.DB.prepare(
		'SELECT starts_at FROM events WHERE starts_at < ?',
	)
		.bind(todayStart)
		.all();
	const linkedPoll = 'SELECT 1 FROM polls JOIN events ON events.id = polls.event_id';
	const needsCleanup = `NOT EXISTS (${linkedPoll} WHERE events.starts_at >= ${todayStart} AND events.starts_at < ${todayEnd})`;
	const statements = [
		...fillDemoVenues,
		...insertDemoVenues,
		// Remove dependents first so the cleanup works with foreign keys enabled.
		`DELETE FROM votes WHERE ${needsCleanup} AND (
     NOT EXISTS (${linkedPoll} WHERE polls.id = votes.poll_id)
     OR NOT EXISTS (
       SELECT 1 FROM talks
       JOIN polls ON polls.event_id = talks.event_id
       JOIN events ON events.id = polls.event_id
       WHERE talks.id = votes.talk_id
     )
   )`,
		`DELETE FROM talks WHERE ${needsCleanup}
     AND NOT EXISTS (
       SELECT 1 FROM events WHERE id = talks.event_id AND (starts_at < ${todayStart} OR (${upcomingDemo}))
     )
     AND NOT EXISTS (${linkedPoll} WHERE polls.event_id = talks.event_id)`,
		`DELETE FROM polls WHERE ${needsCleanup}
     AND NOT EXISTS (SELECT 1 FROM events WHERE events.id = polls.event_id)`,
		`DELETE FROM events WHERE ${needsCleanup} AND starts_at >= ${todayStart}
     AND NOT (${upcomingDemo})
     AND NOT EXISTS (SELECT 1 FROM polls WHERE polls.event_id = events.id)`,
		...pastPolls(todayStart, pastEvents),
		...samplePoll(todayStart, todayEnd),
		`UPDATE events SET title = ${numberedTitle}
     WHERE ${upcomingDemo} AND title = ${sqlString(upcomingTitle)}`,
		replaceTestVenue(upcomingVenue, upcomingDemo),
		`INSERT INTO events (title, starts_at, venue_id, public)
     SELECT ${numberedTitle}, ${upcomingStart}, ${demoVenueId(upcomingVenue)}, 1
     WHERE NOT EXISTS (SELECT 1 FROM events WHERE ${upcomingDemo})`,
		`INSERT INTO polls (event_id)
     SELECT events.id FROM events
     WHERE ${upcomingDemo}
       AND NOT EXISTS (SELECT 1 FROM polls WHERE event_id = events.id)
     ORDER BY events.id LIMIT 1`,
	];

	await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
	await seedPollQrCodes(env);
	await seedSpeakerPhotos(env, todayStart);
	console.log(`Demo poll data is ready for ${day} and ${tomorrow}.`);
} finally {
	await dispose();
}
