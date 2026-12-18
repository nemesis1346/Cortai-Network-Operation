/**
 * Sign-in and sessions on the database: the rules of API-CONTRACT.md §2b and
 * §2e, with no HTTP in them (routes.ts has that). Limits are the console's
 * own constants, so both sides always agree on them.
 *
 * Unknown emails go through exactly the same steps as operators' emails, down
 * to a stored code nobody receives: no answer says which emails exist.
 */
import type { Kysely, Transaction } from 'kysely'
import type { AuthOperator, Result } from '../../../src/api/types.ts'
import {
  EMAIL_LOCK_MIN,
  OTP_MAX_PER_EMAIL_PER_HOUR,
  OTP_MAX_WRONG_ATTEMPTS,
  OTP_RESEND_SEC,
  OTP_VALID_MIN,
  SESSION_MAX_HOURS,
} from '../../../src/domain/constants.ts'
import type { Database } from '../db/schema.ts'
import { fail, ok } from '../reply.ts'
import { codeMatches, hashCode, hashToken, newCode, newToken } from './codes.ts'

const MIN = 60_000
const HOUR = 60 * MIN
export const PENDING_TTL_MS = OTP_VALID_MIN * MIN

export interface Session {
  tokenHash: string
  operatorId: string
  operatorName: string
  desk: number
  /** The desk pick: the shift starts here (stats, "closed this shift"). */
  createdAt: Date
  expiresAt: Date
}

