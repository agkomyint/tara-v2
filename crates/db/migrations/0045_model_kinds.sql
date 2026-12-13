-- Meta's models bring two more kinds of work: finding things in a picture, and writing down a recording.
ALTER TABLE core.model_route DROP CONSTRAINT model_route_kind_check;
ALTER TABLE core.model_route ADD CONSTRAINT model_route_kind_check
    CHECK (kind IN ('chat', 'embedding', 'rerank', 'image', 'speech', 'search', 'segment', 'transcribe'));
