/** API-CONTRACT.md §2a: every answer is a Result<T>, with an HTTP status per error code. */
import type { FastifyReply } from 'fastify'
import type { ApiError, ErrorCode, Result } from '../../src/api/types.ts'

type ServerErrorCode = Exclude<ErrorCode, 'NETWORK_ERROR'>

/** The client branches on `error.code`, never on the status. */
export const STATUS: Record<ServerErrorCode, number> = {
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  LANE_LIMIT: 409,
  MIC_BUSY: 409,
  MEMO_TOO_SHORT: 422,
  INVALID_CODE: 422,
  CODE_EXPIRED: 422,
  EMAIL_LOCKED: 423,
  RATE_LIMITED: 429,
  RESEND_TOO_SOON: 429,
  UNAUTHENTICATED: 401,
  BAD_REQUEST: 400,
}

export const ok = <T>(value: T): Result<T> => ({ ok: true, value })

export const fail = (code: ServerErrorCode, message: string, extra?: Partial<ApiError>): Result<never> => ({
  ok: false,
  error: { code, message, ...extra },
})

export function sendResult(reply: FastifyReply, r: Result<unknown>): FastifyReply {
  if (r.ok) return reply.code(200).send(r)
  if (r.error.retryAfterSec !== undefined) reply.header('Retry-After', String(r.error.retryAfterSec))
  return reply.code(STATUS[r.error.code as ServerErrorCode]).send(r)
}
