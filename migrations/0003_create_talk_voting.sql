CREATE INDEX talks_ballot ON talks(event_id, published, id);

CREATE TABLE vote_polls (
    day TEXT PRIMARY KEY NOT NULL CHECK (day IS date(day, '+0 days')),
    event_id INTEGER NOT NULL UNIQUE REFERENCES events(id),
    opens_at INTEGER NOT NULL,
    closes_at INTEGER NOT NULL CHECK (closes_at > opens_at)
);

CREATE TABLE talk_votes (
    poll_day TEXT NOT NULL REFERENCES vote_polls(day),
    voter_hash TEXT NOT NULL CHECK (length(voter_hash) = 64),
    talk_id INTEGER NOT NULL REFERENCES talks(id),
    PRIMARY KEY (poll_day, voter_hash)
);

CREATE INDEX talk_votes_tally ON talk_votes(poll_day, talk_id);
