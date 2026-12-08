CREATE TABLE talk_votes_next (
    poll_day TEXT NOT NULL REFERENCES vote_polls(day),
    voter_hash TEXT NOT NULL CHECK (length(voter_hash) = 64),
    talk_id INTEGER NOT NULL REFERENCES talks(id),
    choice_number INTEGER NOT NULL DEFAULT 1 CHECK (choice_number IN (1, 2, 3)),
    PRIMARY KEY (poll_day, voter_hash, choice_number),
    UNIQUE (poll_day, voter_hash, talk_id)
);

INSERT INTO talk_votes_next (poll_day, voter_hash, talk_id)
SELECT poll_day, voter_hash, talk_id FROM talk_votes;

DROP TABLE talk_votes;
ALTER TABLE talk_votes_next RENAME TO talk_votes;

CREATE INDEX talk_votes_tally ON talk_votes(poll_day, talk_id);
