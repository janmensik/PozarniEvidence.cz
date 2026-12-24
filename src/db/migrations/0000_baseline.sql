-- Baseline. Statements skip what already exists, because databases set up with "drizzle-kit push"
-- before migrations were introduced already have this schema.
CREATE TABLE IF NOT EXISTS "equipment" (
	"id" text PRIMARY KEY NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"inventory_number" text,
	"serial_number" text,
	"category_id" text NOT NULL,
	"model_id" text NOT NULL,
	"last_check_date" timestamp,
	"next_check_date" timestamp,
	"maintenance_frequency" integer DEFAULT 30 NOT NULL,
	"location_id" text,
	"location" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'Good' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"custom_checks" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "equipment_categories" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"default_check_interval_days" integer DEFAULT 30 NOT NULL,
	"default_tasks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_maintenance_notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "global_models" (
	"id" text PRIMARY KEY NOT NULL,
	"category_id" text NOT NULL,
	"name" text NOT NULL,
	"manufacturer" text,
	"check_interval_days" integer DEFAULT 30 NOT NULL,
	"periodical_checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"maintenance_notes" text DEFAULT '' NOT NULL,
	"needs_admin_review" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "maintenance_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"station_id" text NOT NULL,
	"equipment_id" text NOT NULL,
	"performed_by_uid" text,
	"performed_by" text NOT NULL,
	"check_date" timestamp NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status_after" text NOT NULL,
	"completed_tasks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "station_invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"station_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"token" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"invited_by_uid" text,
	"invited_by_name" text DEFAULT '' NOT NULL,
	"expires_at" timestamp NOT NULL,
	"accepted_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "station_invitations_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "station_locations" (
	"id" text PRIMARY KEY NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"code_prefix" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stations" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"code" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"warning_days_before_due" integer DEFAULT 3 NOT NULL,
	"onboarding_completed" boolean DEFAULT true NOT NULL,
	"sheet_sync_config" jsonb,
	"locations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text,
	"auth_provider" text DEFAULT 'google' NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"station_id" text,
	"token_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "equipment" ADD CONSTRAINT "equipment_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "equipment" ADD CONSTRAINT "equipment_category_id_equipment_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."equipment_categories"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "equipment" ADD CONSTRAINT "equipment_model_id_global_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."global_models"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "equipment" ADD CONSTRAINT "equipment_location_id_station_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."station_locations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "global_models" ADD CONSTRAINT "global_models_category_id_equipment_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."equipment_categories"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "maintenance_logs" ADD CONSTRAINT "maintenance_logs_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "maintenance_logs" ADD CONSTRAINT "maintenance_logs_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE cascade ON UPDATE cascade;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "maintenance_logs" ADD CONSTRAINT "maintenance_logs_performed_by_uid_users_uid_fk" FOREIGN KEY ("performed_by_uid") REFERENCES "public"."users"("uid") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "station_invitations" ADD CONSTRAINT "station_invitations_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "station_invitations" ADD CONSTRAINT "station_invitations_invited_by_uid_users_uid_fk" FOREIGN KEY ("invited_by_uid") REFERENCES "public"."users"("uid") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "station_locations" ADD CONSTRAINT "station_locations_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "users" ADD CONSTRAINT "users_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "equipment_station_idx" ON "equipment" USING btree ("station_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "equipment_station_next_check_idx" ON "equipment" USING btree ("station_id","next_check_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_logs_station_date_idx" ON "maintenance_logs" USING btree ("station_id","check_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_logs_station_equipment_date_idx" ON "maintenance_logs" USING btree ("station_id","equipment_id","check_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_logs_equipment_idx" ON "maintenance_logs" USING btree ("equipment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "station_invitations_email_lower_idx" ON "station_invitations" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "station_invitations_station_idx" ON "station_invitations" USING btree ("station_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "station_locations_station_idx" ON "station_locations" USING btree ("station_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_lower_idx" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_station_idx" ON "users" USING btree ("station_id");