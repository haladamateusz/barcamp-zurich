CREATE TABLE polls_next (
    id TEXT NOT NULL PRIMARY KEY DEFAULT (
        lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
            substr(hex(randomblob(2)), 2) || '-' ||
            substr('89ab', (random() & 3) + 1, 1) ||
            substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
    ),
    event_id TEXT NOT NULL UNIQUE REFERENCES events(id),
    voting_open INTEGER NOT NULL DEFAULT 0 CHECK (voting_open IN (0, 1)),
    legacy_voter_day TEXT,
    -- Retained during rollout because the currently deployed Worker still reads it.
    day TEXT CHECK (day IS date(day, '+0 days'))
);

INSERT INTO polls_next (id, event_id, voting_open, legacy_voter_day, day)
SELECT id, event_id, voting_open, day, day FROM polls;

CREATE TABLE votes_next (
    poll_id TEXT NOT NULL REFERENCES polls_next(id),
    voter_hash TEXT NOT NULL CHECK (length(voter_hash) = 64),
    talk_id TEXT NOT NULL REFERENCES talks(id),
    choice_number INTEGER NOT NULL DEFAULT 1 CHECK (choice_number IN (1, 2, 3)),
    PRIMARY KEY (poll_id, voter_hash, choice_number),
    UNIQUE (poll_id, voter_hash, talk_id)
);

INSERT INTO votes_next (poll_id, voter_hash, talk_id, choice_number)
SELECT poll_id, voter_hash, talk_id, choice_number FROM votes;

DROP TABLE votes;
DROP TABLE polls;
ALTER TABLE polls_next RENAME TO polls;
ALTER TABLE votes_next RENAME TO votes;
CREATE INDEX votes_tally ON votes(poll_id, talk_id);

-- Record writes from the previous Worker while it is still serving the old routes.
CREATE TRIGGER polls_legacy_voter_day_insert AFTER INSERT ON polls
WHEN NEW.day IS NOT NULL
BEGIN
    UPDATE polls SET legacy_voter_day = NEW.day WHERE id = NEW.id;
END;

CREATE TRIGGER polls_legacy_voter_day_update AFTER UPDATE OF day ON polls
WHEN NEW.day IS NOT NULL
BEGIN
    UPDATE polls SET legacy_voter_day = NEW.day WHERE id = NEW.id;
END;
