-- The coins a member follows in Markets. Only the CoinGecko id is kept: prices are read live, never stored.
CREATE TABLE core.market_watch (
    account_id uuid NOT NULL REFERENCES core.account(id),
    coin_id text NOT NULL CHECK (length(coin_id) BETWEEN 1 AND 100),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, coin_id)
);
ALTER TABLE core.market_watch ENABLE ROW LEVEL SECURITY;
