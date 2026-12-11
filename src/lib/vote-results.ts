import { env } from 'cloudflare:workers';
import { dayInZurich } from './zurich-day';

export interface TalkResult {
	id: string;
	title: string;
	speakerName: string;
	votes: number;
}

interface ResultRow {
	eventTitle: string;
	startsAt: number;
	votingOpen: number;
	id: string | null;
	title: string;
	speakerName: string;
	votes: number;
}

export async function loadVoteResults(db: D1Database, pollId: string) {
	const { results } = await db
		.prepare(
			`
		SELECT events.title AS eventTitle, events.starts_at AS startsAt, polls.voting_open AS votingOpen, talks.id,
			talks.title, speakers.name AS speakerName, COUNT(votes.talk_id) AS votes
		FROM polls
		JOIN events ON events.id = polls.event_id AND events.public = 1
		LEFT JOIN talks ON talks.event_id = events.id
		LEFT JOIN speakers ON speakers.id = talks.speaker_id
		LEFT JOIN votes ON votes.poll_id = polls.id AND votes.talk_id = talks.id
		WHERE polls.id = ?1
		GROUP BY talks.id
		ORDER BY votes DESC, talks.rowid
	`,
		)
		.bind(pollId)
		.all<ResultRow>();
	const poll = results[0];
	if (!poll) return null;

	const talks: TalkResult[] = results.flatMap(({ id, title, speakerName, votes }) =>
		id === null ? [] : [{ id, title, speakerName, votes }],
	);
	return {
		eventTitle: poll.eventTitle,
		day: dayInZurich.format(poll.startsAt * 1000),
		votingOpen: poll.votingOpen === 1,
		totalVotes: talks.reduce((total, talk) => total + talk.votes, 0),
		talks,
	};
}

export type VoteResultsSnapshot = NonNullable<Awaited<ReturnType<typeof loadVoteResults>>>;

export function refreshVoteResults(context: ExecutionContext, pollId: string | null | undefined) {
	if (!pollId) return;
	context.waitUntil(
		env.VOTE_RESULTS.getByName(pollId)
			.broadcast(pollId)
			.catch((error) => console.error('Could not broadcast vote results', error)),
	);
}
