-- CBE-RESOURCE M-Pesa Till STK Push (Daraja) D1 Schema

CREATE TABLE IF NOT EXISTS mpesa_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')) DEFAULT 'sandbox',
  business_short_code TEXT NOT NULL DEFAULT '',
  till_number TEXT NOT NULL DEFAULT '',
  consumer_key_enc TEXT NOT NULL DEFAULT '',
  consumer_secret_enc TEXT NOT NULL DEFAULT '',
  passkey_enc TEXT NOT NULL DEFAULT '',
  callback_token_enc TEXT NOT NULL DEFAULT '',
  callback_token_hash TEXT NOT NULL DEFAULT '',
  last_test_status TEXT NOT NULL DEFAULT 'untested',
  last_test_at TEXT,
  last_test_message TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stk_orders (
  id TEXT PRIMARY KEY,
  order_ref TEXT NOT NULL UNIQUE,
  status_token TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('resource', 'ai_access')),
  resource_id TEXT NOT NULL DEFAULT '',
  resource_title TEXT NOT NULL,
  expected_amount INTEGER NOT NULL CHECK (expected_amount >= 1),
  phone TEXT NOT NULL,
  merchant_request_id TEXT NOT NULL DEFAULT '',
  checkout_request_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK (
    status IN ('initiated', 'pending', 'paid', 'failed', 'cancelled', 'amount_mismatch')
  ) DEFAULT 'initiated',
  mpesa_receipt TEXT NOT NULL DEFAULT '',
  paid_amount INTEGER,
  result_code INTEGER,
  result_desc TEXT NOT NULL DEFAULT '',
  grant_id TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stk_orders_status ON stk_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stk_orders_phone_res ON stk_orders(phone, resource_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mpesa_callbacks (
  id TEXT PRIMARY KEY,
  checkout_request_id TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL UNIQUE,
  result_code INTEGER,
  mpesa_receipt TEXT NOT NULL DEFAULT '',
  amount INTEGER,
  verification_status TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS access_grants (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('resource', 'ai_access')),
  resource_id TEXT NOT NULL DEFAULT '',
  resource_title TEXT NOT NULL,
  mpesa_receipt TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  expires_at_ms INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
