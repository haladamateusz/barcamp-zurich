-- Existing voter cookies still use the value stored in legacy_voter_day.
DROP TRIGGER polls_legacy_voter_day_insert;
DROP TRIGGER polls_legacy_voter_day_update;
ALTER TABLE polls DROP COLUMN day;
