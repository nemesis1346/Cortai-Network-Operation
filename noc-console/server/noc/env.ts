/**
 * Everything the server reads from the environment, checked once at start.
 * deploy/.env.example lists them for Docker Compose.
 */
export interface ServerEnv {
  /** postgres://user:pass@host:5432/db */
  databaseUrl: string
  host: string
  port: number
  /** Path of the operators/sites/cameras config (server/noc/seed.ts). */
  configPath: string
  /** go2rtc's own address, reachable from the server only (step 5 proxies to it). */
  go2rtcUrl: string | null
  /** dev: sign-in codes go to the server log instead of email (Yassine, 10 Dec). */
  mode: 'dev' | 'production'
  logLevel: string
}

export class EnvError extends Error {}

export function readEnv(env: NodeJS.ProcessEnv = process.env): ServerEnv {
  const missing: string[] = []
  const need = (k: string) => {
    const v = env[k]?.trim()
    if (!v) missing.push(k)
    return v ?? ''
  }
  const databaseUrl = need('DATABASE_URL')
  const configPath = need('NOC_CONFIG')
  if (missing.length) throw new EnvError(`Missing environment variable(s): ${missing.join(', ')}`)

  const port = Number(env.PORT ?? 8080)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new EnvError(`PORT: "${env.PORT}" is not a port`)
  const mode = env.NOC_MODE ?? 'production'
  if (mode !== 'dev' && mode !== 'production') throw new EnvError(`NOC_MODE: "${mode}" must be dev or production`)

  return {
    databaseUrl,
    host: env.HOST ?? '0.0.0.0',
    port,
    configPath,
    go2rtcUrl: env.GO2RTC_URL?.trim() || null,
    mode,
    logLevel: env.LOG_LEVEL ?? 'info',
  }
}
