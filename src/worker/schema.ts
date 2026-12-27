/** One database per workspace, so no query needs a tenant filter that someone could forget. */
export const SCHEMA_VERSION = 5;

const FORMS = `
CREATE TABLE forms (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, verifier TEXT NOT NULL, consent_text TEXT NOT NULL, channels TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER, received INTEGER NOT NULL DEFAULT 0, last_at INTEGER
) WITHOUT ROWID;`;

/**
 * How an office's database reaches the next version, one step at a time, before anything else reads it.
 * Test workspaces are not worth moving over, so they end instead.
 */
const STEPS: Record<number, string> = { 4: FORMS, 5: 'ALTER TABLE staff ADD COLUMN asked TEXT' };

export function migrate(storage: DurableObjectStorage, steps = STEPS, target = SCHEMA_VERSION): void {
  storage.transactionSync(() => {
    const at = Number(storage.sql.exec<{ v: string }>(`SELECT v FROM meta WHERE k = 'schema'`).one().v);
    for (let version = at + 1; version <= target; version++) {
      const step = steps[version];
      // Better no answer than an answer from tables that are half old and half new.
      if (!step) throw new Error(`no step to schema ${version}`);
      storage.sql.exec(step);
      storage.sql.exec(`UPDATE meta SET v = ? WHERE k = 'schema'`, String(version));
    }
  });
}

/** Messages the server stopped. An index can only be used if the query repeats its condition word for word. */
export const STOPPED = `state IN ('blocked','unknown','failed')`;

