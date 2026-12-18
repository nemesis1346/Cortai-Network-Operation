/**
 * Kysely's view of the tables in migrations/*.sql. Written by hand, next to
 * the SQL: when a migration changes a table, change its interface here.
 * Tables the server doesn't query yet get theirs with the step that uses them.
 */
import type { ColumnType, Generated, Insertable, Selectable } from 'kysely'
import type {
  ClosedIncidentSummary,
  Detection,
  EvidenceStill,
  IncidentReport,
  LadderState,
  LedgerEvent,
  NextStepId,
  RiskFactorData,
  SubjectDescription,
  TranscriptLine,
} from '../../../src/api/types.ts'

/** Read as Date, written as Date or ISO string; the database fills it in when left out. */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>
/** jsonb: pg parses it on read; written as a JSON string. */
type Json<T> = ColumnType<T, string, string>
/** jsonb with a column default. */
type JsonWithDefault<T> = ColumnType<T, string | undefined, string>

export interface OperatorsTable {
  id: string
  name: string
  email: string
  active: Generated<boolean>
  created_at: Timestamp
  updated_at: Timestamp
}

export interface OperatorDesksTable {
  operator_id: string
  desk: number
}

export interface SitesTable {
  id: string
  name: string
  locality: string
  time_zone: string | null
  ladder_stages: Json<unknown[] | null> | null
  api_key_hash: string | null
  active: Generated<boolean>
  created_at: Timestamp
  updated_at: Timestamp
}

export interface CamerasTable {
  site_id: string
  id: string
  name: string
  stream: string | null
  sub_stream: string | null
  masked: Generated<boolean>
  active: Generated<boolean>
  created_at: Timestamp
  updated_at: Timestamp
}

export interface ZonesTable {
  site_id: string
  camera_id: string
  id: string
  name: string
  inside_property_line: Generated<boolean>
  active: Generated<boolean>
}

export interface AuthCodesTable {
  id: Generated<string>
  email: string
  /** scrypt, salted (auth/codes.ts). */
  code_hash: string
  created_at: Timestamp
  expires_at: ColumnType<Date, Date, Date>
  used_at: ColumnType<Date | null, Date | undefined, Date>
  // `attempts` is unused: wrong codes count per email (auth_throttle.failures).
}

export interface AuthThrottleTable {
  email: string
  /** Required by the table, otherwise unused, like `sends` and `last_sent_at`:
   * §2b's limit is a rolling hour, counted from auth_codes. */
  window_start: ColumnType<Date, Date, never>
  failures: Generated<number>
  locked_until: ColumnType<Date | null, Date | null | undefined, Date | null>
}

export interface SessionsTable {
  token_hash: string
  kind: 'pending' | 'active'
  operator_id: string
  desk: number | null
  created_at: Timestamp
  expires_at: Date | null
  revoked_at: Date | null
}

export interface CameraHealthTable {
  site_id: string
  camera_id: string
  status: 'live' | 'motion' | 'fault' | 'offline'
  down_since: Date | null
  updated_at: Timestamp
}

export interface AlertsTable {
  id: string
  site_id: string
  camera_id: string
  severity: 1 | 2 | 3
  state: 'new' | 'working' | 'held' | 'closed'
  title: string
  raised_at: Timestamp
  confidence: number | null
  inside_property_line: Generated<boolean>
  risk_factors: JsonWithDefault<RiskFactorData[]>
  subject: Json<SubjectDescription> | null
  detections: Json<Detection[]> | null
  suppressed_reason: string | null
  track_id: string | null
  late: Generated<boolean>
  updated_at: Timestamp
}

export interface IncidentsTable {
  id: string
  alert_id: string
  site_id: string
  camera_id: string
  operator_id: string
  desk: number
  opened_at: Timestamp
  closed_at: Date | null
  lane_index: 0 | 1 | 2
  ladder: Json<LadderState>
  operator_owned: Generated<boolean>
  attended_sec: Generated<number>
  focused_since: Date | null
  unattended_since: Date | null
  escalation_acked: Generated<boolean>
  visits: Generated<number>
  note_count: Generated<number>
  siren: Generated<boolean>
  strobe: Generated<boolean>
  memo: string | null
  next_steps: ColumnType<NextStepId[], NextStepId[] | undefined, NextStepId[]>
}

/** `body` is the whole LedgerEvent, EvidenceStill or TranscriptLine, as the
 * console receives it: the snapshot sends it back unchanged. */
export interface IncidentEventsTable {
  id: Generated<string>
  incident_id: string
  stream: 'ledger' | 'evidence' | 'transcript'
  at: Timestamp
  body: Json<LedgerEvent | EvidenceStill | TranscriptLine>
}

export interface DeskPagesTable {
  id: Generated<string>
  desk: number
  paged_at: Timestamp
  reason: string
  acknowledged_at: Date | null
}

/** Sealed at close: `summary` is the ClosedIncidentSummary, `report` the IncidentReport. */
export interface RecordsTable {
  incident_id: string
  sealed_at: Timestamp
  summary: Json<ClosedIncidentSummary>
  report: Json<IncidentReport>
}

export interface AuditLogTable {
  id: Generated<string> // bigserial: pg returns int8 as string
  at: Timestamp
  actor_kind: 'operator' | 'device' | 'system'
  actor_id: string | null
  desk: number | null
  action: string
  target: string | null
  detail: JsonWithDefault<Record<string, unknown>>
}

export interface SettingsTable {
  key: string
  value: Json<unknown>
  updated_at: Timestamp
}

export interface Database {
  operators: OperatorsTable
  operator_desks: OperatorDesksTable
  sites: SitesTable
  cameras: CamerasTable
  zones: ZonesTable
  auth_codes: AuthCodesTable
  auth_throttle: AuthThrottleTable
  sessions: SessionsTable
  camera_health: CameraHealthTable
  alerts: AlertsTable
  incidents: IncidentsTable
  incident_events: IncidentEventsTable
  desk_pages: DeskPagesTable
  records: RecordsTable
  audit_log: AuditLogTable
  settings: SettingsTable
}

export type AuditEntry = Insertable<AuditLogTable>
export type AuditRow = Selectable<AuditLogTable>

/** settings.retention (Yassine, 10 Dec: purge off until Ravi decides). */
export interface RetentionSetting {
  purge: boolean
  recordsDays: number | null
  auditDays: number | null
  deviceEventsDays: number | null
}
