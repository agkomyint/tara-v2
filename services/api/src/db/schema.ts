import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => at("created_at").defaultNow().notNull();
const updatedAt = () => at("updated_at").defaultNow().notNull();

// Better Auth's tables. Property names must match its field names.
export const user = pgTable("user", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

const owner = () => uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" });

export const session = pgTable("session", {
  id: uuid("id").primaryKey(),
  userId: owner(),
  token: text("token").notNull().unique(),
  expiresAt: at("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("session_user_idx").on(t.userId)]).enableRLS();

export const account = pgTable("account", {
  id: uuid("id").primaryKey(),
  userId: owner(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: at("access_token_expires_at"),
  refreshTokenExpiresAt: at("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("account_user_idx").on(t.userId)]).enableRLS();

export const verification = pgTable("verification", {
  id: uuid("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("verification_identifier_idx").on(t.identifier)]).enableRLS();

export const deviceCode = pgTable("device_code", {
  id: uuid("id").primaryKey(),
  deviceCode: text("device_code").notNull().unique(),
  userCode: text("user_code").notNull().unique(),
  userId: uuid("user_id"),
  expiresAt: at("expires_at").notNull(),
  status: text("status").notNull(),
  lastPolledAt: at("last_polled_at"),
  pollingInterval: integer("polling_interval"),
  clientId: text("client_id"),
  scope: text("scope"),
}).enableRLS();

// Booking
export const bookingPage = pgTable("booking_page", {
  userId: uuid("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  handle: text("handle").notNull().unique(),
  enabled: boolean("enabled").default(false).notNull(),
  title: text("title").notNull(),
  note: text("note").default("").notNull(),
  timezone: text("timezone").notNull(),
  hours: jsonb("hours").$type<{ day: number; start: string; end: string }[]>().notNull(),
  lengths: integer("lengths").array().default(sql`'{30}'`).notNull(),
  bufferMinutes: integer("buffer_minutes").default(0).notNull(),
  noticeHours: integer("notice_hours").default(4).notNull(),
  daysAhead: integer("days_ahead").default(30).notNull(),
  updatedAt: updatedAt(),
}).enableRLS();

export const booking = pgTable("booking", {
  id: uuid("id").primaryKey().defaultRandom(),
  hostId: uuid("host_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  guestId: uuid("guest_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  note: text("note").default("").notNull(),
  startsAt: at("starts_at").notNull(),
  endsAt: at("ends_at").notNull(),
  /** Cancelled bookings are kept, never deleted. */
  cancelledAt: at("cancelled_at"),
  cancelledBy: uuid("cancelled_by"),
  createdAt: createdAt(),
}, (t) => [index("booking_host_idx").on(t.hostId, t.startsAt), index("booking_guest_idx").on(t.guestId, t.startsAt)]).enableRLS();

/** Signing keys for the short tokens the core verifies (Better Auth's jwt plugin). */
export const jwks = pgTable("jwks", {
  id: uuid("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: createdAt(),
  expiresAt: at("expires_at"),
  alg: text("alg"),
  crv: text("crv"),
}).enableRLS();

/**
 * HQ's sessions are a table of their own. The main site's sign-in never reads it, so nothing there can list or
 * hand out an HQ token. The core accepts HQ requests from this table only.
 */
export const hqSession = pgTable("hq_session", {
  id: uuid("id").primaryKey(),
  userId: owner(),
  token: text("token").notNull().unique(),
  expiresAt: at("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("hq_session_user_idx").on(t.userId)]).enableRLS();

/** Passkey links already used, so each one works once. */
export const hqInviteUsed = pgTable("hq_invite_used", {
  tokenHash: text("token_hash").primaryKey(),
  usedAt: at("used_at").defaultNow().notNull(),
}).enableRLS();

/** Passkeys are registered only at HQ. */
export const passkey = pgTable("passkey", {
  id: uuid("id").primaryKey(),
  name: text("name"),
  publicKey: text("public_key").notNull(),
  userId: owner(),
  credentialID: text("credential_id").notNull().unique(),
  counter: integer("counter").notNull(),
  deviceType: text("device_type").notNull(),
  backedUp: boolean("backed_up").notNull(),
  transports: text("transports"),
  createdAt: at("created_at").defaultNow(),
  aaguid: text("aaguid"),
}, (t) => [index("passkey_user_idx").on(t.userId)]).enableRLS();

// OAuth for other agents (Better Auth's MCP plugin). Property names must match its field names.
const optionalUser = () => uuid("user_id").references(() => user.id, { onDelete: "cascade" });
const sessionRef = () => uuid("session_id").references(() => session.id, { onDelete: "set null" });

export const oauthClient = pgTable("oauth_client", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().unique(),
  clientSecret: text("client_secret"),
  clientDiscoveryId: text("client_discovery_id"),
  disabled: boolean("disabled"),
  skipConsent: boolean("skip_consent"),
  enableEndSession: boolean("enable_end_session"),
  subjectType: text("subject_type"),
  scopes: text("scopes").array(),
  clientCredentialsScopes: text("client_credentials_scopes").array(),
  userId: optionalUser(),
  createdAt: at("created_at"),
  updatedAt: at("updated_at"),
  name: text("name"),
  uri: text("uri"),
  icon: text("icon"),
  contacts: text("contacts").array(),
  tos: text("tos"),
  policy: text("policy"),
  softwareId: text("software_id"),
  softwareVersion: text("software_version"),
  softwareStatement: text("software_statement"),
  redirectUris: text("redirect_uris").array().notNull(),
  postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
  backchannelLogoutUri: text("backchannel_logout_uri"),
  backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
  applicationType: text("application_type"),
  jwks: text("jwks"),
  jwksUri: text("jwks_uri"),
  grantTypes: text("grant_types").array(),
  responseTypes: text("response_types").array(),
  requirePKCE: boolean("require_pkce"),
  dpopBoundAccessTokens: boolean("dpop_bound_access_tokens"),
  referenceId: text("reference_id"),
  metadata: jsonb("metadata"),
}, (t) => [index("oauth_client_user_idx").on(t.userId)]).enableRLS();

export const oauthResource = pgTable("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required"),
  disabled: boolean("disabled"),
  createdAt: at("created_at"),
  updatedAt: at("updated_at"),
  policyVersion: integer("policy_version"),
  metadata: jsonb("metadata"),
}).enableRLS();

export const oauthClientResource = pgTable("oauth_client_resource", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClient.clientId, { onDelete: "cascade" }),
  resourceId: text("resource_id").notNull().references(() => oauthResource.identifier, { onDelete: "cascade" }),
  metadata: jsonb("metadata"),
  createdAt: at("created_at"),
}, (t) => [index("oauth_client_resource_client_idx").on(t.clientId), index("oauth_client_resource_resource_idx").on(t.resourceId)]).enableRLS();

const grant = () => ({
  clientId: text("client_id").notNull().references(() => oauthClient.clientId, { onDelete: "cascade" }),
  sessionId: sessionRef(),
  referenceId: text("reference_id"),
  authorizationCodeId: text("authorization_code_id"),
  resources: text("resources").array(),
  requestedUserInfoClaims: text("requested_user_info_claims").array(),
  expiresAt: at("expires_at").notNull(),
  createdAt: at("created_at").notNull(),
  revoked: at("revoked"),
  confirmation: jsonb("confirmation"),
  scopes: text("scopes").array().notNull(),
});

export const oauthRefreshToken = pgTable("oauth_refresh_token", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  userId: owner(),
  rotatedAt: at("rotated_at"),
  rotationReplayResponse: text("rotation_replay_response"),
  rotationReplayExpiresAt: at("rotation_replay_expires_at"),
  authTime: at("auth_time"),
  ...grant(),
}, (t) => [index("oauth_refresh_token_client_idx").on(t.clientId), index("oauth_refresh_token_user_idx").on(t.userId), index("oauth_refresh_token_session_idx").on(t.sessionId), index("oauth_refresh_token_code_idx").on(t.authorizationCodeId)]).enableRLS();

export const oauthAccessToken = pgTable("oauth_access_token", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  userId: optionalUser(),
  refreshId: text("refresh_id").references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
  ...grant(),
}, (t) => [index("oauth_access_token_client_idx").on(t.clientId), index("oauth_access_token_user_idx").on(t.userId), index("oauth_access_token_session_idx").on(t.sessionId), index("oauth_access_token_refresh_idx").on(t.refreshId), index("oauth_access_token_code_idx").on(t.authorizationCodeId)]).enableRLS();

export const oauthConsent = pgTable("oauth_consent", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClient.clientId, { onDelete: "cascade" }),
  userId: optionalUser(),
  referenceId: text("reference_id"),
  resources: text("resources").array(),
  requestedUserInfoClaims: text("requested_user_info_claims").array(),
  scopes: text("scopes").array().notNull(),
  createdAt: at("created_at").notNull(),
  updatedAt: at("updated_at").notNull(),
}, (t) => [index("oauth_consent_client_idx").on(t.clientId), index("oauth_consent_user_idx").on(t.userId)]).enableRLS();

export const oauthClientAssertion = pgTable("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: at("expires_at").notNull(),
}).enableRLS();
