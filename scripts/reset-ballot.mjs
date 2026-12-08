import { ballotDurationSeconds, d1Local, day, sqlString } from './helpers/local-ballot.mjs';

const sql = `UPDATE vote_polls
SET opens_at = unixepoch(), closes_at = unixepoch() + ${ballotDurationSeconds}
WHERE day = ${sqlString(day)}
RETURNING day`;

const output = d1Local(
	['execute', 'DB', '--json', '--command', sql],
	['inherit', 'pipe', 'inherit'],
);
const [{ results }] = JSON.parse(output);

if (results.length === 0) {
	console.error(`No local ballot found for ${day}.`);
	process.exitCode = 1;
} else {
	console.log(`Local ballot for ${day} is open for one hour.`);
}
