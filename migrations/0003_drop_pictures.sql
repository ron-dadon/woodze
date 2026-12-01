-- Session 27: Woodze no longer keeps Google profile picture addresses
-- (privacy: the app shows an initial instead). Clear the ones stored before.
UPDATE users SET picture = NULL;
