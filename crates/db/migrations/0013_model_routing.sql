-- Model routing: which provider serves which model, and what it costs. config/routes.json only adds what is
-- missing; after that these rows are the truth, changed in HQ.
CREATE TABLE core.model_route (
    alias text NOT NULL CHECK (char_length(alias) BETWEEN 1 AND 200),
    provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 200),
    upstream_model text NOT NULL CHECK (char_length(upstream_model) BETWEEN 1 AND 200),
    kind text NOT NULL CHECK (kind IN ('chat', 'embedding', 'rerank', 'image', 'speech', 'search')),
    -- Lower is tried first.
    priority integer NOT NULL DEFAULT 0,
    enabled boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (alias, provider, upstream_model)
);

CREATE TABLE core.model_price (
    alias text PRIMARY KEY,
    -- Decimal strings, so no price passes through a float. Speech is priced per million characters.
    input_usd_per_million text,
    output_usd_per_million text,
    -- Wallet units (1000 = $1) for one image, one search, or one rerank of up to 100 documents.
    request_units bigint CHECK (request_units BETWEEN 1 AND 1000000),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((input_usd_per_million IS NULL) = (output_usd_per_million IS NULL))
);

ALTER TABLE core.model_route ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.model_price ENABLE ROW LEVEL SECURITY;
