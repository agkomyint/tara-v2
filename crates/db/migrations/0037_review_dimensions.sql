-- Reviews V2 Phase 3: structured experience. All additive; old rows read back
-- as empty context, no recommendation and no dimensions.
ALTER TABLE core.review ADD COLUMN context jsonb NOT NULL DEFAULT '{}';
ALTER TABLE core.review ADD COLUMN recommendation text CHECK (recommendation IN ('recommend', 'neutral', 'not_recommend'));
ALTER TABLE core.review ADD COLUMN dimensions jsonb NOT NULL DEFAULT '[]';
ALTER TABLE core.review ADD COLUMN experience_date date;
ALTER TABLE core.review_draft ADD COLUMN context jsonb NOT NULL DEFAULT '{}';
ALTER TABLE core.review_draft ADD COLUMN recommendation text CHECK (recommendation IN ('recommend', 'neutral', 'not_recommend'));
ALTER TABLE core.review_draft ADD COLUMN dimensions jsonb NOT NULL DEFAULT '[]';
ALTER TABLE core.review_draft ADD COLUMN experience_date date;
