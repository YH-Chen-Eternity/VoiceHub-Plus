CREATE TABLE "SongTypeCache" (
	"musicPlatform" text NOT NULL,
	"musicId" text NOT NULL,
	"languages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"genres" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "SongTypeCache_musicPlatform_musicId_pk" PRIMARY KEY("musicPlatform","musicId")
);
--> statement-breakpoint
CREATE TABLE "YearReviewShare" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tokenHash" text NOT NULL,
	"scope" text NOT NULL,
	"userId" integer,
	"year" integer NOT NULL,
	"hideIdentity" boolean DEFAULT false NOT NULL,
	"payload" jsonb NOT NULL,
	"viewCount" integer DEFAULT 0 NOT NULL,
	"createdBy" integer NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"expiresAt" timestamp NOT NULL,
	"revokedAt" timestamp,
	CONSTRAINT "YearReviewShare_scope_check" CHECK ("YearReviewShare"."scope" IN ('USER', 'SYSTEM')),
	CONSTRAINT "YearReviewShare_scope_user_check" CHECK (("YearReviewShare"."scope" = 'SYSTEM') = ("YearReviewShare"."userId" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "SongTypeCache_updated_idx" ON "SongTypeCache" USING btree ("updatedAt");--> statement-breakpoint
CREATE UNIQUE INDEX "YearReviewShare_tokenHash_unique" ON "YearReviewShare" USING btree ("tokenHash");--> statement-breakpoint
CREATE INDEX "YearReviewShare_user_year_idx" ON "YearReviewShare" USING btree ("userId","year");--> statement-breakpoint
CREATE INDEX "YearReviewShare_expires_idx" ON "YearReviewShare" USING btree ("expiresAt");