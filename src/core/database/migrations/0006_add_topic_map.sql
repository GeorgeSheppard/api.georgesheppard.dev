CREATE TABLE IF NOT EXISTS "topic_evidence" (
	"lesson_id" uuid NOT NULL,
	"question_id" text NOT NULL,
	"user_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"result" text NOT NULL,
	"confidence" integer NOT NULL,
	"note" text NOT NULL,
	CONSTRAINT "topic_evidence_lesson_id_question_id_topic_id_pk" PRIMARY KEY("lesson_id","question_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "topic_links" (
	"user_id" text NOT NULL,
	"from_topic_id" text NOT NULL,
	"to_topic_id" text NOT NULL,
	CONSTRAINT "topic_links_user_id_from_topic_id_to_topic_id_pk" PRIMARY KEY("user_id","from_topic_id","to_topic_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "topics" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"summary" text NOT NULL,
	"area" text NOT NULL,
	"lesson_requested" boolean DEFAULT false NOT NULL,
	"quiz_requested" boolean DEFAULT false NOT NULL,
	"created_utc" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topics_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "kind" text DEFAULT 'lesson' NOT NULL;--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "topic_id" text;--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "map_change" jsonb;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "topic_evidence" ADD CONSTRAINT "topic_evidence_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "topic_evidence" ADD CONSTRAINT "topic_evidence_topic_fk" FOREIGN KEY ("user_id","topic_id") REFERENCES "public"."topics"("user_id","id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "topic_links" ADD CONSTRAINT "topic_links_from_fk" FOREIGN KEY ("user_id","from_topic_id") REFERENCES "public"."topics"("user_id","id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "topic_links" ADD CONSTRAINT "topic_links_to_fk" FOREIGN KEY ("user_id","to_topic_id") REFERENCES "public"."topics"("user_id","id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lessons" ADD CONSTRAINT "lessons_topic_fk" FOREIGN KEY ("user_id","topic_id") REFERENCES "public"."topics"("user_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
