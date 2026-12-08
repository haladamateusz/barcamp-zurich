ALTER TABLE talks ADD COLUMN allow_talk_publication INTEGER NOT NULL DEFAULT 0
    CHECK (allow_talk_publication IN (0, 1));

ALTER TABLE talks ADD COLUMN allow_photo_publication INTEGER NOT NULL DEFAULT 0
    CHECK (allow_photo_publication IN (0, 1));
