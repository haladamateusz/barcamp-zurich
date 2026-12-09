import { pollDurationSeconds, d1Local, day, sqlString } from './helpers/local-poll.mjs';

const sql = `UPDATE polls
SET opens_at = unixepoch(), closes_at = unixepoch() + ${pollDurationSeconds}
WHERE day = ${sqlString(day)}
RETURNING day`;

const output = d1Local(
	['execute', 'DB', '--json', '--command', sql],
	['inherit', 'pipe', 'inherit'],
);
const [{ results }] = JSON.parse(output);

if (results.length === 0) {
	console.error(`No local poll found for ${day}.`);
	process.exitCode = 1;
} else {
	console.log(`Local poll for ${day} is open for one hour.`);
}
