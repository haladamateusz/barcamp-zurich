CREATE TABLE vote_polls_next (
    id TEXT NOT NULL PRIMARY KEY DEFAULT (
        lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
            substr(hex(randomblob(2)), 2) || '-' ||
            substr('89ab', (random() & 3) + 1, 1) ||
            substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
    ),
    day TEXT NOT NULL UNIQUE CHECK (day IS date(day, '+0 days')),
    event_id TEXT NOT NULL UNIQUE REFERENCES events(id),
    opens_at INTEGER NOT NULL,
    closes_at INTEGER NOT NULL CHECK (closes_at > opens_at)
);

INSERT INTO vote_polls_next (day, event_id, opens_at, closes_at)
SELECT day, event_id, opens_at, closes_at FROM vote_polls;

CREATE TABLE talk_votes_next (
    poll_id TEXT NOT NULL REFERENCES vote_polls_next(id),
    voter_hash TEXT NOT NULL CHECK (length(voter_hash) = 64),
    talk_id TEXT NOT NULL REFERENCES talks(id),
    choice_number INTEGER NOT NULL DEFAULT 1 CHECK (choice_number IN (1, 2, 3)),
    PRIMARY KEY (poll_id, voter_hash, choice_number),
    UNIQUE (poll_id, voter_hash, talk_id)
);

INSERT INTO talk_votes_next (poll_id, voter_hash, talk_id, choice_number)
SELECT polls.id, votes.voter_hash, votes.talk_id, votes.choice_number
FROM talk_votes AS votes JOIN vote_polls_next AS polls ON polls.day = votes.poll_day;

DROP TABLE talk_votes;
DROP TABLE vote_polls;
ALTER TABLE vote_polls_next RENAME TO vote_polls;
ALTER TABLE talk_votes_next RENAME TO talk_votes;

CREATE INDEX talk_votes_tally ON talk_votes(poll_id, talk_id);
