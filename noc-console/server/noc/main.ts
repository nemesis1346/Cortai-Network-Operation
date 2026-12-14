/**
 * NOC server entry point:
 *
 *   npm run server          # needs DATABASE_URL and NOC_CONFIG (deploy/README.md)
 *
 * On start: check the environment, apply pending migrations, load the
 * config file, then listen. Any of those failing stops the process with the
 * reason, so a bad deploy fails loudly instead of serving half a NOC.
 */
import { pathToFileURL } from 'node:url'
import { buildApp } from './app.ts'
import { brevoMailer } from './auth/mailer.ts'
import { connect } from './db/connect.ts'
import { migrate } from './db/migrate.ts'
import { readEnv } from './env.ts'
import { applyConfig, readConfig } from './seed.ts'

export async function main(): Promise<void> {
  const env = readEnv()
  const db = connect(env.databaseUrl)
  const app = await buildApp({
    db,
    mailer: env.brevo && brevoMailer(env.brevo),
    secureCookies: env.mode === 'production',
    logger: {
      level: env.logLevel,
      // Never log the session cookie or a site's API key.
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    },
  })
  try {
    const applied = await migrate(db.pool)
    app.log.info({ applied }, applied.length ? 'migrations applied' : 'schema up to date')
    const { config, sha256 } = await readConfig(env.configPath)
    const counts = await applyConfig(db.db, config, sha256)
    app.log.info({ ...counts, config: env.configPath }, 'config loaded')
  } catch (e) {
    app.log.fatal(e)
    await db.close()
    process.exit(1)
  }

  let stopping = false
  const stop = async (signal: string) => {
    if (stopping) return
    stopping = true
    app.log.info({ signal }, 'stopping')
    await app.close()
    await db.close()
    process.exit(0)
  }
  process.on('SIGTERM', () => void stop('SIGTERM'))
  process.on('SIGINT', () => void stop('SIGINT'))

  await app.listen({ host: env.host, port: env.port })
  app.log.info({ mode: env.mode, go2rtc: env.go2rtcUrl }, 'NOC server ready')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
