-- Reminders: the evening before, and two hours before. Each column holds the start the reminder was
-- sent for, so moving the event makes it due again without anything having to be reset.
-- published_at lets an event published too late for a reminder skip it: the publish push just said it.
ALTER TABLE "activities" ADD COLUMN "published_at" TIMESTAMP(3);
ALTER TABLE "activities" ADD COLUMN "tomorrow_reminder_for" TIMESTAMP(3);
ALTER TABLE "activities" ADD COLUMN "today_reminder_for" TIMESTAMP(3);
CREATE INDEX "activities_status_start_at_idx" ON "activities"("status", "start_at");
