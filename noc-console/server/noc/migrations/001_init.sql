-- NOC server, first schema. Plain SQL, applied once, in file-name order, by
-- server/noc/db/migrate.ts. Never edit a migration that has shipped: add the
-- next numbered file instead.
--
-- Ids that the console already uses as strings (types.ts: Site.id "vaughan",
-- Camera.id "07", Alert.id, Incident.id) stay text, so the API never has to
-- translate them. Times are timestamptz throughout.

/* ---------- People and places (loaded from the config file, server/noc/seed.ts) ---------- */

CREATE TABLE operators (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  -- Stored lower-case; sign-in looks it up the same way.
  email       text NOT NULL UNIQUE CHECK (email = lower(email)),
  -- Not in the config file any more: kept for history, can't sign in.
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE operator_desks (
  operator_id text NOT NULL REFERENCES operators (id) ON DELETE CASCADE,
  desk        smallint NOT NULL CHECK (desk BETWEEN 1 AND 4),
  PRIMARY KEY (operator_id, desk)
);

CREATE TABLE sites (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  locality      text NOT NULL,
  -- IANA zone (API-CONTRACT.md §9). Null: times show in the desk's zone.
  time_zone     text,
  -- LadderStageDef[]; null falls back to LADDER_STAGES.
  ladder_stages jsonb,
  -- sha256 (hex) of the site's A1000 API key. The key itself is never stored.
  api_key_hash  text,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cameras (
  site_id     text NOT NULL REFERENCES sites (id),
  id          text NOT NULL,
  name        text NOT NULL,
  -- go2rtc stream names: main and sub ("cam07", "cam07_sub").
  stream      text,
  sub_stream  text,
  masked      boolean NOT NULL DEFAULT false,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, id)
);

CREATE TABLE zones (
  site_id               text NOT NULL,
  camera_id             text NOT NULL,
  id                    text NOT NULL, -- "Z4", as the A1000 sends it
  name                  text NOT NULL,
  -- Input to derivePriority (Alert.insidePropertyLine).
  inside_property_line  boolean NOT NULL DEFAULT false,
  active                boolean NOT NULL DEFAULT true,
  PRIMARY KEY (site_id, camera_id, id),
  FOREIGN KEY (site_id, camera_id) REFERENCES cameras (site_id, id)
);

/* ---------- Sign-in (API-CONTRACT.md §2b, §2e) ---------- */

CREATE TABLE auth_codes (
  id          bigserial PRIMARY KEY,
  email       text NOT NULL,
  code_hash   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  attempts    smallint NOT NULL DEFAULT 0
);
CREATE INDEX auth_codes_email ON auth_codes (email, created_at DESC);

-- Resend spacing, the hourly limit and the lock, per email.
CREATE TABLE auth_throttle (
  email         text PRIMARY KEY,
  window_start  timestamptz NOT NULL,
  sends         smallint NOT NULL DEFAULT 0,
  last_sent_at  timestamptz,
  failures      smallint NOT NULL DEFAULT 0,
  locked_until  timestamptz
);

CREATE TABLE sessions (
  -- sha256 of the cookie value; the cookie itself is never stored.
  token_hash   text PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('pending', 'active')),
  operator_id  text NOT NULL REFERENCES operators (id),
  desk         smallint CHECK (desk BETWEEN 1 AND 4),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  revoked_at   timestamptz,
  CHECK (kind = 'pending' OR desk IS NOT NULL)
);
CREATE INDEX sessions_operator ON sessions (operator_id) WHERE revoked_at IS NULL;

/* ---------- Operations ---------- */

CREATE TABLE alerts (
  id                    text PRIMARY KEY,
  site_id               text NOT NULL,
  camera_id             text NOT NULL,
  severity              smallint NOT NULL CHECK (severity IN (1, 2, 3)),
  state                 text NOT NULL CHECK (state IN ('new', 'working', 'held', 'closed')),
  title                 text NOT NULL,
  -- receivedAt of the first event: alert timing never trusts the box clock.
  raised_at             timestamptz NOT NULL,
  confidence            real CHECK (confidence BETWEEN 0 AND 1),
  inside_property_line  boolean NOT NULL DEFAULT false,
  risk_factors          jsonb NOT NULL DEFAULT '[]',
  subject               jsonb,
  detections            jsonb,
  suppressed_reason     text,
  -- A1000 track the alert follows: later events of the same track update it.
  track_id              text,
  -- The first event's ts was more than 2 min behind its receivedAt.
  late                  boolean NOT NULL DEFAULT false,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (site_id, camera_id) REFERENCES cameras (site_id, id)
);
CREATE INDEX alerts_open ON alerts (raised_at) WHERE state IN ('new', 'working', 'held');
CREATE INDEX alerts_track ON alerts (site_id, camera_id, track_id, raised_at DESC) WHERE track_id IS NOT NULL;

