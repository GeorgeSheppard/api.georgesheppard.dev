CREATE TABLE IF NOT EXISTS "learner_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"topics" text NOT NULL,
	"avoid" text NOT NULL,
	"minutes_per_lesson" integer NOT NULL,
	"updated_utc" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lesson_delivery" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"user_id" text NOT NULL,
	"encrypted_send_to" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lesson_responses" (
	"lesson_id" uuid PRIMARY KEY NOT NULL,
	"answers" jsonb NOT NULL,
	"level" text,
	"next_request" text,
	"submitted_utc" timestamp with time zone DEFAULT now() NOT NULL,
	"feedback" jsonb
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"body" jsonb NOT NULL,
	"questions" jsonb NOT NULL,
	"decision" text NOT NULL,
	"created_utc" timestamp with time zone DEFAULT now() NOT NULL,
	"emailed_utc" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lesson_responses" ADD CONSTRAINT "lesson_responses_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lessons_user_id_created_utc_idx" ON "lessons" USING btree ("user_id","created_utc");