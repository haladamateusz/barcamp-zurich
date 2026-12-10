CREATE TABLE speakers (
    id TEXT NOT NULL PRIMARY KEY DEFAULT (
        lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
            substr(hex(randomblob(2)), 2) || '-' ||
            substr('89ab', (random() & 3) + 1, 1) ||
            substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
    ),
    name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 120),
    company TEXT CHECK (company IS NULL OR length(trim(company)) BETWEEN 1 AND 120),
    social TEXT,
    photo_url TEXT
);

INSERT INTO speakers (name, company, social)
SELECT trim(speaker_name), company_name, social_url FROM talks WHERE true ORDER BY rowid
ON CONFLICT (name) DO NOTHING;

ALTER TABLE talks ADD COLUMN speaker_id TEXT REFERENCES speakers(id) DEFERRABLE INITIALLY DEFERRED;

UPDATE talks SET speaker_id = (SELECT id FROM speakers WHERE name = trim(talks.speaker_name));
ALTER TABLE talks DROP COLUMN speaker_name;
CREATE INDEX talks_speaker ON talks(speaker_id);

-- SQLite requires a nullable default when adding a foreign key to an existing table.
CREATE TRIGGER talks_speaker_required_on_insert
BEFORE INSERT ON talks WHEN NEW.speaker_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'A speaker is required');
END;

CREATE TRIGGER talks_speaker_required_on_update
BEFORE UPDATE OF speaker_id ON talks WHEN NEW.speaker_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'A speaker is required');
END;
