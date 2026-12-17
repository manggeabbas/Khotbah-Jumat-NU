#!/usr/bin/env node
/**
 * CLI sinkronisasi manual: `npm run sync` atau `npm run sync -- muhammadiyah`
 * (sumber lain: `nuonline`, `mui`)
 */
import { loadConfig } from '../config.js';
import { loadEnv } from '../loadEnv.js';
import { createLogger } from '../logger.js';
import { createDatabase } from '../database/index.js';
import { createEnabledAdapters } from './adapters.js';
import { createSyncService } from './sync.js';

async function main() {
  loadEnv();
  const config = loadConfig(process.env);
  const logger = createLogger({
    level: config.logging.level,
    secrets: [config.telegram.token],
  });

  const repos = createDatabase(config, { logger });
  if (repos.kind === 'memory') {
    logger.warn('[SYNC] Backend in-memory: data TIDAK akan tersimpan permanen.');
  }

  if (repos.sources?.upsert) {
    for (const source of config.scraper.sources || []) {
      try { await repos.sources.upsert(source); } catch { /* registri kode tetap otoritas */ }
    }
  }
  const adapters = createEnabledAdapters({ config, logger });
  const sync = createSyncService({ repos, config, logger, adapters });

  const sourceId = process.argv[2] || null;
  const result = await sync.run({ trigger: 'cli', sourceId });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

main().catch((err) => {
  process.stderr.write(`[SYNC] Fatal: ${err?.message || err}\n`);
  process.exit(1);
});
