/**
 * Sign-in codes by email: Brevo's REST API, no SDK (Yassine, 10 Dec). In dev
 * mode the code goes to the server log instead.
 */
import type { FastifyBaseLogger } from 'fastify'
import { OTP_VALID_MIN } from '../../../src/domain/constants.ts'

export interface Mailer {
  sendCode(to: { email: string; name: string }, code: string): Promise<void>
}

export function logMailer(log: Pick<FastifyBaseLogger, 'warn'>): Mailer {
  return {
    // warn, so it still shows with LOG_LEVEL=warn.
    sendCode: async (to, code) => log.warn(`DEV MODE: sign-in code for ${to.email} is ${code}`),
  }
}

export interface BrevoOptions {
  apiKey: string
  from: string
  fetch?: typeof fetch
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'
const TIMEOUT_MS = 10_000

export function brevoMailer({ apiKey, from, fetch: fetchImpl = fetch }: BrevoOptions): Mailer {
  return {
    async sendCode(to, code) {
      const text = `Your sign-in code is ${code}. It is valid for ${OTP_VALID_MIN} minutes and works once.`
      const note = "If you didn't ask for it, ignore this email."
      const res = await fetchImpl(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: from, name: 'NOC' },
          to: [{ email: to.email, name: to.name }],
          subject: 'Your NOC sign-in code',
          textContent: `${text}\n\n${note}\n`,
          htmlContent: `<p>${text}</p><p>${note}</p>`,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
    },
  }
}