export interface AuthService {
  /** `deliver` is who to email and what, or null when nobody has this email. */
  requestCode(email: string): Promise<{
    result: Result<{ resendAfterSec: number }>
    deliver: { email: string; name: string; code: string } | null
  }>
  /** `pendingToken` is null when the code unlocked the session that was already there. */
  verifyCode(email: string, code: string, sessionToken: string | null, ip: string): Promise<{
    result: Result<{ operator: AuthOperator }>
    pendingToken: string | null
  }>
  /** `replaced`: the session this browser had before, now ended. */
  selectDesk(pendingToken: string | null, desk: number, sessionToken: string | null, ip: string): Promise<{
    result: Result<null>
    token: string | null
    replaced: string | null
  }>
  findSession(token: string | null): Promise<Session | null>
  lock(token: string | null): Promise<Result<null>>
  /** Returns the hash of the session it ended, if there was one. */
  signOut(token: string | null, pendingToken: string | null): Promise<string | null>
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase()

export function authService(db: Kysely<Database>, now: () => Date = () => new Date()): AuthService {
  type Tx = Transaction<Database>

  /** One request at a time per email: the row lock holds until the transaction
   * ends, so parallel guesses can't slip past the counter. */
  async function lockEmail(tx: Tx, email: string, at: Date) {
    await tx.insertInto('auth_throttle').values({ email, window_start: at })
      .onConflict((oc) => oc.column('email').doNothing()).execute()
    return tx.selectFrom('auth_throttle').select(['failures', 'locked_until'])
      .where('email', '=', email).forUpdate().executeTakeFirstOrThrow()
  }

  const secondsUntil = (t: number, at: Date) => Math.max(1, Math.ceil((t - at.getTime()) / 1000))

  const lockedResult = (until: Date | null, at: Date): Result<never> | null =>
    until && until > at
      ? fail('EMAIL_LOCKED', 'This email is locked. Try again later.', { retryAfterSec: secondsUntil(until.getTime(), at) })
      : null

  const recentCodes = (tx: Tx, email: string, at: Date) =>
    tx.selectFrom('auth_codes').select(['id', 'code_hash', 'created_at', 'expires_at', 'used_at'])
      .where('email', '=', email).where('created_at', '>', new Date(at.getTime() - HOUR))
      .orderBy('created_at', 'desc').orderBy('id', 'desc').execute()

  const burnCodes = (tx: Tx, email: string, at: Date) =>
    tx.updateTable('auth_codes').set({ used_at: at }).where('email', '=', email).where('used_at', 'is', null).execute()

  const activeOperator = (q: Kysely<Database>, email: string) =>
    q.selectFrom('operators').select(['id', 'name', 'email'])
      .where('email', '=', email).where('active', '=', true).executeTakeFirst()

  const audit = (
    q: Kysely<Database>, at: Date, operatorId: string, action: string,
    { desk = null, detail = {} }: { desk?: number | null; detail?: Record<string, unknown> } = {},
  ) =>
    q.insertInto('audit_log').values({
      at, actor_kind: 'operator', actor_id: operatorId, desk, action, target: null, detail: JSON.stringify(detail),
    }).execute()

  /** Live only while the operator is active and still allowed on the desk, so
   * an edit of the config file ends sessions it no longer permits. */
  async function sessionFor(q: Kysely<Database>, token: string | null, at: Date): Promise<Session | null> {
    if (!token) return null
    const row = await q.selectFrom('sessions as s')
      .innerJoin('operators as o', 'o.id', 's.operator_id')
      .innerJoin('operator_desks as d', (j) => j.onRef('d.operator_id', '=', 's.operator_id').onRef('d.desk', '=', 's.desk'))
      .select(['s.token_hash', 's.operator_id', 'o.name', 'd.desk', 's.created_at', 's.expires_at'])
      .where('s.token_hash', '=', hashToken(token)).where('s.kind', '=', 'active')
      .where('s.revoked_at', 'is', null).where('s.expires_at', '>', at).where('o.active', '=', true)
      .executeTakeFirst()
    return row?.expires_at
      ? {
        tokenHash: row.token_hash, operatorId: row.operator_id, operatorName: row.name,
        desk: row.desk, createdAt: row.created_at, expiresAt: row.expires_at,
      }
      : null
  }

  /** True when this call ended it, false when it had already ended. */
  async function revoke(q: Kysely<Database>, tokenHash: string, at: Date): Promise<boolean> {
    const r = await q.updateTable('sessions').set({ revoked_at: at })
      .where('token_hash', '=', tokenHash).where('revoked_at', 'is', null).executeTakeFirst()
    return r.numUpdatedRows > 0n
  }

  return {
    async requestCode(rawEmail) {
      const email = normalizeEmail(rawEmail)
      const at = now()
      return db.transaction().execute(async (tx) => {
        const locked = lockedResult((await lockEmail(tx, email, at)).locked_until, at)
        if (locked) return { result: locked, deliver: null }

        // A rolling hour (§2b), counted from the codes themselves. The
        // throttle row's window_start/sends would only give a fixed window.
        const sent = await recentCodes(tx, email, at)
        const last = sent[0]
        if (last && at.getTime() - last.created_at.getTime() < OTP_RESEND_SEC * 1000) {
          const retryAfterSec = secondsUntil(last.created_at.getTime() + OTP_RESEND_SEC * 1000, at)
          return { result: fail('RESEND_TOO_SOON', 'Wait before requesting another code.', { retryAfterSec }), deliver: null }
        }
        if (sent.length >= OTP_MAX_PER_EMAIL_PER_HOUR) {
          const oldest = sent[OTP_MAX_PER_EMAIL_PER_HOUR - 1]!
          const retryAfterSec = secondsUntil(oldest.created_at.getTime() + HOUR, at)
          return { result: fail('RATE_LIMITED', 'Too many codes requested. Try again later.', { retryAfterSec }), deliver: null }
        }

        const code = newCode()
        await tx.insertInto('auth_codes').values({
          email, code_hash: await hashCode(code), created_at: at, expires_at: new Date(at.getTime() + OTP_VALID_MIN * MIN),
        }).execute()
        const operator = await activeOperator(tx, email)
        return {
          result: ok({ resendAfterSec: OTP_RESEND_SEC }),
          deliver: operator ? { email: operator.email, name: operator.name, code } : null,
        }
      })
    },

    async verifyCode(rawEmail, code, sessionToken, ip) {
      const email = normalizeEmail(rawEmail)
      const at = now()
      return db.transaction().execute(async (tx) => {
        const throttle = await lockEmail(tx, email, at)
        const locked = lockedResult(throttle.locked_until, at)
        if (locked) return { result: locked, pendingToken: null }

        const operator = await activeOperator(tx, email)
        const codes = (await recentCodes(tx, email, at)).filter((c) => !c.used_at)
        for (const [i, c] of codes.entries()) {
          if (!(await codeMatches(code, c.code_hash))) continue
          if (!operator) break // a lucky guess at an unknown email's code is still wrong
          // Too old, or replaced by a newer one: the operator mistyped nothing (§2b).
          if (i > 0 || c.expires_at <= at) {
            return { result: fail('CODE_EXPIRED', 'This code has expired. Request a new one.'), pendingToken: null }
          }
          await burnCodes(tx, email, at)
          await tx.updateTable('auth_throttle').set({ failures: 0, locked_until: null }).where('email', '=', email).execute()
          const desks = await tx.selectFrom('operator_desks').select('desk')
            .where('operator_id', '=', operator.id).orderBy('desk').execute()
          const result = ok({ operator: { id: operator.id, name: operator.name, desks: desks.map((d) => d.desk) } })

          // Unlock: the same operator's session is still there, so keep it (§2b).
          const session = await sessionFor(tx, sessionToken, at)
          if (session?.operatorId === operator.id) {
            await audit(tx, at, operator.id, 'auth.unlock', { desk: session.desk, detail: { ip } })
            return { result, pendingToken: null }
          }
          const pendingToken = newToken()
          await tx.insertInto('sessions').values({
            token_hash: hashToken(pendingToken), kind: 'pending', operator_id: operator.id, desk: null,
            created_at: at, expires_at: new Date(at.getTime() + PENDING_TTL_MS), revoked_at: null,
          }).execute()
          return { result, pendingToken }
        }

        const failures = throttle.failures + 1
        if (failures < OTP_MAX_WRONG_ATTEMPTS) {
          await tx.updateTable('auth_throttle').set({ failures }).where('email', '=', email).execute()
          const attemptsLeft = OTP_MAX_WRONG_ATTEMPTS - failures
          return { result: fail('INVALID_CODE', "That code doesn't match.", { attemptsLeft }), pendingToken: null }
        }
        await burnCodes(tx, email, at)
        await tx.updateTable('auth_throttle')
          .set({ failures: 0, locked_until: new Date(at.getTime() + EMAIL_LOCK_MIN * MIN) })
          .where('email', '=', email).execute()
        if (operator) await audit(tx, at, operator.id, 'auth.email_locked', { detail: { ip } })
        return {
          result: fail('EMAIL_LOCKED', 'Too many wrong codes. This email is now locked.', { retryAfterSec: EMAIL_LOCK_MIN * 60 }),
          pendingToken: null,
        }
      })
    },

    async selectDesk(pendingToken, desk, sessionToken, ip) {
      const at = now()
      const refused = (result: Result<null>) => ({ result, token: null, replaced: null })
      return db.transaction().execute(async (tx) => {
        const pending = pendingToken
          ? await tx.selectFrom('sessions as s').innerJoin('operators as o', 'o.id', 's.operator_id')
              .select(['s.token_hash', 's.operator_id'])
              .where('s.token_hash', '=', hashToken(pendingToken)).where('s.kind', '=', 'pending')
              .where('s.revoked_at', 'is', null).where('s.expires_at', '>', at).where('o.active', '=', true)
              .forUpdate('s').executeTakeFirst()
          : undefined
        if (!pending) return refused(fail('INVALID_STATE', 'Verify a code before choosing a desk'))
        const allowed = await tx.selectFrom('operator_desks').select('desk')
          .where('operator_id', '=', pending.operator_id).where('desk', '=', desk).executeTakeFirst()
        if (!allowed) return refused(fail('NOT_FOUND', 'Desk not available to this operator'))

        await revoke(tx, pending.token_hash, at)
        // Someone else signing in on this browser: the session it had ends here.
        const previous = await sessionFor(tx, sessionToken, at)
        if (previous && (await revoke(tx, previous.tokenHash, at))) {
          await audit(tx, at, previous.operatorId, 'auth.sign_out', { desk: previous.desk, detail: { reason: 'replaced' } })
        }
        const token = newToken()
        await tx.insertInto('sessions').values({
          token_hash: hashToken(token), kind: 'active', operator_id: pending.operator_id, desk,
          created_at: at, expires_at: new Date(at.getTime() + SESSION_MAX_HOURS * HOUR), revoked_at: null,
        }).execute()
        await audit(tx, at, pending.operator_id, 'auth.sign_in', { desk, detail: { ip } })
        return { result: ok(null), token, replaced: previous?.tokenHash ?? null }
      })
    },

    findSession: (token) => sessionFor(db, token, now()),

    async lock(token) {
      const at = now()
      const session = await sessionFor(db, token, at)
      if (!session) return fail('INVALID_STATE', 'No active session to lock')
      await audit(db, at, session.operatorId, 'auth.lock', { desk: session.desk })
      return ok(null)
    },

    async signOut(token, pendingToken) {
      const at = now()
      return db.transaction().execute(async (tx) => {
        if (pendingToken) await revoke(tx, hashToken(pendingToken), at)
        const session = await sessionFor(tx, token, at)
        if (!session || !(await revoke(tx, session.tokenHash, at))) return null
        await audit(tx, at, session.operatorId, 'auth.sign_out', { desk: session.desk })
        return session.tokenHash
      })
    },
  }
}
