import type { AstroCookies } from 'astro';
import { z } from 'astro/zod';
import { env } from 'cloudflare:workers';
import { readUrlEncodedForm } from './read-form';

export const maxTalkChoices = 3;

const tokenPattern = /^[0-9a-f]{32}$/;
const uuidSchema = z.uuidv4().toLowerCase();

export function parsePollId(value: string) {
	const parsed = uuidSchema.safeParse(value);
	return parsed.success ? parsed.data : undefined;
}

export function readPollId(params: URLSearchParams) {
	if (params.has('day')) return undefined;
	const ids = params.getAll('poll');
	if (ids.length === 0) return null;
	if (ids.length !== 1) return undefined;
	return parsePollId(ids[0]);
}

interface Poll {
	id: string;
	legacy_voter_day: string | null;
	event_id: string;
	title: string;
	starts_at: number;
	voting_open: number;
	talk_submissions_open: number;
}

export function loadPoll(pollId: string) {
	return env.DB.prepare(
		`
		SELECT polls.id, polls.legacy_voter_day, polls.event_id, events.title, events.starts_at,
			polls.voting_open, events.talk_submissions_open
		FROM polls
		JOIN events ON events.id = polls.event_id
		WHERE polls.id = ?1 AND events.public = 1
	`,
	)
		.bind(pollId)
		.first<Poll>();
}

function voterCookie(voterScope: string) {
	return `__Host-barcamp-vote-${voterScope}`;
}

export async function readVoter(cookies: AstroCookies, voterScope: string) {
	const token = cookies.get(voterCookie(voterScope))?.value;
	if (!token || !tokenPattern.test(token)) return null;
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(`${voterScope}:${token}`),
	);
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function issueVoter(cookies: AstroCookies, voterScope: string) {
	const token = crypto.randomUUID().replaceAll('-', '');
	cookies.set(voterCookie(voterScope), token, {
		path: '/',
		httpOnly: true,
		secure: true,
		sameSite: 'lax',
		maxAge: 365 * 24 * 60 * 60,
	});
}

export async function hasVoted(pollId: string, voterHash: string) {
	const vote = await env.DB.prepare(
		`
		SELECT 1 FROM votes WHERE poll_id = ?1 AND voter_hash = ?2
	`,
	)
		.bind(pollId, voterHash)
		.first();
	return vote !== null;
}

export async function recordVote(pollId: string, voterHash: string, talkIds: string[]) {
	// Record every selected talk in one write after verifying that each choice is eligible.
	const { meta } = await env.DB.prepare(
		`
		WITH eligible_choices AS (
			SELECT talks.id, choices.key + 1 AS choice_number
			FROM polls
			JOIN events ON events.id = polls.event_id
			JOIN talks ON talks.event_id = polls.event_id
			JOIN json_each(?3) AS choices ON talks.id = choices.value
			WHERE polls.id = ?1 AND events.public = 1
				AND polls.voting_open = 1
		)
		INSERT INTO votes (poll_id, voter_hash, talk_id, choice_number)
		SELECT ?1, ?2, id, choice_number FROM eligible_choices
		WHERE (SELECT COUNT(*) FROM eligible_choices) = json_array_length(?3)
			AND NOT EXISTS (SELECT 1 FROM votes WHERE poll_id = ?1 AND voter_hash = ?2)
	`,
	)
		.bind(pollId, voterHash, JSON.stringify(talkIds))
		.run();
	return meta.changes > 0;
}

export async function readTalkIds(request: Request) {
	const fields = await readUrlEncodedForm(request, 256, 'talk');
	if (!fields) return null;
	const ids = fields.getAll('talk');
	if (!ids.length || ids.length > maxTalkChoices || ids.length !== fields.size) return null;
	const parsed = z.array(uuidSchema).safeParse(ids);
	if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return null;
	return parsed.data;
}
