-- Features carried over from akmrouter as they were: support tickets, announcements, databases (Neon), buckets
-- (Lightsail), runners (EC2 and a GitHub App), email (SES) and recommendations. Raw: the tables keep their akm_
-- names until each feature gets its own crate. `core.akm_users` and `core.akm_wallets` are read-only views that
-- give the old code the columns it reads; credit itself moves only through tara_wallet.
CREATE VIEW core.akm_users AS
  SELECT a.id, u.email,
         CASE WHEN a.role = 'admin' OR EXISTS (SELECT 1 FROM core.staff s WHERE s.user_id = a.id AND s.active) THEN 'admin' ELSE a.role END AS role
  FROM core.account a JOIN public."user" u ON u.id = a.id;
CREATE VIEW core.akm_wallets AS
  SELECT account_id AS user_id, paid AS available, paid AS personal_available FROM core.wallet;

-- What an operation answered, so a repeated purchase answers the same.
CREATE TABLE core.akm_operation_result (
  operation_id uuid PRIMARY KEY REFERENCES core.operation(id),
  result jsonb NOT NULL
);
ALTER TABLE core.akm_operation_result ENABLE ROW LEVEL SECURITY;

-- from akmrouter 0013_support
CREATE TABLE core.akm_tickets (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id) ON DELETE CASCADE,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX akm_tickets_user_idx ON core.akm_tickets(user_id, updated_at DESC);
CREATE INDEX akm_tickets_status_idx ON core.akm_tickets(status, updated_at DESC);
CREATE TABLE core.akm_ticket_messages (
  id uuid PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES core.akm_tickets(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES core.account(id) ON DELETE CASCADE,
  staff boolean NOT NULL DEFAULT false,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX akm_ticket_messages_idx ON core.akm_ticket_messages(ticket_id, created_at);

-- from akmrouter 0016_announcements
CREATE TABLE core.akm_announcements (
  id uuid PRIMARY KEY,
  kind text NOT NULL DEFAULT 'news' CHECK (kind IN ('news','release','maintenance')),
  title text NOT NULL,
  body text NOT NULL,
  author_id uuid REFERENCES core.account(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);
CREATE INDEX akm_announcements_created_idx ON core.akm_announcements(created_at DESC);

-- from akmrouter 0020_databases
-- Databases: managed Postgres created on demand through a database provider (Neon first) and billed for
-- the compute hours and storage actually used, read from the provider every 15 minutes. Passwords are never
-- stored: the connection string is shown once at create and again only after a password reset.
CREATE TABLE core.akm_databases (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id),
  provider text NOT NULL,
  name text NOT NULL,
  size text NOT NULL,
  region text NOT NULL,
  pg_version integer NOT NULL,
  max_cu_milli integer NOT NULL CHECK (max_cu_milli > 0),
  storage_limit_gb integer NOT NULL CHECK (storage_limit_gb > 0),
  provider_project_id text UNIQUE,
  provider_branch_id text,
  provider_endpoint_id text,
  host text,
  pooler_host text,
  role_name text,
  database_name text,
  status text NOT NULL CHECK (status IN ('creating','active','suspended','deleted','failed')),
  source text NOT NULL,
  error text,
  -- Usage is billed up to here; the remainder below one millicredit carries over to the next window.
  billed_through timestamptz NOT NULL DEFAULT date_trunc('hour', now()),
  remainder_nanocredits bigint NOT NULL DEFAULT 0 CHECK (remainder_nanocredits >= 0),
  charged_millicredits bigint NOT NULL DEFAULT 0 CHECK (charged_millicredits >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  suspended_at timestamptz,
  deleted_at timestamptz
);
CREATE INDEX akm_databases_user_idx ON core.akm_databases(user_id, created_at DESC);
CREATE INDEX akm_databases_live_idx ON core.akm_databases(status)
  WHERE status IN ('creating','active','suspended');

-- from akmrouter 0021_buckets
-- Object storage: private Lightsail buckets (tara-customer-vps AWS account), sold as prepaid 30-day terms.
-- Access key secrets are never stored; only the id of the current key.
CREATE TABLE core.akm_buckets (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id),
  name text NOT NULL,
  plan text NOT NULL,
  bundle_id text NOT NULL,
  region text NOT NULL,
  bucket_name text NOT NULL UNIQUE,
  url text,
  access_key_id text,
  status text NOT NULL CHECK (status IN ('provisioning','active','suspended','deleting','deleted','failed')),
  price_millicredits bigint NOT NULL CHECK (price_millicredits > 0),
  auto_renew boolean NOT NULL DEFAULT true,
  terms_paid integer NOT NULL DEFAULT 1 CHECK (terms_paid >= 1),
  expires_at timestamptz NOT NULL,
  suspended_at timestamptz,
  deleted_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX akm_buckets_user_idx ON core.akm_buckets(user_id, created_at DESC);
CREATE INDEX akm_buckets_due_idx ON core.akm_buckets(status, expires_at)
  WHERE status IN ('provisioning','active','suspended','deleting');

-- from akmrouter 0022_runners
-- Runners: GitHub Actions jobs run on a fresh EC2 machine per job, billed per minute from credits.
-- A customer links a GitHub App installation to their Tara account; jobs labelled `tara-*` in that
-- installation's repositories start a machine. Metadata only: never store job logs, secrets or code.
CREATE TABLE core.akm_github_installations (
  installation_id bigint PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id),
  account_login text NOT NULL,
  account_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX akm_github_installations_user_idx ON core.akm_github_installations(user_id);

CREATE TABLE core.akm_runner_jobs (
  id uuid PRIMARY KEY,
  -- The queued job that made us start this runner. GitHub may hand the runner a different job with the same
  -- label; `assigned_job_id` is the one it actually ran (from the in_progress webhook).
  github_job_id bigint NOT NULL UNIQUE,
  assigned_job_id bigint,
  installation_id bigint NOT NULL,
  user_id uuid NOT NULL REFERENCES core.account(id),
  repo text NOT NULL,
  workflow text,
  job_name text,
  label text NOT NULL,
  instance_type text NOT NULL,
  rate_millicredits_per_hour bigint NOT NULL CHECK (rate_millicredits_per_hour > 0),
  max_minutes integer NOT NULL CHECK (max_minutes > 0),
  reserved_millicredits bigint NOT NULL DEFAULT 0,
  operation_id uuid,
  charged_millicredits bigint,
  runner_id bigint,
  instance_id text,
  job_done boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('queued','starting','running','finished','failed','refused')),
  conclusion text,
  error text,
  -- Launch attempts (AWS may have no capacity; the job then waits in the queue) and when the last began.
  attempts integer NOT NULL DEFAULT 0,
  launched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  assigned_at timestamptz,
  ended_at timestamptz
);
CREATE INDEX akm_runner_jobs_user_idx ON core.akm_runner_jobs(user_id, created_at DESC);
CREATE INDEX akm_runner_jobs_open_idx ON core.akm_runner_jobs(status)
  WHERE status IN ('queued','starting','running');

-- Product switches an admin can flip without a deploy.
CREATE TABLE core.akm_feature_flags (
  name text PRIMARY KEY,
  enabled boolean NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- from akmrouter 0023_emails
-- Email: customers send from their own domains through Amazon SES and receive mail sent to them.
-- Metadata only: never store message bodies or subjects. Suppressed addresses are stored as SHA-256 hashes.
CREATE TABLE core.akm_email_domains (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id),
  name text NOT NULL,
  -- The three Easy DKIM tokens SES returned; the CNAME records are derived from them.
  dkim_tokens text[] NOT NULL DEFAULT '{}',
  dkim_status text NOT NULL DEFAULT 'PENDING',
  mail_from_status text NOT NULL DEFAULT 'PENDING',
  status text NOT NULL CHECK (status IN ('pending','verified','failed','suspended','deleted')),
  suspended_reason text,
  checked_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
-- A domain belongs to one account at a time.
CREATE UNIQUE INDEX akm_email_domains_name_idx ON core.akm_email_domains(name) WHERE status <> 'deleted';
CREATE INDEX akm_email_domains_user_idx ON core.akm_email_domains(user_id);

CREATE TABLE core.akm_emails (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id),
  domain_id uuid NOT NULL REFERENCES core.akm_email_domains(id),
  from_address text NOT NULL,
  recipients integer NOT NULL CHECK (recipients > 0),
  size_bytes integer NOT NULL,
  -- Price in hundredths of a millicredit (SES costs fractions of a millicredit per message).
  cost_cmc bigint NOT NULL,
  idempotency_key text,
  message_id text,
  status text NOT NULL CHECK (status IN ('queued','sent','delivered','delivery_delayed','bounced','complained','failed')),
  delivered integer NOT NULL DEFAULT 0,
  bounced integer NOT NULL DEFAULT 0,
  complained integer NOT NULL DEFAULT 0,
  -- Set once when the price is paid back (SES refused or rejected the message), so it is paid back once.
  refunded boolean NOT NULL DEFAULT false,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_event_at timestamptz
);
CREATE INDEX akm_emails_user_idx ON core.akm_emails(user_id, created_at DESC);
CREATE INDEX akm_emails_domain_idx ON core.akm_emails(domain_id, created_at DESC);
CREATE UNIQUE INDEX akm_emails_message_idx ON core.akm_emails(message_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX akm_emails_idem_idx ON core.akm_emails(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Addresses that hard-bounced or complained, per account. Sending to them is refused.
CREATE TABLE core.akm_email_suppressions (
  user_id uuid NOT NULL REFERENCES core.account(id),
  address_hash text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('bounce','complaint')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, address_hash)
);

-- Per account: usage accumulator (hundredths of a millicredit used and millicredits already charged),
-- webhook and an admin override of the daily limit.
CREATE TABLE core.akm_email_accounts (
  user_id uuid PRIMARY KEY REFERENCES core.account(id),
  usage_cmc bigint NOT NULL DEFAULT 0 CHECK (usage_cmc >= 0),
  billed_millicredits bigint NOT NULL DEFAULT 0 CHECK (billed_millicredits >= 0),
  webhook_url text,
  webhook_secret text,
  daily_limit integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Received mail. The message itself stays in S3 for 7 days and is never copied here.
CREATE TABLE core.akm_inbound_emails (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id),
  domain_id uuid NOT NULL REFERENCES core.akm_email_domains(id),
  sns_message_id text NOT NULL,
  object_key text NOT NULL,
  from_address text NOT NULL,
  recipients text[] NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  spam text,
  virus text,
  cost_cmc bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sns_message_id, user_id)
);
CREATE INDEX akm_inbound_emails_user_idx ON core.akm_inbound_emails(user_id, created_at DESC);

-- from akmrouter 0025_recs
-- Recommendations: a customer's items (as vectors, never the text) and their end-users' events.
CREATE TABLE core.akm_recs_items (
  user_id uuid NOT NULL REFERENCES core.account(id),
  item_id text NOT NULL CHECK (char_length(item_id) BETWEEN 1 AND 128),
  -- 256 little-endian f32 values, unit length.
  vector bytea NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX akm_recs_items_meta_idx ON core.akm_recs_items USING gin (metadata);

CREATE TABLE core.akm_recs_events (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES core.account(id),
  end_user text NOT NULL CHECK (char_length(end_user) BETWEEN 1 AND 128),
  item_id text NOT NULL CHECK (char_length(item_id) BETWEEN 1 AND 128),
  kind text NOT NULL CHECK (kind IN ('view','click','like','purchase')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX akm_recs_events_user_idx ON core.akm_recs_events(user_id, end_user, created_at DESC);
CREATE INDEX akm_recs_events_item_idx ON core.akm_recs_events(user_id, item_id);

-- Usage in hundredths of a millicredit, and what has been charged so far (whole millicredits).
CREATE TABLE core.akm_recs_accounts (
  user_id uuid PRIMARY KEY REFERENCES core.account(id),
  usage_cmc bigint NOT NULL DEFAULT 0,
  billed_millicredits bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.akm_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_databases ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_github_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_runner_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_email_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_email_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_email_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_inbound_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_recs_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_recs_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.akm_recs_accounts ENABLE ROW LEVEL SECURITY;
-- On while v2 is being put together, so every screen can be tried.
INSERT INTO core.akm_feature_flags (name, enabled) VALUES ('runners', true), ('email', true), ('recs', true);
