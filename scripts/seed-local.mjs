import { faker } from '@faker-js/faker';
import { randomUUID } from 'node:crypto';
import { ballotDurationSeconds, d1Local, day, sqlString } from './helpers/local-ballot.mjs';

function sampleBallot(daySql) {
  const eventId = sqlString(randomUUID());
  const titleSql = sqlString('Local voting test');
  const venueSql = sqlString('Test venue');
  const addressSql = sqlString('Zürich');
  const topics = [
    ...faker.helpers.arrayElements([
      'accessible web forms', 'offline-first apps', 'browser rendering', 'event queues',
      'game development', 'design systems', 'database migrations', 'Web Components',
      'API testing', 'local-first collaboration',
    ], 5),
    'CSS container queries', 'distributed tracing', 'SQLite on the edge',
    'optimistic updates', 'incremental builds', 'command-line tools', 'browser storage',
    'feature flags', 'static site search', 'real-time dashboards',
  ];
  const voteCounts = [12, 8, 5, 3, 0, 2, 7, 4, 0, 6, 2, 1, 0, 3, 0];
  const rows = topics.map((topic, index) => {
    const title = faker.helpers.arrayElement([
      `What I learned building ${topic}`,
      `A practical guide to ${topic}`,
      `Common mistakes with ${topic}`,
    ]);
    const speaker = `${faker.person.firstName()} ${faker.person.lastName()}`;
    return `(${index + 1}, ${sqlString(title)}, ${sqlString(speaker)}, ${voteCounts[index]})`;
  });
  const fixtures = `demo_talks(position, title, speaker, votes) AS (VALUES ${rows.join(', ')})`;
  const demoPoll = `demo_poll(id, event_id) AS (
    SELECT polls.id, events.id FROM vote_polls AS polls JOIN events ON events.id = polls.event_id
    WHERE polls.day = ${daySql} AND events.title = ${titleSql}
      AND events.venue = ${venueSql} AND events.address = ${addressSql}
  )`;

  return [
    `INSERT INTO events (id, title, starts_at, venue, address, published)
     SELECT ${eventId}, ${titleSql}, unixepoch(), ${venueSql}, ${addressSql}, 1
     WHERE NOT EXISTS (SELECT 1 FROM vote_polls WHERE day = ${daySql})`,
    `INSERT INTO vote_polls (day, event_id, opens_at, closes_at)
     SELECT ${daySql}, id, unixepoch(), unixepoch() + ${ballotDurationSeconds}
     FROM events WHERE id = ${eventId} AND title = ${titleSql}
     ON CONFLICT (day) DO NOTHING`,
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
     INSERT INTO talk_votes (poll_id, voter_hash, talk_id)
     SELECT demo_poll.id, printf('%064x', demo.position * 100 + numbers.number), talks.id
     FROM demo_talks AS demo CROSS JOIN demo_poll
     JOIN talks ON talks.event_id = demo_poll.event_id AND talks.title = demo.title AND talks.speaker_name = demo.speaker
     JOIN vote_numbers AS numbers ON numbers.number <= demo.votes
     ON CONFLICT (poll_id, voter_hash, choice_number) DO NOTHING`,
  ];
}

const daySql = sqlString(day);
d1Local(['migrations', 'apply', 'DB']);

const statements = [
  `DELETE FROM talk_votes WHERE poll_id NOT IN (SELECT id FROM vote_polls WHERE day = ${daySql})`,
  `DELETE FROM talks WHERE NOT EXISTS (
     SELECT 1 FROM vote_polls WHERE day = ${daySql} AND event_id = talks.event_id
   )`,
  ...sampleBallot(daySql),
];

// Wrangler runs the local statements in a single D1 batch.
d1Local(['execute', 'DB', '--command', statements.join(';\n')]);
console.log(`Local ballot data is ready for ${day}.`);
