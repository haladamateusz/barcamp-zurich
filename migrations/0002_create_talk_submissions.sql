ALTER TABLE events ADD COLUMN talk_submissions_open INTEGER NOT NULL DEFAULT 0
    CHECK (talk_submissions_open IN (0, 1));

CREATE TABLE talks (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id),
    title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
    speaker_name TEXT NOT NULL CHECK (length(trim(speaker_name)) BETWEEN 1 AND 120),
    social_url TEXT,
    published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
    public_submission_key TEXT
        CHECK (public_submission_key IS NULL OR length(public_submission_key) = 36)
        CHECK (public_submission_key IS NULL OR social_url IS NULL OR (
            length(social_url) BETWEEN 9 AND 500 AND substr(social_url, 1, 8) = 'https://'
        ))
);

CREATE UNIQUE INDEX talks_public_submission_key ON talks(public_submission_key);
