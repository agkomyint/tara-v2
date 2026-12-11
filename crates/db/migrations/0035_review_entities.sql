-- Reviews V2 Phase 1: canonical entities. One entity per reviewed thing;
-- reviews point at it via entity_id. The old item slug keeps being written,
-- so old code and old pages keep working during blue-green.
CREATE TABLE core.entity (
    id uuid PRIMARY KEY,
    entity_type text NOT NULL CHECK (entity_type ~ '^[a-z0-9-]{1,30}$'),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    slug text NOT NULL UNIQUE CHECK (char_length(slug) BETWEEN 1 AND 150),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
    image_url text NOT NULL DEFAULT '' CHECK (char_length(image_url) <= 500),
    website text NOT NULL DEFAULT '' CHECK (char_length(website) <= 500),
    location text CHECK (char_length(location) BETWEEN 1 AND 120),
    parent_entity_id uuid REFERENCES core.entity(id),
    metadata jsonb NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'archived')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX entity_type_name_idx ON core.entity (entity_type, lower(name));
CREATE INDEX entity_parent_idx ON core.entity (parent_entity_id) WHERE parent_entity_id IS NOT NULL;
ALTER TABLE core.entity ENABLE ROW LEVEL SECURITY;

-- Alternative names that resolve to one entity (duplicate detection).
CREATE TABLE core.entity_alias (
    entity_id uuid NOT NULL REFERENCES core.entity(id),
    alias text NOT NULL CHECK (char_length(alias) BETWEEN 1 AND 120),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (entity_id, alias)
);
CREATE INDEX entity_alias_lookup_idx ON core.entity_alias (lower(alias));
ALTER TABLE core.entity_alias ENABLE ROW LEVEL SECURITY;

ALTER TABLE core.review ADD COLUMN entity_id uuid REFERENCES core.entity(id);
CREATE INDEX IF NOT EXISTS review_entity_idx ON core.review (entity_id) WHERE entity_id IS NOT NULL;

-- Backfill: one entity per distinct reviewed thing, then point reviews at it.
INSERT INTO core.entity (id, entity_type, name, slug, location)
SELECT DISTINCT ON (r.item) gen_random_uuid(), r.kind, r.item_name, r.item, r.place
FROM core.review r ORDER BY r.item, r.created_at;
UPDATE core.review r SET entity_id = e.id FROM core.entity e WHERE e.slug = r.item AND r.entity_id IS NULL;
INSERT INTO core.entity_alias (entity_id, alias)
SELECT id, lower(name) FROM core.entity ON CONFLICT DO NOTHING;
