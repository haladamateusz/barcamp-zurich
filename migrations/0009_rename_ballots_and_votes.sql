ALTER TABLE vote_polls RENAME TO ballots;
ALTER TABLE talk_votes RENAME TO votes;
ALTER TABLE votes RENAME COLUMN poll_id TO ballot_id;

DROP INDEX talk_votes_tally;
CREATE INDEX votes_tally ON votes(ballot_id, talk_id);
