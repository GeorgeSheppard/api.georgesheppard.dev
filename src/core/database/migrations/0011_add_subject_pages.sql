ALTER TABLE "lessons" ADD COLUMN "placement_round" integer;--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "extra" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "placement_requests" ADD COLUMN "round" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "units" ADD COLUMN "subject" text;--> statement-breakpoint
-- Each group on the map used to be a subject. A learner who named one thing to learn gets that as
-- the subject instead, with the groups inside it. Subjects they added themselves stay as they are.
UPDATE "topics" t SET "subject" = trim(p."topics")
FROM "learner_preferences" p
WHERE p."user_id" = t."user_id"
  AND length(trim(p."topics")) BETWEEN 1 AND 40
  AND trim(p."topics") !~ '[,.;:\n]'
  AND NOT EXISTS (SELECT 1 FROM "lessons" l WHERE l."user_id" = t."user_id" AND l."subject" = t."area")
  AND NOT EXISTS (SELECT 1 FROM "placement_requests" r WHERE r."user_id" = t."user_id" AND r."subject" = t."area");--> statement-breakpoint
UPDATE "lessons" SET "placement_round" = 2 WHERE "subject" IS NOT NULL;--> statement-breakpoint
UPDATE "learner_preferences" p SET "subjects" = coalesce((
  SELECT jsonb_agg(jsonb_build_object(
    'name', s->>'name',
    'lessonsPerWeek', CASE s->>'frequency' WHEN 'often' THEN 3 WHEN 'rarely' THEN 1 WHEN 'paused' THEN 0 ELSE 2 END
  ))
  FROM jsonb_array_elements(p."subjects") s
  WHERE NOT EXISTS (
    SELECT 1 FROM "topics" t
    WHERE t."user_id" = p."user_id" AND t."area" = s->>'name' AND t."subject" IS NOT NULL
  )
), '[]'::jsonb);--> statement-breakpoint
-- Lessons came daily, so they still do
UPDATE "learner_preferences" p
SET "subjects" = jsonb_build_array(jsonb_build_object('name', trim(p."topics"), 'lessonsPerWeek', 7)) || p."subjects",
  "topics" = ''
WHERE EXISTS (SELECT 1 FROM "topics" t WHERE t."user_id" = p."user_id" AND t."subject" = trim(p."topics"));--> statement-breakpoint
UPDATE "topics" SET "subject" = "area" WHERE "subject" IS NULL;--> statement-breakpoint
ALTER TABLE "topics" ALTER COLUMN "subject" SET NOT NULL;--> statement-breakpoint
UPDATE "units" u SET "subject" = coalesce(
  (SELECT t."subject" FROM "topics" t WHERE t."unit_id" = u."id" LIMIT 1),
  (SELECT t."subject" FROM "topics" t WHERE t."user_id" = u."user_id" AND t."area" = u."area" LIMIT 1),
  u."area", ''
);--> statement-breakpoint
ALTER TABLE "units" ALTER COLUMN "subject" SET NOT NULL;--> statement-breakpoint
UPDATE "lessons" l SET "subject" = t."subject"
FROM "topics" t
WHERE l."subject" IS NULL AND t."user_id" = l."user_id" AND t."id" = l."topic_id";--> statement-breakpoint
-- Lessons from before the map belong to the learner's subject when they have only one
UPDATE "lessons" l SET "subject" = one."subject"
FROM (
  SELECT "user_id", min("subject") AS "subject" FROM "topics"
  GROUP BY "user_id" HAVING count(DISTINCT "subject") = 1
) one
WHERE l."subject" IS NULL AND one."user_id" = l."user_id";