-- Every A1000 event as received (POST /api/ingest/events). The primary key is
-- the box's own eventId, so a resend after a network drop changes nothing.
CREATE TABLE device_events (
  event_id       text PRIMARY KEY,
  site_id        text NOT NULL REFERENCES sites (id),
  camera_id      text NOT NULL,
  -- The box's clock: can be minutes off after a reboot.
  ts             timestamptz NOT NULL,
  -- Ours. Everything time-based uses this one.
  received_at    timestamptz NOT NULL DEFAULT now(),
  kind           text NOT NULL CHECK (kind IN ('person', 'vehicle', 'health')),
  code           text NOT NULL,
  zone           text,
  confidence     real CHECK (confidence BETWEEN 0 AND 1),
  box            jsonb,
  track_id       text,
  -- Path of the JPEG on the snapshots volume; the base64 isn't kept in the row.
  snapshot_path  text,
  alert_id       text REFERENCES alerts (id)
);
CREATE INDEX device_events_camera ON device_events (site_id, camera_id, received_at DESC);

CREATE TABLE camera_health (
  site_id     text NOT NULL,
  camera_id   text NOT NULL,
  status      text NOT NULL CHECK (status IN ('live', 'motion', 'fault', 'offline')),
  down_since  timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, camera_id),
  FOREIGN KEY (site_id, camera_id) REFERENCES cameras (site_id, id)
);

-- The lane. Ladder state stays one JSON value (types.ts LadderState): it's
-- always read and written whole, together with the row.
CREATE TABLE incidents (
  id                text PRIMARY KEY,
  alert_id          text NOT NULL UNIQUE REFERENCES alerts (id),
  site_id           text NOT NULL,
  camera_id         text NOT NULL,
  operator_id       text NOT NULL REFERENCES operators (id),
  desk              smallint NOT NULL CHECK (desk BETWEEN 1 AND 4),
  opened_at         timestamptz NOT NULL DEFAULT now(),
  closed_at         timestamptz,
  lane_index        smallint NOT NULL CHECK (lane_index BETWEEN 0 AND 2),
  ladder            jsonb NOT NULL,
  operator_owned    boolean NOT NULL DEFAULT false,
  attended_sec      integer NOT NULL DEFAULT 0,
  focused_since     timestamptz,
  unattended_since  timestamptz,
  escalation_acked  boolean NOT NULL DEFAULT false,
  visits            integer NOT NULL DEFAULT 0,
  note_count        integer NOT NULL DEFAULT 0,
  siren             boolean NOT NULL DEFAULT false,
  strobe            boolean NOT NULL DEFAULT false,
  memo              text,
  next_steps        text[] NOT NULL DEFAULT '{}',
  FOREIGN KEY (site_id, camera_id) REFERENCES cameras (site_id, id)
);
-- One open incident per lane per desk: the database enforces LANE_LIMIT too.
CREATE UNIQUE INDEX incidents_open_lane ON incidents (desk, lane_index) WHERE closed_at IS NULL;

-- Timeline, evidence stills and transcript lines (LedgerEvent,
-- EvidenceStill, TranscriptLine), in the order they happened.
CREATE TABLE incident_events (
  id           bigserial PRIMARY KEY,
  incident_id  text NOT NULL REFERENCES incidents (id),
  stream       text NOT NULL CHECK (stream IN ('ledger', 'evidence', 'transcript')),
  at           timestamptz NOT NULL DEFAULT now(),
  body         jsonb NOT NULL
);
CREATE INDEX incident_events_incident ON incident_events (incident_id, id);

CREATE TABLE desk_pages (
  id               bigserial PRIMARY KEY,
  desk             smallint NOT NULL CHECK (desk BETWEEN 1 AND 4),
  paged_at         timestamptz NOT NULL DEFAULT now(),
  reason           text NOT NULL,
  acknowledged_at  timestamptz
);

-- Take and close replays (API-CONTRACT.md §6). Rows older than 5 min are dead.
CREATE TABLE idempotency_keys (
  operator_id  text NOT NULL,
  key          text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  status       smallint NOT NULL,
  body         text NOT NULL,
  PRIMARY KEY (operator_id, key)
);

/* ---------- Permanent ---------- */

-- Sealed at close (IncidentReport), never changed afterwards.
CREATE TABLE records (
  incident_id  text PRIMARY KEY REFERENCES incidents (id),
  sealed_at    timestamptz NOT NULL DEFAULT now(),
  summary      jsonb NOT NULL,
  report       jsonb NOT NULL
);

-- Who did what, when: sign-ins, locks, takes, raises, ladder steps,
-- dispatches, closes, config loads. Append-only.
CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  actor_kind   text NOT NULL CHECK (actor_kind IN ('operator', 'device', 'system')),
  -- operator id, site id (device), or a system component name.
  actor_id     text,
  desk         smallint,
  action       text NOT NULL,
  target       text,
  detail       jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_at ON audit_log (at);

-- Append-only in the database itself, not only in the code: UPDATE, DELETE
-- and TRUNCATE on these tables fail, whoever runs them. Retention, once Ravi
-- sets it, will drop whole old partitions or run as a separate, audited
-- migration, never through these paths.
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER records_sealed BEFORE UPDATE OR DELETE ON records
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER records_no_truncate BEFORE TRUNCATE ON records
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

/* ---------- Settings ---------- */

CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Yassine, 10 Dec: nothing gets deleted automatically until Ravi decides.
-- The purge job (step 7) reads this and does nothing while it's off.
INSERT INTO settings (key, value) VALUES
  ('retention', '{"purge": false, "recordsDays": null, "auditDays": null, "deviceEventsDays": null}');
