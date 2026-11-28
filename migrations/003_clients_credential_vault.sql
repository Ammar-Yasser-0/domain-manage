CREATE TABLE IF NOT EXISTS clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  contact_person TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  notes TEXT NOT NULL DEFAULT '',
  private_notes_key_version SMALLINT,
  private_notes_nonce TEXT,
  private_notes_ciphertext TEXT,
  private_notes_tag TEXT,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT clients_private_notes_envelope CHECK (
    (private_notes_key_version IS NULL AND private_notes_nonce IS NULL
      AND private_notes_ciphertext IS NULL AND private_notes_tag IS NULL)
    OR
    (private_notes_key_version > 0
      AND private_notes_nonce IS NOT NULL
      AND private_notes_ciphertext IS NOT NULL
      AND private_notes_tag IS NOT NULL
      AND private_notes_nonce ~ '^[A-Za-z0-9_-]{16}$'
      AND private_notes_ciphertext ~ '^[A-Za-z0-9_-]+$'
      AND private_notes_tag ~ '^[A-Za-z0-9_-]{22}$')
  )
);

CREATE INDEX IF NOT EXISTS clients_name_lower_idx ON clients (lower(name));
CREATE INDEX IF NOT EXISTS clients_status_archived_idx ON clients (status, archived_at);

ALTER TABLE domains
  ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES clients(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS domains_client_id_idx ON domains (client_id);

CREATE TABLE IF NOT EXISTS credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  domain_id UUID REFERENCES domains(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  category TEXT NOT NULL CHECK (category IN (
    'website-cms', 'hosting', 'domain-registrar', 'dns-cloudflare',
    'api-access', 'database', 'email-smtp', 'vps-ssh', 'ftp-sftp',
    'cloud-services', 'payment-gateways', 'crm-third-party', 'custom'
  )),
  provider TEXT NOT NULL DEFAULT '',
  login_url TEXT NOT NULL DEFAULT '',
  expiration_date DATE,
  public_custom_fields JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(public_custom_fields) = 'array'),
  encryption_key_version SMALLINT NOT NULL CHECK (encryption_key_version > 0),
  encryption_nonce TEXT NOT NULL CHECK (encryption_nonce ~ '^[A-Za-z0-9_-]{16}$'),
  encrypted_payload TEXT NOT NULL CHECK (encrypted_payload ~ '^[A-Za-z0-9_-]+$'),
  encryption_tag TEXT NOT NULL CHECK (encryption_tag ~ '^[A-Za-z0-9_-]{22}$'),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS credentials_client_created_idx
  ON credentials (client_id, archived_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS credentials_domain_idx ON credentials (domain_id);
CREATE INDEX IF NOT EXISTS credentials_category_idx
  ON credentials (category, archived_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS credentials_name_lower_idx ON credentials (lower(name));

CREATE TABLE IF NOT EXISTS credential_activity_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credential_id UUID REFERENCES credentials(id) ON DELETE SET NULL,
  client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'vault.unlocked', 'vault.locked', 'credential.created', 'credential.updated',
    'credential.secret_accessed', 'credential.archived',
    'credential.restored', 'client.private_notes_accessed',
    'client.private_notes_updated'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS credential_activity_created_idx
  ON credential_activity_log (created_at DESC);
CREATE INDEX IF NOT EXISTS credential_activity_client_created_idx
  ON credential_activity_log (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS vault_sessions (
  session_key TEXT PRIMARY KEY CHECK (session_key ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS vault_sessions_expiry_idx ON vault_sessions (expires_at);
