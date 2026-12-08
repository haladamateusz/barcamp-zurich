import type { AstroCookies } from 'astro';
import { z } from 'astro/zod';
import { env } from 'cloudflare:workers';
import { readUrlEncodedForm } from './read-form';

export const maxTalkChoices = 3;

const dayInZurich = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'Europe/Zurich',
	dateStyle: 'short',
});
const talkTitleOrder = new Intl.Collator('en', { sensitivity: 'base' });
const tokenPattern = /^[0-9a-f]{32}$/;
const uuidSchema = z.uuidv4().toLowerCase();

export function readPollId(params: URLSearchParams) {
	if (params.has('day')) return undefined;
	const ids = params.getAll('poll');
	if (ids.length === 0) return null;
	if (ids.length !== 1) return undefined;
	const parsed = uuidSchema.safeParse(ids[0]);
	return parsed.success ? parsed.data : undefined;
}

interface Poll {
	id: string;
	day: string;
	event_id: string;
	title: string;
	opens_at: number;
	closes_at: number;
}

interface Talk {
	id: string;
	title: string;
	speaker_name: string;
}

export function loadPoll(pollId: string | null) {
	const lookup = pollId === null ? 'polls.day' : 'polls.id';
	return env.DB.prepare(
		`
		SELECT polls.id, polls.day, polls.event_id, events.title, polls.opens_at, polls.closes_at
		FROM vote_polls AS polls
		JOIN events ON events.id = polls.event_id
		WHERE ${lookup} = ?1 AND events.published = 1
	`,
	)
		.bind(pollId ?? dayInZurich.format(new Date()))
		.first<Poll>();
}

export async function loadTalks(eventId: string) {
	const { results } = await env.DB.prepare(
		`
		SELECT id, title, speaker_name
		FROM talks
		WHERE event_id = ?1
		ORDER BY rowid
	`,
	)
		.bind(eventId)
		.all<Talk>();
	return results.sort((a, b) => talkTitleOrder.compare(a.title, b.title));
}

function voterCookie(day: string) {
	return `__Host-barcamp-vote-${day}`;
}

export async function readVoter(cookies: AstroCookies, day: string) {
	const token = cookies.get(voterCookie(day))?.value;
	if (!token || !tokenPattern.test(token)) return null;
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}:${token}`));
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function issueVoter(cookies: AstroCookies, day: string, closesAt: number) {
	const token = crypto.randomUUID().replaceAll('-', '');
	cookies.set(voterCookie(day), token, {
		path: '/',
		httpOnly: true,
		secure: true,
		sameSite: 'lax',
		expires: new Date((closesAt + 86_400) * 1000),
	});
}

export async function hasVoted(pollId: string, voterHash: string) {
	const ballot = await env.DB.prepare(
		`
		SELECT 1 FROM talk_votes WHERE poll_id = ?1 AND voter_hash = ?2
	`,
	)
		.bind(pollId, voterHash)
		.first();
	return ballot !== null;
}

export async function recordVote(pollId: string, voterHash: string, talkIds: string[]) {
	// Record the whole ballot in one write, after verifying every choice is eligible.
	const { meta } = await env.DB.prepare(
		`
		WITH eligible_choices AS (
			SELECT talks.id, choices.key + 1 AS choice_number
			FROM vote_polls AS polls
			JOIN events ON events.id = polls.event_id
			JOIN talks ON talks.event_id = polls.event_id
			JOIN json_each(?3) AS choices ON talks.id = choices.value
			WHERE polls.id = ?1 AND events.published = 1
				AND unixepoch() >= polls.opens_at AND unixepoch() < polls.closes_at
		)
		INSERT INTO talk_votes (poll_id, voter_hash, talk_id, choice_number)
		SELECT ?1, ?2, id, choice_number FROM eligible_choices
		WHERE (SELECT COUNT(*) FROM eligible_choices) = json_array_length(?3)
			AND NOT EXISTS (SELECT 1 FROM talk_votes WHERE poll_id = ?1 AND voter_hash = ?2)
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