// Rows written and rows read are what the plan charges for. So:
// - an index holds a changing state only where a list would otherwise walk through years of finished work;
// - most of those are partial: they hold only what is still open, and stay small for ever.
// tests/api/plans.ts fails if any query walks through a whole table that grows.
export const SCHEMA = `
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;

-- People and access ---------------------------------------------------------
CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, level TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE staff (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('counsellor','lead','manager','it')),
  team_id TEXT, languages TEXT NOT NULL DEFAULT '["en"]', capacity INTEGER NOT NULL DEFAULT 25,
  on_shift INTEGER NOT NULL DEFAULT 1, away_until INTEGER, last_assigned_at INTEGER NOT NULL DEFAULT 0,
  -- active, off, or waiting for a yes. The column asked holds the open question, see domain/people.ts.
  status TEXT NOT NULL DEFAULT 'active', password_hash TEXT, position INTEGER NOT NULL DEFAULT 0, asked TEXT
) WITHOUT ROWID;
CREATE TABLE offices (id TEXT PRIMARY KEY, name TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE networks (
  id TEXT PRIMARY KEY, office_id TEXT NOT NULL, cidr TEXT NOT NULL, label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'approved', approved_by TEXT, range_checked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE devices (
  id TEXT PRIMARY KEY, thumbprint TEXT NOT NULL UNIQUE, public_jwk TEXT NOT NULL, label TEXT NOT NULL, asset_tag TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','revoked')),
  office_id TEXT, confirm TEXT NOT NULL, network TEXT, approved_by TEXT, created_at INTEGER NOT NULL, approved_at INTEGER, revoked_at INTEGER, last_seen_at INTEGER
) WITHOUT ROWID;
CREATE TABLE device_people (device_id TEXT NOT NULL, staff_id TEXT NOT NULL, PRIMARY KEY (device_id, staff_id)) WITHOUT ROWID;
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, public_key TEXT NOT NULL, counter INTEGER NOT NULL,
  transports TEXT, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE signins (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, device_id TEXT NOT NULL, challenge TEXT, purpose TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE signin_codes (
  id TEXT PRIMARY KEY, verifier TEXT NOT NULL, staff_id TEXT NOT NULL, issued_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0, used_at INTEGER
) WITHOUT ROWID;
-- Lets a new person choose a password that nobody else knows. At most one per person.
CREATE TABLE start_codes (
  staff_id TEXT PRIMARY KEY, verifier TEXT NOT NULL, issued_by TEXT NOT NULL, expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE sessions (
  sid TEXT PRIMARY KEY, verifier TEXT NOT NULL, staff_id TEXT NOT NULL, device_id TEXT NOT NULL, method TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, ended_at INTEGER, end_reason TEXT
) WITHOUT ROWID;
CREATE INDEX sessions_open ON sessions (staff_id) WHERE ended_at IS NULL;
CREATE TABLE signin_failures (k TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;
-- One-use request ids. Two tables take turns, see access/proof.ts.
CREATE TABLE proofs_0 (jti TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE proofs_1 (jti TEXT PRIMARY KEY) WITHOUT ROWID;

-- Students ------------------------------------------------------------------
CREATE TABLE students (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, language TEXT NOT NULL, course TEXT NOT NULL, university_pref TEXT,
  led_by TEXT NOT NULL DEFAULT 'self', stage TEXT NOT NULL DEFAULT 'new', close_reason TEXT, closed_at INTEGER,
  owner_id TEXT, team_id TEXT NOT NULL, cover_id TEXT, cover_until INTEGER, accepted_at INTEGER, queue_reason TEXT,
  source TEXT NOT NULL, created_at INTEGER NOT NULL,
  last_in_at INTEGER, last_out_at INTEGER, waiting_since INTEGER, first_reply_at INTEGER, last_event_at INTEGER NOT NULL,
  merged_into TEXT, reached INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1
) WITHOUT ROWID;
CREATE INDEX students_owner ON students (owner_id, stage, name) WHERE merged_into IS NULL;
CREATE INDEX students_team ON students (team_id, stage, name) WHERE merged_into IS NULL;
CREATE INDEX students_cover ON students (cover_id) WHERE cover_id IS NOT NULL;
CREATE INDEX students_created ON students (created_at);
CREATE TABLE contacts (
  ref TEXT PRIMARY KEY, student_id TEXT NOT NULL, kind TEXT NOT NULL, sealed TEXT NOT NULL, masked TEXT NOT NULL,
  fingerprint TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX contacts_fingerprint ON contacts (fingerprint);
CREATE INDEX contacts_student ON contacts (student_id);
CREATE TABLE enquiries (
  id TEXT PRIMARY KEY, submission_id TEXT NOT NULL UNIQUE, student_id TEXT NOT NULL, course TEXT NOT NULL,
  university_pref TEXT, source TEXT NOT NULL, campaign TEXT, consent_version INTEGER NOT NULL, consent_text TEXT NOT NULL, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX enquiries_student ON enquiries (student_id);
CREATE INDEX enquiries_unasked ON enquiries (created_at) WHERE consent_version = 0;
${FORMS}
CREATE TABLE offers (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL, staff_id TEXT, state TEXT NOT NULL, summary TEXT NOT NULL,
  detail TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER, decided_at INTEGER
) WITHOUT ROWID;
CREATE INDEX offers_student ON offers (student_id, created_at);
CREATE TABLE reviews (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, student_id TEXT NOT NULL, other_student_id TEXT, team_id TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}', state TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, decided_by TEXT, decided_at INTEGER
) WITHOUT ROWID;
CREATE INDEX reviews_open ON reviews (student_id) WHERE state = 'open';
CREATE TABLE permissions (
  student_id TEXT NOT NULL, channel TEXT NOT NULL, state TEXT NOT NULL, version INTEGER NOT NULL, wording_version INTEGER NOT NULL,
  source TEXT NOT NULL, changed_at INTEGER NOT NULL, PRIMARY KEY (student_id, channel)
) WITHOUT ROWID;

-- The one timeline ----------------------------------------------------------
-- Entries are never deleted, so ids only grow. AUTOINCREMENT would cost a third write for each one.
CREATE TABLE events (
  id INTEGER PRIMARY KEY, student_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, channel TEXT,
  direction TEXT, actor_kind TEXT NOT NULL, actor_id TEXT, body TEXT, data TEXT NOT NULL DEFAULT '{}', action_id TEXT,
  for_student INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX events_student ON events (student_id, id);
CREATE TABLE next_steps (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL, owner_id TEXT, kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', due_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'open', missed INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER
) WITHOUT ROWID;
CREATE INDEX steps_student ON next_steps (student_id);
CREATE INDEX steps_open ON next_steps (student_id, due_at, missed) WHERE state = 'open';
CREATE TABLE outcomes (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL, staff_id TEXT NOT NULL, course TEXT NOT NULL, budget TEXT NOT NULL,
  session TEXT NOT NULL, summary TEXT NOT NULL, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX outcomes_student ON outcomes (student_id, created_at);
CREATE TABLE suggestions (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL, event_id INTEGER NOT NULL, data TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL, decided_by TEXT, decided_at INTEGER
) WITHOUT ROWID;
CREATE INDEX suggestions_student ON suggestions (student_id);

-- Universities and applications ---------------------------------------------
CREATE TABLE universities (id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE programmes (
  id TEXT PRIMARY KEY, university_id TEXT NOT NULL, course TEXT NOT NULL, title TEXT NOT NULL, mode TEXT NOT NULL, session TEXT NOT NULL,
  fee INTEGER NOT NULL, fee_basis TEXT NOT NULL, exam TEXT NOT NULL, recognition TEXT NOT NULL, source TEXT NOT NULL, checked_at INTEGER,
  checked_by TEXT, closed_at INTEGER, version INTEGER NOT NULL DEFAULT 1
) WITHOUT ROWID;
CREATE TABLE applications (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL, programme_id TEXT NOT NULL, session TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'shortlisted',
  evidence TEXT, drop_reason TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  share_state TEXT NOT NULL DEFAULT 'not_asked', share_fields TEXT NOT NULL DEFAULT '[]', share_version INTEGER NOT NULL DEFAULT 0,
  share_changed_at INTEGER, shared_at INTEGER,
  UNIQUE (student_id, programme_id, session)
) WITHOUT ROWID;

-- Outgoing work -------------------------------------------------------------
CREATE TABLE actions (
  id TEXT PRIMARY KEY, client_id TEXT UNIQUE, student_id TEXT NOT NULL, staff_id TEXT NOT NULL, channel TEXT NOT NULL, contact_ref TEXT,
  template TEXT, body TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, due_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  permission_version INTEGER, log_from INTEGER NOT NULL DEFAULT 0, transport TEXT, provider_ref TEXT, lookups INTEGER NOT NULL DEFAULT 0, provider_calls INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER, settled_at INTEGER, event_id INTEGER
) WITHOUT ROWID;
CREATE INDEX actions_student ON actions (student_id);
CREATE INDEX actions_provider ON actions (provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX actions_held ON actions (student_id) WHERE state = 'held';
CREATE INDEX actions_stopped ON actions (settled_at) WHERE ${STOPPED};
CREATE TABLE provider_events (id TEXT PRIMARY KEY, provider TEXT NOT NULL, received_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE jobs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, due_at INTEGER NOT NULL, real_time INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL DEFAULT '{}'
) WITHOUT ROWID;
CREATE TABLE calls (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL, staff_id TEXT NOT NULL, kind TEXT NOT NULL, transport TEXT NOT NULL, state TEXT NOT NULL,
  offer TEXT, answer TEXT, started_at INTEGER NOT NULL, staff_connected INTEGER NOT NULL DEFAULT 0, student_connected INTEGER NOT NULL DEFAULT 0,
  connected_at INTEGER, ended_at INTEGER, end_reason TEXT, event_id INTEGER, action_id TEXT, guest_id TEXT
) WITHOUT ROWID;
CREATE INDEX calls_student ON calls (student_id);
CREATE INDEX calls_live ON calls (staff_id) WHERE ended_at IS NULL;

-- Student side --------------------------------------------------------------
CREATE TABLE invitations (
  verifier TEXT PRIMARY KEY, student_id TEXT NOT NULL, purpose TEXT NOT NULL, issued_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL, used_at INTEGER
) WITHOUT ROWID;
CREATE INDEX invitations_student ON invitations (student_id);
CREATE TABLE guests (
  gid TEXT PRIMARY KEY, verifier TEXT NOT NULL, student_id TEXT NOT NULL, from_event INTEGER NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, ended_at INTEGER, end_reason TEXT
) WITHOUT ROWID;
CREATE INDEX guests_student ON guests (student_id);
CREATE TABLE sim_messages (
  id TEXT PRIMARY KEY, channel TEXT NOT NULL, fingerprint TEXT NOT NULL, direction TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL
) WITHOUT ROWID;

-- Accountability ------------------------------------------------------------
CREATE TABLE audit (
  seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor_kind TEXT NOT NULL, actor_id TEXT, sid TEXT, device_id TEXT, network TEXT,
  action TEXT NOT NULL, target TEXT, decision TEXT NOT NULL, reason TEXT, detail TEXT NOT NULL DEFAULT '{}', chain TEXT NOT NULL
);
CREATE TABLE alerts (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, staff_id TEXT, student_id TEXT, device_id TEXT, network TEXT, action_id TEXT, count INTEGER NOT NULL DEFAULT 1,
  first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open', resolved_by TEXT, resolution TEXT, resolved_at INTEGER
) WITHOUT ROWID;
`;
