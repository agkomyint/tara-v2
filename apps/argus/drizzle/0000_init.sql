CREATE SCHEMA IF NOT EXISTS "argus";
--> statement-breakpoint
CREATE TABLE "argus"."alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"observation_id" uuid,
	"asset_id" uuid,
	"title" text NOT NULL,
	"severity" text NOT NULL,
	"summary" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"reviewed_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "argus"."api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"last_used_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "argus"."asset_aliases" (
	"project_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"alias" text NOT NULL,
	CONSTRAINT "asset_aliases_project_id_alias_pk" PRIMARY KEY("project_id","alias")
);
--> statement-breakpoint
CREATE TABLE "argus"."assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'asset' NOT NULL,
	"lat" double precision,
	"lng" double precision,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "assets_project_id_name_unique" UNIQUE("project_id","name")
);
--> statement-breakpoint
CREATE TABLE "argus"."chats" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."consumer_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'watcher' NOT NULL,
	"reads" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rule" jsonb NOT NULL,
	"on" boolean DEFAULT true NOT NULL,
	"on_timeline" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."evidence" (
	"alert_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "evidence_alert_id_observation_id_pk" PRIMARY KEY("alert_id","observation_id")
);
--> statement-breakpoint
CREATE TABLE "argus"."examples" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."flow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flow_id" uuid NOT NULL,
	"status" text NOT NULL,
	"trace" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"output" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."flows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"graph" jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"source" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"result" jsonb,
	"run_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "argus"."lane_products" (
	"lane_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "lane_products_lane_id_product_id_pk" PRIMARY KEY("lane_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "argus"."observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"source_id" uuid,
	"upload_id" uuid,
	"asset_id" uuid,
	"type" text NOT NULL,
	"event_time" timestamp NOT NULL,
	"arrival_time" timestamp DEFAULT now() NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"confidence" double precision,
	"provenance" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."project_products" (
	"project_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"enabled_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_products_project_id_product_id_pk" PRIMARY KEY("project_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "argus"."projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"product" text,
	"agent_level" integer DEFAULT 2 NOT NULL,
	"monthly_photos" integer DEFAULT 2000 NOT NULL,
	"frequency" integer DEFAULT 10 NOT NULL,
	"agent_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"share_slug" text,
	"shared_at" timestamp,
	"share_media" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "projects_share_slug_unique" UNIQUE("share_slug")
);
--> statement-breakpoint
CREATE TABLE "argus"."source_lanes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"timeline_id" uuid NOT NULL,
	"name" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"track" jsonb,
	"analyzer" text DEFAULT 'objects' NOT NULL,
	"input" text DEFAULT 'files' NOT NULL,
	"video_read" text DEFAULT 'frames' NOT NULL,
	"source_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ingest_key" text NOT NULL,
	"last_seen_at" timestamp,
	"paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."timelines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."traces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"user_id" text,
	"job_id" uuid,
	"upload_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"model" text,
	"status" text NOT NULL,
	"ms" integer NOT NULL,
	"input" jsonb,
	"output" jsonb,
	"error" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"observation_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "argus"."uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"timeline_id" uuid,
	"lane_id" uuid,
	"taken_on" date,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "uploads_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "argus"."user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "argus"."alerts" ADD CONSTRAINT "alerts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."alerts" ADD CONSTRAINT "alerts_observation_id_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "argus"."observations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."alerts" ADD CONSTRAINT "alerts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "argus"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."api_keys" ADD CONSTRAINT "api_keys_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "argus"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."asset_aliases" ADD CONSTRAINT "asset_aliases_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."asset_aliases" ADD CONSTRAINT "asset_aliases_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "argus"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."assets" ADD CONSTRAINT "assets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."chats" ADD CONSTRAINT "chats_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."chats" ADD CONSTRAINT "chats_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "argus"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."consumer_apps" ADD CONSTRAINT "consumer_apps_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."evidence" ADD CONSTRAINT "evidence_alert_id_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "argus"."alerts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."evidence" ADD CONSTRAINT "evidence_observation_id_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "argus"."observations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."flow_runs" ADD CONSTRAINT "flow_runs_flow_id_flows_id_fk" FOREIGN KEY ("flow_id") REFERENCES "argus"."flows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."flows" ADD CONSTRAINT "flows_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."jobs" ADD CONSTRAINT "jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."lane_products" ADD CONSTRAINT "lane_products_lane_id_source_lanes_id_fk" FOREIGN KEY ("lane_id") REFERENCES "argus"."source_lanes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."lane_products" ADD CONSTRAINT "lane_products_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."observations" ADD CONSTRAINT "observations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."observations" ADD CONSTRAINT "observations_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "argus"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."observations" ADD CONSTRAINT "observations_upload_id_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "argus"."uploads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."observations" ADD CONSTRAINT "observations_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "argus"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."project_products" ADD CONSTRAINT "project_products_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."projects" ADD CONSTRAINT "projects_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "argus"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."source_lanes" ADD CONSTRAINT "source_lanes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."source_lanes" ADD CONSTRAINT "source_lanes_timeline_id_timelines_id_fk" FOREIGN KEY ("timeline_id") REFERENCES "argus"."timelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."source_lanes" ADD CONSTRAINT "source_lanes_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "argus"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."sources" ADD CONSTRAINT "sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."timelines" ADD CONSTRAINT "timelines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."traces" ADD CONSTRAINT "traces_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."traces" ADD CONSTRAINT "traces_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "argus"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."traces" ADD CONSTRAINT "traces_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "argus"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."traces" ADD CONSTRAINT "traces_upload_id_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "argus"."uploads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."uploads" ADD CONSTRAINT "uploads_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "argus"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."uploads" ADD CONSTRAINT "uploads_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "argus"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."uploads" ADD CONSTRAINT "uploads_timeline_id_timelines_id_fk" FOREIGN KEY ("timeline_id") REFERENCES "argus"."timelines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argus"."uploads" ADD CONSTRAINT "uploads_lane_id_source_lanes_id_fk" FOREIGN KEY ("lane_id") REFERENCES "argus"."source_lanes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alerts_project_idx" ON "argus"."alerts" USING btree ("project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "api_keys_user_idx" ON "argus"."api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "chats_user_project_idx" ON "argus"."chats" USING btree ("user_id","project_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "consumer_apps_project_idx" ON "argus"."consumer_apps" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "flow_runs_flow_idx" ON "argus"."flow_runs" USING btree ("flow_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "flows_project_idx" ON "argus"."flows" USING btree ("project_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "jobs_queue_idx" ON "argus"."jobs" USING btree ("status","run_at");--> statement-breakpoint
CREATE INDEX "jobs_source_idx" ON "argus"."jobs" USING btree ("project_id","source");--> statement-breakpoint
CREATE INDEX "lane_products_project_idx" ON "argus"."lane_products" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "obs_project_time_idx" ON "argus"."observations" USING btree ("project_id","event_time" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "obs_asset_time_idx" ON "argus"."observations" USING btree ("asset_id","event_time");--> statement-breakpoint
CREATE INDEX "obs_type_idx" ON "argus"."observations" USING btree ("project_id","type");--> statement-breakpoint
CREATE INDEX "obs_upload_idx" ON "argus"."observations" USING btree ("upload_id");--> statement-breakpoint
CREATE INDEX "projects_user_idx" ON "argus"."projects" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "source_lanes_project_idx" ON "argus"."source_lanes" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "sources_project_idx" ON "argus"."sources" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "timelines_project_idx" ON "argus"."timelines" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "traces_project_time_idx" ON "argus"."traces" USING btree ("project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "traces_upload_idx" ON "argus"."traces" USING btree ("upload_id");--> statement-breakpoint
CREATE INDEX "uploads_project_idx" ON "argus"."uploads" USING btree ("project_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
ALTER TABLE "argus"."alerts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."api_keys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."asset_aliases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."assets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."chats" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."consumer_apps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."evidence" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."examples" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."flow_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."flows" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."lane_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."observations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."project_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."projects" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."source_lanes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."sources" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."timelines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."traces" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."uploads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."user" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "argus"."__drizzle_migrations" ENABLE ROW LEVEL SECURITY;
