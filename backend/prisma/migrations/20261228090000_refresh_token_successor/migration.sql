-- Which token took this one's place. A client that never received its new token (no signal, app closed)
-- can still use the old one until the new one is used.
ALTER TABLE "refresh_tokens" ADD COLUMN "replaced_by_id" TEXT;
