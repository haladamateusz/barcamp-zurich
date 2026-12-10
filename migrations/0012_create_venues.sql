CREATE TABLE venues (
    id TEXT NOT NULL PRIMARY KEY DEFAULT (
        lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
            substr(hex(randomblob(2)), 2) || '-' ||
            substr('89ab', (random() & 3) + 1, 1) ||
            substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
    ),
    title TEXT NOT NULL,
    street TEXT,
    city TEXT,
    zip TEXT,
    latitude REAL CHECK (latitude BETWEEN -90 AND 90),
    longitude REAL CHECK (longitude BETWEEN -180 AND 180),
    google_maps_url TEXT CHECK (google_maps_url LIKE 'https://%')
);

ALTER TABLE events ADD COLUMN venue_id TEXT REFERENCES venues(id);

INSERT INTO venues (title, street, city, google_maps_url)
VALUES ('LivingDocs', 'Tellstrasse 31', 'Zürich',
    'https://www.google.com/maps/search/?api=1&query=Tellstrasse%2031%2C%20Z%C3%BCrich');

UPDATE events SET venue_id = (SELECT id FROM venues)
WHERE trim(venue) = 'LivingDocs' COLLATE NOCASE AND trim(address) = 'Tellstrasse 31, Zürich';

-- Existing addresses are free text. Preserve them verbatim when their parts are unknown.
INSERT INTO venues (title, street)
SELECT DISTINCT venue, address FROM events WHERE venue_id IS NULL;

UPDATE events
SET venue_id = (
    SELECT id FROM venues WHERE title = events.venue AND street = events.address AND city IS NULL
)
WHERE venue_id IS NULL;

ALTER TABLE events DROP COLUMN venue;
ALTER TABLE events DROP COLUMN address;

CREATE INDEX events_venue ON events(venue_id);

-- SQLite requires a nullable default when adding a foreign key column to an existing table.
CREATE TRIGGER events_venue_required_on_insert
BEFORE INSERT ON events WHEN NEW.venue_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'A venue is required');
END;

CREATE TRIGGER events_venue_required_on_update
BEFORE UPDATE OF venue_id ON events WHEN NEW.venue_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'A venue is required');
END;
