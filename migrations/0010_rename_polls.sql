ALTER TABLE ballots RENAME TO polls;
ALTER TABLE votes RENAME COLUMN ballot_id TO poll_id;

DROP INDEX talks_ballot;
CREATE INDEX talks_poll ON talks(event_id, published);
