export * from "./auth-schema";
import { bigint, boolean, date, doublePrecision, index, integer, jsonb, primaryKey, serial, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { argus, user } from "./auth-schema";
import type { AppKindId } from "../lib/app-contract";
import type { AppRule } from "../lib/app-run";
import type { LaneAnalyzer, LaneInput, LaneTrack, VideoRead } from "../lib/lane-kinds";

export const examples = argus.table("examples", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const projects = argus.table("projects", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** One or two sentences on what the project watches and why. Shown on its slide in /projects. */
  description: text("description").default("").notNull(),
  kind: text("kind").notNull(),
  /** The data product this project was created for (src/lib/solutions.ts). Null on older projects. */
  product: text("product"),
  /** Cost vs accuracy preset for the agents, 0 (lean) to 4 (maximum). See src/lib/agent-levels.ts. */
  agentLevel: integer("agent_level").default(2).notNull(),
  monthlyPhotos: integer("monthly_photos").default(2000).notNull(),
  /** How often the agents look, in seconds between sampled frames (src/lib/tune.ts). */
  frequency: integer("frequency").default(10).notNull(),
  /** Per-agent settings (src/lib/agent-config.ts). Empty means every default. */
  agentConfig: jsonb("agent_config").$type<Record<string, unknown>>().default({}).notNull(),
  /** Set when the owner agrees to show the project on /explore; null means private. A new slug on every share. */
  shareSlug: text("share_slug").unique(),
  sharedAt: timestamp("shared_at"),
  /** The owner also agreed to show media on /explore: uploaded photos and videos, and screen frames kept from then on. */
  shareMedia: boolean("share_media").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("projects_user_idx").on(t.userId)]);

/** A named pipe of files (a study, a site, a campaign). Products and flows can read from one timeline. */
export const timelines = argus.table("timelines", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Held by the person: new work for this source waits until resumed. */
  paused: boolean("paused").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("timelines_project_idx").on(t.projectId)]);

/** A lane: one stream of input the person names ("Front photo", "Pier A sensor"). Every file and every live input goes through one. */
export const sourceLanes = argus.table("source_lanes", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  timelineId: uuid("timeline_id")
    .notNull()
    .references(() => timelines.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** What is in this lane, in the person's words. Handed to the agents as context. */
  note: text("note").default("").notNull(),
  /** What the AI reads out of each file in this folder, e.g. mood on a 1 to 10 scale. Null means it only looks for objects. */
  track: jsonb("track").$type<LaneTrack>(),
  /** Which step reads each file in this lane: find objects, a daily body check-in, or the persona panel. */
  analyzer: text("analyzer").$type<LaneAnalyzer>().default("objects").notNull(),
  /** What comes into the lane: files the person drops, or a live input (screen, weather, sensor, webhook). */
  input: text("input").$type<LaneInput>().default("files").notNull(),
  /** How SAM reads this lane's videos: a picture per frame, or the whole clip tracked. Chosen when the lane is made. */
  videoRead: text("video_read").$type<VideoRead>().default("frames").notNull(),
  /** The live source behind a lane that is not files. Removing the lane removes it. */
  sourceId: uuid("source_id").references(() => sources.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("source_lanes_project_idx").on(t.projectId)]);

/** Which data product a lane feeds. Proposed by the AI at setup, checked by code, kept so the engine and the person can see it. */
export const laneProducts = argus.table(
  "lane_products",
  {
    laneId: uuid("lane_id")
      .notNull()
      .references(() => sourceLanes.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    productId: text("product_id").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.laneId, t.productId] }), index("lane_products_project_idx").on(t.projectId)],
);

export const uploads = argus.table("uploads", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  key: text("key").notNull().unique(),
  filename: text("filename").notNull(),
  contentType: text("content_type").notNull(),
  size: bigint("size", { mode: "number" }).notNull(),
  status: text("status", { enum: ["pending", "ready"] }).default("pending").notNull(),
  timelineId: uuid("timeline_id").references(() => timelines.id, { onDelete: "set null" }),
  laneId: uuid("lane_id").references(() => sourceLanes.id, { onDelete: "set null" }),
  /** The day the file belongs to when the person said so (a daily check-in), not when it was uploaded. */
  takenOn: date("taken_on", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("uploads_project_idx").on(t.projectId, t.createdAt.desc())]);

/** A consumer app: reads some data products, applies a rule in plain code, and delivers alerts inside ARGUS. Its alerts are worked out from the data when shown, so none are stored. */
export const consumerApps = argus.table("consumer_apps", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind").$type<AppKindId>().default("watcher").notNull(),
  /** Ids of the data products it reads. */
  reads: jsonb("reads").$type<string[]>().default([]).notNull(),
  rule: jsonb("rule").$type<AppRule>().notNull(),
  on: boolean("on").default(true).notNull(),
  /** Whether it adds a lane to the timeline. */
  onTimeline: boolean("on_timeline").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("consumer_apps_project_idx").on(t.projectId)]);

export const projectProducts = argus.table(
  "project_products",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    productId: text("product_id").notNull(),
    enabledAt: timestamp("enabled_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.productId] })],
);

export const sources = argus.table("sources", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().default({}).notNull(),
  ingestKey: text("ingest_key").notNull(),
  lastSeenAt: timestamp("last_seen_at"),
  paused: boolean("paused").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("sources_project_idx").on(t.projectId)]);

export const assets = argus.table(
  "assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").default("asset").notNull(),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [unique().on(t.projectId, t.name)],
);

