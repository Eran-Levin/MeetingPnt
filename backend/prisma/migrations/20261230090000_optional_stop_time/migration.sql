-- Only the first stop needs a time (it begins an all-day event and its reminders). A later stop may
-- have none, which used to be filled with the moment it was saved.
ALTER TABLE "meeting_points" ALTER COLUMN "time" DROP NOT NULL;
