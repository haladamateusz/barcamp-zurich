ALTER TABLE events RENAME COLUMN published TO public;

ALTER TABLE polls ADD COLUMN voting_open INTEGER NOT NULL DEFAULT 0 CHECK (voting_open IN (0, 1));
UPDATE polls SET voting_open = 1 WHERE unixepoch() >= opens_at AND unixepoch() < closes_at;
ALTER TABLE polls DROP COLUMN closes_at;
ALTER TABLE polls DROP COLUMN opens_at;
