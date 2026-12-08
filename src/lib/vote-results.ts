export interface TalkResult {
	id: string;
	title: string;
	speakerName: string;
	votes: number;
}

interface ResultRow {
	eventTitle: string;
	day: string;
	closesAt: number;
	id: string | null;
	title: string;
	speakerName: string;
	votes: number;
}

export async function loadVoteResults(db: D1Database, pollId: string) {
	const { results } = await db
		.prepare(
			`
		SELECT events.title AS eventTitle, polls.day, polls.closes_at AS closesAt, talks.id,
			talks.title, talks.speaker_name AS speakerName, COUNT(votes.talk_id) AS votes
		FROM vote_polls AS polls
		JOIN events ON events.id = polls.event_id AND events.published = 1
		LEFT JOIN talks ON talks.event_id = events.id
		LEFT JOIN talk_votes AS votes ON votes.poll_id = polls.id AND votes.talk_id = talks.id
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
		day: poll.day,
		closesAt: poll.closesAt,
		totalVotes: talks.reduce((total, talk) => total + talk.votes, 0),
		talks,
	};
}

export type VoteResultsSnapshot = NonNullable<Awaited<ReturnType<typeof loadVoteResults>>>;
