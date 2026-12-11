-- Distributors resell credit. Their stock is bought at a discount, paid off-site and approved by staff, and kept
-- apart from their own balance: it only becomes credit when it reaches someone (a send, a voucher redeemed, or
-- moving it to their own balance). The code before this release never reads or writes any of it.
ALTER TABLE core.wallet ADD COLUMN stock bigint NOT NULL DEFAULT 0 CHECK (stock >= 0);
ALTER TABLE core.ledger DROP CONSTRAINT ledger_pool_check;
ALTER TABLE core.ledger ADD CONSTRAINT ledger_pool_check CHECK (pool IN ('free', 'paid', 'stock'));

CREATE TABLE core.distributor_application (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    contact text NOT NULL CHECK (char_length(contact) BETWEEN 1 AND 200),
    business text NOT NULL CHECK (char_length(business) BETWEEN 1 AND 1000),
    volume text NOT NULL DEFAULT '' CHECK (char_length(volume) <= 200),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
    -- What staff told the applicant.
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    reviewed_by uuid,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX distributor_application_pending ON core.distributor_application (account_id) WHERE status = 'pending';

CREATE TABLE core.distributor (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    -- Basis points off the price of stock. The cap is also in `tara_distributors::MAX_DISCOUNT_BPS`.
    discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 0 AND 800),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.stock_purchase (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.distributor(account_id),
    -- Stock asked for, and what they pay for it, both in units (1000 = $1).
    amount bigint NOT NULL CHECK (amount > 0),
    price bigint NOT NULL CHECK (price > 0),
    discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 0 AND 800),
    method text NOT NULL CHECK (char_length(method) BETWEEN 1 AND 50),
    reference text NOT NULL CHECK (char_length(reference) BETWEEN 1 AND 200),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    reviewed_by uuid,
    reviewed_at timestamptz,
    once text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
-- One payment pays for one purchase.
CREATE UNIQUE INDEX stock_purchase_paid_once ON core.stock_purchase (lower(method), lower(reference)) WHERE status = 'approved';
CREATE INDEX stock_purchase_pending ON core.stock_purchase (created_at) WHERE status = 'pending';

CREATE TABLE core.voucher (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.distributor(account_id),
    -- Only a hash of the code is kept; the code is shown once, when it is made.
    code_hash bytea NOT NULL UNIQUE,
    prefix text NOT NULL,
    amount bigint NOT NULL CHECK (amount > 0),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'redeemed', 'cancelled')),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 100),
    redeemed_by uuid REFERENCES core.account(id),
    redeemed_at timestamptz,
    cancelled_at timestamptz,
    once text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);

CREATE TABLE core.distributor_transfer (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.distributor(account_id),
    to_account uuid NOT NULL REFERENCES core.account(id),
    amount bigint NOT NULL CHECK (amount > 0),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 100),
    once text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
CREATE INDEX distributor_transfer_account ON core.distributor_transfer (account_id, created_at DESC);

ALTER TABLE core.distributor_application ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.distributor ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.stock_purchase ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.voucher ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.distributor_transfer ENABLE ROW LEVEL SECURITY;
