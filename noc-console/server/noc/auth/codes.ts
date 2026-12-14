/**
 * Sign-in codes and session tokens: how they're made and what the database
 * keeps of them. Neither is ever stored as issued.
 */
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { OTP_CODE_LENGTH } from '../../../src/domain/constants.ts'

const KEY_BYTES = 32

const derive = (code: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scrypt(code, salt, KEY_BYTES, (err, key) => (err ? reject(err) : resolve(key))))

export const newCode = (): string => String(randomInt(10 ** OTP_CODE_LENGTH)).padStart(OTP_CODE_LENGTH, '0')

/** `salt.key`. Six digits are only a million guesses, so a fast hash would be
 * reversed at once by anyone reading the table; scrypt outlasts the code's 10 min. */
export async function hashCode(code: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('base64url')}.${(await derive(code, salt)).toString('base64url')}`
}

export async function codeMatches(code: string, stored: string): Promise<boolean> {
  const [salt = '', key = ''] = stored.split('.')
  const expected = Buffer.from(key, 'base64url')
  const given = await derive(code, Buffer.from(salt, 'base64url'))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** The cookie's value: 256 random bits, so a plain sha256 is enough to store it. */
export const newToken = (): string => randomBytes(32).toString('base64url')
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')
