export interface TalkResult {
	id: string;
	title: string;
	speakerName: string;
	votes: number;
}

export interface VoteResultsSnapshot {
	eventTitle: string;
	day: string;
	votingOpen: boolean;
	totalVotes: number;
	talks: TalkResult[];
}
