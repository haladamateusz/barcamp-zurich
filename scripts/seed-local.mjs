import { faker } from '@faker-js/faker';
import { randomUUID } from 'node:crypto';
import { dayInZurich, parseZurichDateTime, zurichDayBounds } from '../src/lib/zurich-day.ts';
import { pollDurationSeconds, d1Local, day, sqlString } from './helpers/local-poll.mjs';

const [todayVenue, upcomingVenue, ...pastVenues] = faker.helpers
	.arrayElements(
		[
			'Atelier am Viadukt',
			'Glashaus Oerlikon',
			'Halle am Letten',
			'Limmat Studio',
			'Quartierraum Wiedikon',
			'Werkraum Altstetten',
			'Zollhaus Studio',
		],
		5,
	)
	.map(sqlString);

function replaceTestVenue(venue, demoEvent) {
	return `UPDATE events SET venue = ${venue} WHERE venue = 'Test venue' AND ${demoEvent}`;
}

function sampleTalks(demoPoll, voteCounts) {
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
	const rows = topics.slice(0, voteCounts.length).map((topic, index) => {
		const title = faker.helpers.arrayElement([
			`What I learned building ${topic}`,
			`A practical guide to ${topic}`,
			`Common mistakes with ${topic}`,
		]);
		const speaker = `${faker.person.firstName()} ${faker.person.lastName()}`;
		return `(${index + 1}, ${sqlString(title)}, ${sqlString(speaker)}, ${voteCounts[index]})`;
	});
	const fixtures = `demo_talks(position, title, speaker, votes) AS (VALUES ${rows.join(', ')})`;

	return [
		`WITH ${fixtures}, ${demoPoll}
     INSERT INTO talks (event_id, title, speaker_name)
     SELECT demo_poll.event_id, title, speaker FROM demo_talks CROSS JOIN demo_poll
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
     JOIN talks ON talks.event_id = demo_poll.event_id AND talks.title = demo.title AND talks.speaker_name = demo.speaker
     JOIN vote_numbers AS numbers ON numbers.number <= demo.votes
     ON CONFLICT (poll_id, voter_hash, choice_number) DO NOTHING`,
	];
}

function samplePoll(daySql) {
	const eventId = sqlString(randomUUID());
	const titleSql = sqlString('Local voting test');
	const todayDemo = `events.title = ${titleSql} AND events.address = 'Zürich'
    AND EXISTS (SELECT 1 FROM polls WHERE event_id = events.id AND day = ${daySql})`;
	const demoPoll = `demo_poll(id, event_id) AS (
    SELECT polls.id, events.id FROM polls JOIN events ON events.id = polls.event_id
    WHERE ${todayDemo}
  )`;

	return [
		replaceTestVenue(todayVenue, todayDemo),
		`INSERT INTO events (id, title, starts_at, venue, address, published)
     SELECT ${eventId}, ${titleSql}, unixepoch(), ${todayVenue}, 'Zürich', 1
     WHERE NOT EXISTS (SELECT 1 FROM polls WHERE day = ${daySql})`,
		`INSERT INTO polls (day, event_id, opens_at, closes_at)
     SELECT ${daySql}, id, unixepoch(), unixepoch() + ${pollDurationSeconds}
     FROM events WHERE id = ${eventId} AND title = ${titleSql}
     ON CONFLICT (day) DO NOTHING`,
		...sampleTalks(demoPoll, [12, 8, 5, 3, 0, 2, 7, 4, 0, 6, 2, 1, 0, 3, 0]),
	];
}

function pastPolls(todayStart) {
	const output = d1Local(
		[
			'execute',
			'DB',
			'--json',
			'--command',
			`SELECT starts_at, NULL AS day FROM events WHERE starts_at < ${todayStart}
       UNION ALL SELECT NULL, day FROM polls WHERE day < ${sqlString(day)}`,
		],
		['inherit', 'pipe', 'inherit'],
	);
	const [{ results }] = JSON.parse(output);
	const occupied = new Set(
		results.map((row) => row.day ?? dayInZurich.format(row.starts_at * 1000)),
	);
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
		const eventDaySql = sqlString(eventDay);
		const title = sqlString(`Local past event #${index + 1}`);
		const pastDemo = `starts_at < ${todayStart} AND title = ${title} AND address = 'Zürich'
      AND EXISTS (SELECT 1 FROM polls WHERE event_id = events.id)`;
		const demoPoll = `demo_poll(id, event_id) AS (
      SELECT id, event_id FROM polls WHERE event_id = ${eventId}
    )`;

		return [
			replaceTestVenue(pastVenues[index], pastDemo),
			`INSERT INTO events (id, title, starts_at, venue, address, published)
       SELECT ${eventId}, ${title}, ${eventStart}, ${pastVenues[index]}, 'Zürich', 1
       WHERE NOT EXISTS (SELECT 1 FROM events WHERE starts_at >= ${start} AND starts_at < ${end})
         AND NOT EXISTS (SELECT 1 FROM polls WHERE day = ${eventDaySql})
         AND NOT EXISTS (SELECT 1 FROM events WHERE ${pastDemo})`,
			`INSERT INTO polls (day, event_id, opens_at, closes_at)
       SELECT ${eventDaySql}, id, starts_at, starts_at + ${pollDurationSeconds}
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

const daySql = sqlString(day);
const upcomingTitle = 'Local upcoming event';
const numberedTitle = sqlString(`${upcomingTitle} #${faker.number.int({ min: 1, max: 999 })}`);
const upcomingDemo = `starts_at = ${upcomingStart} AND address = 'Zürich'`;
const numberedUpcomingDemo = `${upcomingDemo} AND title LIKE ${sqlString(`${upcomingTitle} #%`)}`;
const [todayStart] = zurichDayBounds(new Date(`${day}T00:00:00Z`));
d1Local(['migrations', 'apply', 'DB']);

const linkedPoll = 'SELECT 1 FROM polls JOIN events ON events.id = polls.event_id';
const needsCleanup = `NOT EXISTS (${linkedPoll} WHERE polls.day = ${daySql})`;
const statements = [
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
     AND NOT EXISTS (SELECT 1 FROM events WHERE id = talks.event_id AND starts_at < ${todayStart})
     AND NOT EXISTS (${linkedPoll} WHERE polls.event_id = talks.event_id)`,
	`DELETE FROM polls WHERE ${needsCleanup}
     AND NOT EXISTS (SELECT 1 FROM events WHERE events.id = polls.event_id)`,
	`DELETE FROM events WHERE ${needsCleanup} AND starts_at >= ${todayStart}
     AND NOT EXISTS (SELECT 1 FROM polls WHERE polls.event_id = events.id)`,
	...samplePoll(daySql),
	...pastPolls(todayStart),
	`UPDATE events SET title = ${numberedTitle}
     WHERE ${upcomingDemo} AND title = ${sqlString(upcomingTitle)}`,
	replaceTestVenue(upcomingVenue, numberedUpcomingDemo),
	`INSERT INTO events (title, starts_at, venue, address, published)
     SELECT ${numberedTitle}, ${upcomingStart}, ${upcomingVenue}, 'Zürich', 1
     WHERE NOT EXISTS (SELECT 1 FROM events WHERE ${numberedUpcomingDemo})`,
];

// Wrangler runs the local statements in a single D1 batch.
d1Local(['execute', 'DB', '--command', statements.join(';\n')]);
console.log(
	`Local poll data is ready for ${day}, with three past demo events. The next demo event is ${tomorrow} at 10:00 Zürich time.`,
);