export const assetAliases = argus.table(
  "asset_aliases",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.alias] })],
);

export const observations = argus.table("observations", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  sourceId: uuid("source_id").references(() => sources.id, { onDelete: "set null" }),
  uploadId: uuid("upload_id").references(() => uploads.id, { onDelete: "set null" }),
  assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  eventTime: timestamp("event_time").notNull(),
  arrivalTime: timestamp("arrival_time").defaultNow().notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().default({}).notNull(),
  confidence: doublePrecision("confidence"),
  provenance: jsonb("provenance").$type<Record<string, unknown>>().default({}).notNull(),
}, (t) => [
  index("obs_project_time_idx").on(t.projectId, t.eventTime.desc()),
  index("obs_asset_time_idx").on(t.assetId, t.eventTime),
  index("obs_type_idx").on(t.projectId, t.type),
  index("obs_upload_idx").on(t.uploadId),
]);

export const alerts = argus.table("alerts", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  observationId: uuid("observation_id").references(() => observations.id, { onDelete: "set null" }),
  assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  severity: text("severity", { enum: ["low", "medium", "high"] }).notNull(),
  summary: text("summary").notNull(),
  status: text("status", { enum: ["pending", "approved", "dismissed"] }).default("pending").notNull(),
  report: jsonb("report").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  reviewedAt: timestamp("reviewed_at"),
}, (t) => [index("alerts_project_idx").on(t.projectId, t.createdAt.desc())]);

export const evidence = argus.table(
  "evidence",
  {
    alertId: uuid("alert_id")
      .notNull()
      .references(() => alerts.id, { onDelete: "cascade" }),
    observationId: uuid("observation_id")
      .notNull()
      .references(() => observations.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
  },
  (t) => [primaryKey({ columns: [t.alertId, t.observationId] })],
);

export const jobs = argus.table("jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().default({}).notNull(),
  status: text("status", { enum: ["queued", "running", "done", "failed", "paused"] }).default("queued").notNull(),
  /** Which source this work came from (src/lib/source-key.ts), so a source can be paused and its progress shown. */
  source: text("source"),
  attempts: integer("attempts").default(0).notNull(),
  error: text("error"),
  result: jsonb("result").$type<Record<string, unknown>>(),
  runAt: timestamp("run_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  finishedAt: timestamp("finished_at"),
}, (t) => [index("jobs_queue_idx").on(t.status, t.runAt), index("jobs_source_idx").on(t.projectId, t.source)]);

/**
 * The observatory: one row for every model call, code step and chat tool call ARGUS makes, with what it was
 * given, what it returned, how long it took and what it cost. Nothing the AI does is hidden from the owner.
 */
export const traces = argus.table("traces", {
  id: uuid("id").defaultRandom().primaryKey(),
  /** Null only for calls that span projects, such as Ask ARGUS over all of them. */
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
  userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
  uploadId: uuid("upload_id").references(() => uploads.id, { onDelete: "set null" }),
  /** model: a Meta model was called. code: deterministic code. tool: a tool the model chose to call. */
  kind: text("kind", { enum: ["model", "code", "tool"] }).notNull(),
  /** Dotted step name, e.g. perception.scene or video.extract_frames. */
  name: text("name").notNull(),
  model: text("model"),
  status: text("status", { enum: ["ok", "error"] }).notNull(),
  ms: integer("ms").notNull(),
  input: jsonb("input").$type<unknown>(),
  output: jsonb("output").$type<unknown>(),
  error: text("error"),
  tokensIn: integer("tokens_in"),
  tokensOut: integer("tokens_out"),
  /** Observations this step wrote, so a row in a data product can be traced back to the call that made it. */
  observationIds: jsonb("observation_ids").$type<string[]>().default([]).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("traces_project_time_idx").on(t.projectId, t.createdAt.desc()), index("traces_upload_idx").on(t.uploadId)]);

export const chats = argus.table(
  "chats",
  {
    id: uuid("id").primaryKey(),
    // The project the chat was opened from, if any. A chat can @-mention any of the user's projects.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    // Full UIMessage[] as streamed by the AI SDK, so a chat can be reopened exactly as it was.
    messages: jsonb("messages").$type<unknown[]>().default([]).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("chats_user_project_idx").on(t.userId, t.projectId, t.updatedAt.desc())],
);

/** A saved node graph (src/lib/flow). Humans and AI agents both edit the same JSON. */
export const flows = argus.table(
  "flows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    graph: jsonb("graph").$type<{ nodes: unknown[]; edges: unknown[] }>().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("flows_project_idx").on(t.projectId, t.updatedAt.desc())],
);

/** One execution of a flow: per-node trace plus the output the flow ended with. */
export const flowRuns = argus.table(
  "flow_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    flowId: uuid("flow_id")
      .notNull()
      .references(() => flows.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    trace: jsonb("trace").$type<unknown[]>().default([]).notNull(),
    output: jsonb("output").$type<Record<string, unknown>>().default({}).notNull(),
    error: text("error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("flow_runs_flow_idx").on(t.flowId, t.createdAt.desc())],
);

/** Personal keys for coding agents (Claude Code, Muse) and scripts. Only the SHA-256 hash is stored. */
export const apiKeys = argus.table("api_keys", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull().unique(),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("api_keys_user_idx").on(t.userId)]);

export { LANE_ANALYZERS, LANE_INPUTS, VIDEO_READS, type LaneAnalyzer, type LaneInput, type LaneTrack, type VideoRead } from "../lib/lane-kinds";
