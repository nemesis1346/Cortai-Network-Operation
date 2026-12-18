/**
 * GET /api/snapshot (API-CONTRACT.md §2c): the full desk state, read from the
 * database at the moment of the call, in one consistent read.
 *
 * What a desk sees (defaults agreed 16 Dec, step 3 of the server plan):
 * - the alert queue is shared: every desk sees every open alert;
 * - lanes belong to a desk: only this desk's open incidents, with their
 *   timeline, stills and transcript;
 * - the shift starts at the desk pick: stats and "closed this shift" count
 *   from the session's start;
 * - a camera with no health report yet is 'live' (the A1000 reports health
 *   from step 4).
 *
 * Video links are left out until the server proxies video (step 5): a link
 * to nothing would show "lost" on every tile instead of a placeholder.
 */
import type { Kysely, Selectable } from 'kysely'
import type {
  Alert,
  Camera,
  ClosedIncidentSummary,
  EvidenceStill,
  Incident,
  LedgerEvent,
  Site,
  Snapshot,
  TranscriptLine,
} from '../../../src/api/types.ts'
import type { Session } from '../auth/service.ts'
import type { AlertsTable, Database, IncidentsTable } from '../db/schema.ts'

const OPEN_ALERT_STATES = ['new', 'working', 'held'] as const

export async function buildSnapshot(db: Kysely<Database>, session: Session, at: Date): Promise<Snapshot> {
  // One snapshot of the database: nothing written meanwhile shows half-applied.
  return db.transaction().setIsolationLevel('repeatable read').setAccessMode('read only').execute(async (tx) => {
    const sites = await tx.selectFrom('sites')
      .select(['id', 'name', 'locality', 'time_zone', 'ladder_stages'])
      .where('active', '=', true).orderBy('id').execute()

    const cameras = await tx.selectFrom('cameras as c')
      .innerJoin('sites as s', 's.id', 'c.site_id')
      .leftJoin('camera_health as h', (j) => j.onRef('h.site_id', '=', 'c.site_id').onRef('h.camera_id', '=', 'c.id'))
      .select(['c.site_id', 'c.id', 'c.name', 'c.masked', 'h.status', 'h.down_since'])
      .where('c.active', '=', true).where('s.active', '=', true)
      .orderBy('c.site_id').orderBy('c.id').execute()

    const alerts = await tx.selectFrom('alerts').selectAll()
      .where('state', 'in', OPEN_ALERT_STATES).orderBy('raised_at').orderBy('id').execute()

    const incidents = await tx.selectFrom('incidents').selectAll()
      .where('desk', '=', session.desk).where('closed_at', 'is', null)
      .orderBy('lane_index').execute()

    const events = incidents.length
      ? await tx.selectFrom('incident_events').select(['stream', 'body'])
        .where('incident_id', 'in', incidents.map((i) => i.id)).orderBy('id').execute()
      : []

    // This desk's shift: what this operator closed here since the desk pick.
    const closed = await tx.selectFrom('records as r')
      .innerJoin('incidents as i', 'i.id', 'r.incident_id')
      .select(['r.summary', 'i.visits', 'i.note_count'])
      .where('i.desk', '=', session.desk).where('i.operator_id', '=', session.operatorId)
      .where('i.closed_at', '>=', session.createdAt)
      .orderBy('i.closed_at', 'desc').orderBy('i.id', 'desc').execute()

    const pages = await tx.selectFrom('desk_pages').select(['desk', 'paged_at', 'reason'])
      .where('acknowledged_at', 'is', null).orderBy('id').execute()

    const summaries: ClosedIncidentSummary[] = closed.map((r) => r.summary)
    const counted = [...closed, ...incidents]

    return {
      serverTime: at.toISOString(),
      shift: {
        startedAt: session.createdAt.toISOString(),
        operator: { id: session.operatorId, name: session.operatorName, desk: session.desk },
        camerasEnrolled: cameras.length,
        // Nothing reports speakers yet (the A1000, step 4).
        speakersReachable: 0,
      },
      sites: sites.map((s): Site => ({
        id: s.id,
        name: s.name,
        locality: s.locality,
        cameraIds: cameras.filter((c) => c.site_id === s.id).map((c) => c.id),
        ...(s.ladder_stages ? { ladderStages: s.ladder_stages as Site['ladderStages'] } : {}),
        ...(s.time_zone ? { timeZone: s.time_zone } : {}),
      })),
      cameras: cameras.map((c): Camera => {
        const status = c.status ?? 'live'
        const down = (status === 'fault' || status === 'offline') && c.down_since
        return {
          id: c.id,
          siteId: c.site_id,
          name: c.name,
          status,
          ...(c.masked ? { masked: true } : {}),
          ...(down ? { downSince: down.toISOString() } : {}),
        }
      }),
      alerts: alerts.map(toAlert),
      incidents: incidents.map(toIncident),
      // Watch scores come from the event history: not built yet.
      watch: [],
      ledger: events.filter((e) => e.stream === 'ledger').map((e) => e.body as LedgerEvent),
      evidence: events.filter((e) => e.stream === 'evidence').map((e) => e.body as EvidenceStill),
      transcript: events.filter((e) => e.stream === 'transcript').map((e) => e.body as TranscriptLine),
      stats: {
        closedAttendedSec: sum(summaries, (s) => s.attendedSec),
        closedUnattendedSec: sum(summaries, (s) => Math.max(0, s.totalSec - s.attendedSec)),
        // Like the mock: open lanes count too.
        visits: sum(counted, (i) => i.visits),
        notes: sum(counted, (i) => i.note_count),
      },
      closedThisShift: summaries,
      // Mic and speaker come with talk-down (the ladder PR).
      micOwnerIncidentId: null,
      focusIncidentId: incidents.find((i) => i.focused_since)?.id ?? null,
      pages: pages.map((p) => ({ desk: p.desk, pagedAt: p.paged_at.toISOString(), reason: p.reason })),
      speaker: { mode: 'idle', label: 'Silent' },
    }
  })
}

const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0)

export function toAlert(a: Selectable<AlertsTable>): Alert {
  return {
    id: a.id,
    siteId: a.site_id,
    cameraId: a.camera_id,
    severity: a.severity,
    state: a.state,
    title: a.title,
    raisedAt: a.raised_at.toISOString(),
    confidence: a.confidence,
    insidePropertyLine: a.inside_property_line,
    riskFactors: a.risk_factors,
    ...(a.subject ? { subject: a.subject } : {}),
    ...(a.detections ? { detections: a.detections } : {}),
    ...(a.suppressed_reason ? { suppressedReason: a.suppressed_reason } : {}),
  }
}

export function toIncident(i: Selectable<IncidentsTable>): Incident {
  return {
    id: i.id,
    alertId: i.alert_id,
    siteId: i.site_id,
    cameraId: i.camera_id,
    openedAt: i.opened_at.toISOString(),
    laneIndex: i.lane_index,
    ladder: i.ladder,
    operatorOwned: i.operator_owned,
    attendedSec: i.attended_sec,
    focusedSince: i.focused_since?.toISOString() ?? null,
    unattendedSince: i.unattended_since?.toISOString() ?? null,
    escalationAcked: i.escalation_acked,
    visits: i.visits,
    noteCount: i.note_count,
    siren: i.siren,
    strobe: i.strobe,
    ...(i.memo ? { memo: i.memo } : {}),
    ...(i.next_steps.length ? { nextSteps: i.next_steps } : {}),
  }
}
