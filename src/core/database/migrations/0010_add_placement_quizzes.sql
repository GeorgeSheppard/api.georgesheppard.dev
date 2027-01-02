CREATE TABLE IF NOT EXISTS "placement_requests" (
	"user_id" text NOT NULL,
	"subject" text NOT NULL,
	CONSTRAINT "placement_requests_user_id_subject_pk" PRIMARY KEY("user_id","subject")
);
--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "draft" jsonb;