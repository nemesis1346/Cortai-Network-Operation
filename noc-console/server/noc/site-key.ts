/**
 * Makes a new A1000 API key for a site:
 *
 *   npm run server:site-key
 *
 * Prints the key, for the site's sender (sent as `Authorization: Bearer <key>`),
 * and its sha256, for the site's `apiKeySha256` in the config file. Only the
 * hash goes in the config; the server never stores the key itself.
 */
import { createHash, randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const newSiteKey = (): string => `noc_site_${randomBytes(32).toString('base64url')}`
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const key = newSiteKey()
  console.log(`Key, for the site's sender only:      ${key}`)
  console.log(`apiKeySha256, for the config file:    ${sha256(key)}`)
}
