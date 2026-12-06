-- How hard the model should think, as the sender asked. Null leaves it to the model.
ALTER TABLE core.turn ADD COLUMN effort text CHECK (effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'));
