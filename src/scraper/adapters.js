/**
 * Composition helper adapter multi-sumber: satu fetch client dan robots
 * guard per domain, dengan jeda/batas sopan per sumber.
 */
import { createFetchClient } from './fetchClient.js';
import { createRobotsGuard } from './robots.js';
import { createNuOnlineScraper } from './nuonline.js';
import { createMuhammadiyahScraper } from './muhammadiyah.js';
import { createMuiScraper } from './mui.js';
import { SOURCE_REGISTRY } from './sources.js';

const FACTORIES = {
  nuonline: createNuOnlineScraper,
  muhammadiyah: createMuhammadiyahScraper,
  mui: createMuiScraper,
};

export function createSourceAdapter({ config, logger, source, fetchImpl } = {}) {
  const factory = FACTORIES[source.id];
  if (!factory) throw new Error(`Adapter sumber tidak dikenal: ${source.id}`);

  const configuredDelay = config?.scraper?.requestDelayMs ?? 1500;
  const requestDelayMs = Math.max(configuredDelay, source.requestDelayMs || 0);
  const fetchClient = createFetchClient({
    userAgent: config?.scraper?.userAgent,
    requestDelayMs,
    timeoutMs: config?.scraper?.timeoutMs,
    maxRetries: config?.scraper?.maxRetries,
    logger,
    fetchImpl,
  });
  const robots = createRobotsGuard({
    baseUrl: source.baseUrl,
    userAgent: config?.scraper?.userAgent,
    fetchClient,
    logger,
  });
  const scraper = factory({ fetchClient, config, logger, source });

  // NU memakai batas konfigurasi existing (termasuk sync penuh). Sumber baru
  // dibatasi nilai terkecil antara konfigurasi dan batas sopan registri.
  const isLegacyNu = source.id === 'nuonline';
  const maxListingPages = isLegacyNu
    ? config?.scraper?.maxListingPages ?? source.maxListingPages
    : Math.min(config?.scraper?.maxListingPages ?? source.maxListingPages, source.maxListingPages);
  const maxArticles = isLegacyNu
    ? config?.scraper?.maxArticles ?? source.maxArticles
    : Math.min(config?.scraper?.maxArticles ?? source.maxArticles, source.maxArticles);

  return { source, scraper, robots, fetchClient, maxListingPages, maxArticles };
}

export function createEnabledAdapters({ config, logger, fetchImpl } = {}) {
  const sources = config?.scraper?.enabledSources ||
    (config?.scraper?.sources || SOURCE_REGISTRY).filter((source) => source.enabled);
  return sources.map((source) => createSourceAdapter({ config, logger, source, fetchImpl }));
}
