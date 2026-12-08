-- D1 uses SQLite, so generate canonical UUID v4 values with SQLite functions.
CREATE TABLE events_next (
    id TEXT NOT NULL PRIMARY KEY DEFAULT (
        lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
            substr(hex(randomblob(2)), 2) || '-' ||
            substr('89ab', (random() & 3) + 1, 1) ||
            substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
    ),
    title TEXT NOT NULL,
    starts_at INTEGER NOT NULL,
    venue TEXT NOT NULL,
    address TEXT NOT NULL,
    published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
    talk_submissions_open INTEGER NOT NULL DEFAULT 0 CHECK (talk_submissions_open IN (0, 1)),
    legacy_id INTEGER
);

INSERT INTO events_next (title, starts_at, venue, address, published, talk_submissions_open, legacy_id)
SELECT title, starts_at, venue, address, published, talk_submissions_open, id
FROM events ORDER BY id;

CREATE TABLE talks_next (
    id TEXT NOT NULL PRIMARY KEY DEFAULT (
        lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
            substr(hex(randomblob(2)), 2) || '-' ||
            substr('89ab', (random() & 3) + 1, 1) ||
            substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
    ),
    event_id TEXT NOT NULL REFERENCES events_next(id),
    title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
    speaker_name TEXT NOT NULL CHECK (length(trim(speaker_name)) BETWEEN 1 AND 120),
    social_url TEXT,
    published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
    public_submission_key TEXT
        CHECK (public_submission_key IS NULL OR length(public_submission_key) = 36)
        CHECK (public_submission_key IS NULL OR social_url IS NULL OR (
            length(social_url) BETWEEN 9 AND 500 AND substr(social_url, 1, 8) = 'https://'
        )),
    legacy_id INTEGER
);

INSERT INTO talks_next (event_id, title, speaker_name, social_url, published, public_submission_key, legacy_id)
SELECT events_next.id, talks.title, talks.speaker_name, talks.social_url, talks.published, talks.public_submission_key, talks.id
FROM talks JOIN events_next ON events_next.legacy_id = talks.event_id
ORDER BY talks.id;

CREATE TABLE vote_polls_next (
    day TEXT PRIMARY KEY NOT NULL CHECK (day IS date(day, '+0 days')),
    event_id TEXT NOT NULL UNIQUE REFERENCES events_next(id),
    opens_at INTEGER NOT NULL,
    closes_at INTEGER NOT NULL CHECK (closes_at > opens_at)
);

INSERT INTO vote_polls_next (day, event_id, opens_at, closes_at)
SELECT vote_polls.day, events_next.id, vote_polls.opens_at, vote_polls.closes_at
FROM vote_polls JOIN events_next ON events_next.legacy_id = vote_polls.event_id;

CREATE TABLE talk_votes_next (
    poll_day TEXT NOT NULL REFERENCES vote_polls_next(day),
    voter_hash TEXT NOT NULL CHECK (length(voter_hash) = 64),
    talk_id TEXT NOT NULL REFERENCES talks_next(id),
    choice_number INTEGER NOT NULL DEFAULT 1 CHECK (choice_number IN (1, 2, 3)),
    PRIMARY KEY (poll_day, voter_hash, choice_number),
    UNIQUE (poll_day, voter_hash, talk_id)
);

INSERT INTO talk_votes_next (poll_day, voter_hash, talk_id, choice_number)
SELECT talk_votes.poll_day, talk_votes.voter_hash, talks_next.id, talk_votes.choice_number
FROM talk_votes JOIN talks_next ON talks_next.legacy_id = talk_votes.talk_id;

DROP TABLE talk_votes;
DROP TABLE vote_polls;
DROP TABLE talks;
DROP TABLE events;

ALTER TABLE events_next DROP COLUMN legacy_id;
ALTER TABLE talks_next DROP COLUMN legacy_id;
ALTER TABLE events_next RENAME TO events;
ALTER TABLE talks_next RENAME TO talks;
ALTER TABLE vote_polls_next RENAME TO vote_polls;
ALTER TABLE talk_votes_next RENAME TO talk_votes;

CREATE INDEX events_upcoming ON events(published, starts_at);
CREATE INDEX talks_ballot ON talks(event_id, published);
CREATE UNIQUE INDEX talks_public_submission_key ON talks(public_submission_key);
CREATE INDEX talk_votes_tally ON talk_votes(poll_day, talk_id);

-- Wrangler inserts the migration name and lets the other columns use their defaults.
CREATE TABLE d1_migrations_next (
    id TEXT NOT NULL PRIMARY KEY DEFAULT (
        lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
            substr(hex(randomblob(2)), 2) || '-' ||
            substr('89ab', (random() & 3) + 1, 1) ||
            substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
    ),
    name TEXT UNIQUE,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO d1_migrations_next (name, applied_at)
SELECT name, applied_at FROM d1_migrations;

DROP TABLE d1_migrations;
ALTER TABLE d1_migrations_next RENAME TO d1_migrations;
