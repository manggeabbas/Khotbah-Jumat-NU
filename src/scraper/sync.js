/**
 * Sinkronisasi multi-sumber: discovery -> fetch -> parse -> validasi ->
 * upsert -> log, berurutan per sumber.
 *
 * Aturan:
 *  - hormati robots.txt per domain;
 *  - kebijakan isi ditentukan per sumber (metadata_only secara bawaan);
 *  - isi penuh hanya via opt-in eksplisit FULL_CONTENT_SOURCES per sumber;
 *  - FULL_CONTENT_ENABLED lama hanya membuka NU Online;
 *  - satu sumber gagal tidak menggagalkan sumber lain;
 *  - validasi minimal -> parse_failed bila gagal;
 *  - cegah sinkronisasi berjalan ganda (lock).
 */
import { createHash } from 'node:crypto';
import { ScraperError } from '../utils/errors.js';
import { isAllowedArticleUrl, normalizeUrl, parseIndonesianDate } from './parser.js';
import { isAllowedMuhammadiyahUrl, parseMuhammadiyahDate } from './muhammadiyah.js';
import { isAllowedMuiUrl, parseMuiDate } from './mui.js';
import { CONTENT_POLICIES, SOURCE_BY_ID } from './sources.js';
import { dedupeKeyFor } from '../utils/dedupe.js';

export const LIMITS = Object.freeze({
  minContentLength: 200,
  minSnippetLength: 40,
});

function hashArticle({ title, text }) {
  return createHash('sha256').update(`${title || ''}\n${text || ''}`).digest('hex');
}

function syncLogFields(status, stats, errorMessage = null) {
  return {
    status,
    articles_found: stats.found ?? 0,
    articles_inserted: stats.inserted ?? 0,
    articles_updated: stats.updated ?? 0,
    articles_failed: stats.failed ?? 0,
    error_message: errorMessage,
  };
}

function resolveRecordSource(parsed, config, explicitSource) {
  if (explicitSource) return explicitSource;
  const configured = config?.scraper?.sources || [];
  if (parsed?.source_id) {
    return configured.find((s) => s.id === parsed.source_id) || SOURCE_BY_ID[parsed.source_id] || null;
  }
  if (parsed?.source) {
    const byName = configured.find((s) => s.name === parsed.source);
    if (byName) return byName;
    const registry = Object.values(SOURCE_BY_ID).find((s) => s.name === parsed.source);
    if (registry) return registry;
  }
  return configured.find((s) => s.id === 'nuonline') || SOURCE_BY_ID.nuonline;
}

function effectivePolicy(source, config) {
  if (!source) return CONTENT_POLICIES.METADATA_ONLY;
  if (source.fullContentEligible === false) {
    return CONTENT_POLICIES.METADATA_ONLY;
  }
  if (source.contentPolicy === CONTENT_POLICIES.FULL_TEXT_ALLOWED) {
    return CONTENT_POLICIES.FULL_TEXT_ALLOWED;
  }
  // Opt-in eksplisit per sumber (FULL_CONTENT_SOURCES) membuka sumber itu,
  // termasuk Muhammadiyah dan MUI. Tanpa opt-in, bawaan tetap metadata_only.
  if ((config?.content?.fullContentSources || []).includes(source.id)) {
    return CONTENT_POLICIES.FULL_TEXT_ALLOWED;
  }
  // Kompatibilitas lama: FULL_CONTENT_ENABLED=true hanya NU Online.
  if (source.id === 'nuonline' && config?.content?.fullContentEnabled) {
    return CONTENT_POLICIES.FULL_TEXT_ALLOWED;
  }
  return CONTENT_POLICIES.METADATA_ONLY;
}

function isUrlAllowedForSource(url, source, adapter) {
  if (adapter?.scraper?.isAllowedUrl) return adapter.scraper.isAllowedUrl(url);
  if (adapter?.isAllowedUrl) return adapter.isAllowedUrl(url);
  if (source?.id === 'muhammadiyah') return isAllowedMuhammadiyahUrl(url, source.baseUrl);
  if (source?.id === 'mui') return isAllowedMuiUrl(url, source.baseUrl);
  return isAllowedArticleUrl(url, source?.baseUrl);
}

/**
 * Membangun record artikel sesuai kebijakan sumber.
 * @param {object} parsed hasil parser adapter
 * @param {object} config
 * @param {object} [source] definisi sumber efektif
 * @param {object} [adapter] adapter (untuk validasi URL khusus)
 * @returns {object|null}
 */
export function buildArticleRecord(parsed, config, source = null, adapter = null) {
  const def = resolveRecordSource(parsed, config, source);
  const contentPolicy = effectivePolicy(def, config);
  const fullEnabled = contentPolicy === CONTENT_POLICIES.FULL_TEXT_ALLOWED;
  const configuredSnippetMax = config?.content?.snippetMaxLength ?? 400;
  const snippetMax = fullEnabled
    ? configuredSnippetMax
    : Math.min(configuredSnippetMax || 400, 400);
  const fullText = parsed.content || '';
  const snippetSource = parsed.snippet || fullText || parsed.description || '';
  const snippet = snippetSource.slice(0, snippetMax).trim();
  const rawUrl = parsed.canonical_url || parsed.url || null;
  const canonicalUrl = rawUrl ? normalizeUrl(rawUrl, def?.baseUrl) || rawUrl : null;
  const slug = canonicalUrl
    ? new URL(canonicalUrl).pathname.split('/').filter(Boolean).pop() || null
    : null;

  const base = {
    title: parsed.title || null,
    url: canonicalUrl,
    author: parsed.author || null,
    published_at: parsed.published_at || null,
    language: parsed.language || 'id',
    description: parsed.description || null,
    snippet: snippet || null,
    category: parsed.category || null,
    image_url: parsed.image_url || null,
    source: def?.name || parsed.source || 'NU Online',
    source_id: def?.id || parsed.source_id || 'nuonline',
    external_id: parsed.external_id || parsed.slug || slug,
    canonical_url: canonicalUrl,
    dedupe_key: dedupeKeyFor(parsed.title, parsed.author),
    content_policy: contentPolicy,
    content_hash: null,
    status: 'active',
    content: null,
    khutbah_1: null,
    khutbah_2: null,
  };

  if (!base.url || !isUrlAllowedForSource(base.url, def, adapter)) {
    return null;
  }

  const problems = [];
  if (!base.title) problems.push('title kosong');
  if (!def) problems.push('sumber tidak dikenal');
  if (fullEnabled) {
    if (!fullText || fullText.length < LIMITS.minContentLength) problems.push('konten terlalu pendek');
  } else if (!snippet || snippet.length < LIMITS.minSnippetLength) {
    problems.push('cuplikan terlalu pendek');
  }

  if (problems.length > 0) {
    return {
      ...base,
      status: 'parse_failed',
      content_hash: hashArticle({ title: base.title, text: fullEnabled ? fullText : snippet }),
    };
  }

  if (fullEnabled) {
    base.content = fullText || null;
    base.khutbah_1 = parsed.khutbah_1 || null;
    base.khutbah_2 = parsed.khutbah_2 || null;
  }
  base.content_hash = hashArticle({ title: base.title, text: fullEnabled ? fullText : snippet });
  return base;
}

function normalizeAdapters({ adapters, scraper, robots, config }) {
  if (Array.isArray(adapters) && adapters.length > 0) {
    return adapters.map((adapter) => ({
      source: adapter.source || adapter.scraper?.source || SOURCE_BY_ID[adapter.scraper?.id] || SOURCE_BY_ID.nuonline,
      scraper: adapter.scraper || adapter,
      robots: adapter.robots || null,
      maxListingPages: adapter.maxListingPages,
      maxArticles: adapter.maxArticles,
    }));
  }
  if (scraper) {
    const source = scraper.source ||
      config?.scraper?.sources?.find((s) => s.id === (scraper.id || 'nuonline')) ||
      SOURCE_BY_ID[scraper.id || 'nuonline'] ||
      SOURCE_BY_ID.nuonline;
    return [{ source, scraper, robots: robots || null }];
  }
  return [];
}

/**
 * @param {{ repos: object, config: object, logger?: object,
 *   adapters?: object[], scraper?: object, robots?: object,
 *   onProgress?: Function, skipCandidate?: Function }} deps
 */
export function createSyncService({
  repos,
  config,
  logger,
  adapters,
  scraper,
  robots,
  onProgress,
  skipCandidate,
}) {
  let running = false;
  const adapterList = normalizeAdapters({ adapters, scraper, robots, config });

  async function runOne(adapter, { trigger }) {
    const { source } = adapter;
    const stats = { found: 0, inserted: 0, updated: 0, failed: 0, skipped: 0 };
    const errors = [];
    const logRow = await repos.syncLogs.start(source.id);
    logger?.info('[SYNC] mulai', { trigger, sourceId: source.id, logId: logRow.id });

    try {
      if (adapter.robots) {
        const listPath = source.listPath || adapter.scraper.listPath || '/';
        if (!(await adapter.robots.allowed(listPath))) {
          logger?.warn('[SYNC] robots.txt melarang listing', { sourceId: source.id });
          await repos.syncLogs.finish(
            logRow.id,
            syncLogFields('failed', stats, 'robots.txt melarang pengambilan listing'),
          );
          return { sourceId: source.id, skipped: true, reason: 'robots_disallowed', stats, errors };
        }
      }

      const maxPages = adapter.maxListingPages ?? config.scraper.maxListingPages;
      const candidates = await adapter.scraper.discover({ maxPages });
      stats.found = candidates.length;
      const configuredLimit = adapter.maxArticles ?? config.scraper.maxArticles;
      const limit = configuredLimit > 0 ? configuredLimit : candidates.length;
      logger?.info('[SYNC] kandidat artikel ditemukan', {
        sourceId: source.id,
        count: candidates.length,
        limit,
      });

      let processed = 0;
      for (const candidate of candidates) {
        if (processed >= limit) break;
        processed++;

        if (typeof skipCandidate === 'function') {
          try {
            if (await skipCandidate(candidate, source)) {
              stats.skipped++;
              try {
                onProgress?.({ processed, total: candidates.length, sourceId: source.id, ...stats, url: candidate.url });
              } catch { /* progress tidak boleh mengganggu */ }
              continue;
            }
          } catch (err) {
            logger?.warn('[SYNC] gagal memeriksa artikel tersimpan, lanjut ambil ulang', {
              sourceId: source.id,
              url: candidate.url,
              error: err?.message,
            });
          }
        }

        try {
          if (adapter.robots) {
            const p = new URL(candidate.url).pathname;
            if (!(await adapter.robots.allowed(p))) {
              stats.failed++;
              errors.push(`robots: ${candidate.url}`);
              continue;
            }
          }
          const parsed = await adapter.scraper.fetchArticle(candidate.url);
          const merged = {
            ...parsed,
            title: parsed.title || candidate.title || null,
            author: parsed.author || candidate.author || null,
            description: parsed.description || candidate.description || null,
            snippet: parsed.snippet || candidate.description || null,
            category: parsed.category || candidate.category || null,
            image_url: parsed.image_url || candidate.imageUrl || candidate.image_url || null,
            published_at:
              parsed.published_at ||
              candidate.published_at ||
              (source.id === 'muhammadiyah'
                ? parseMuhammadiyahDate(candidate.dateText)
                : source.id === 'mui'
                  ? parseMuiDate(candidate.dateText)
                  : parseIndonesianDate(candidate.dateText)) ||
              null,
            source: source.name,
            source_id: source.id,
          };
          const record = buildArticleRecord(merged, config, source, adapter);
          if (!record) {
            stats.failed++;
            errors.push(`validasi gagal (tanpa url): ${candidate.url}`);
            logger?.warn('[SYNC] artikel gagal validasi', { sourceId: source.id, url: candidate.url });
            continue;
          }
          const res = await repos.articles.upsert(record);
          if (record.status === 'parse_failed') {
            stats.failed++;
            errors.push(`parse_failed: ${record.url}`);
          } else if (res.inserted) stats.inserted++;
          else if (res.updated) stats.updated++;
        } catch (err) {
          stats.failed++;
          errors.push(`${candidate.url}: ${err?.message || err}`);
          logger?.error('[SYNC] gagal memproses artikel', {
            sourceId: source.id,
            url: candidate.url,
            error: err,
          });
        }
        try {
          onProgress?.({ processed, total: candidates.length, sourceId: source.id, ...stats, url: candidate.url });
        } catch { /* progress tidak boleh mengganggu sinkronisasi */ }
      }

      const status = stats.failed > 0 ? 'partial' : 'success';
      await repos.syncLogs.finish(
        logRow.id,
        syncLogFields(status, stats, errors.length > 0 ? errors.slice(0, 20).join('\n') : null),
      );
      if (repos.sources?.touch) {
        try { await repos.sources.touch(source.id); } catch { /* metadata saja */ }
      }
      logger?.info('[SYNC] selesai', { sourceId: source.id, status, ...stats, errors: errors.length });
      return { sourceId: source.id, skipped: false, status, stats, errors };
    } catch (err) {
      await repos.syncLogs.finish(
        logRow.id,
        syncLogFields('failed', stats, err?.message || String(err)),
      );
      logger?.error('[SYNC] gagal sumber', { sourceId: source.id, error: err });
      return {
        sourceId: source.id,
        skipped: false,
        status: 'failed',
        stats,
        errors: [...errors, err?.message || String(err)],
        error: err?.message || String(err),
        scraperError: err instanceof ScraperError,
      };
    }
  }

  async function run({ trigger = 'manual', sourceId = null, source = null } = {}) {
    if (running) {
      logger?.warn('[SYNC] sinkronisasi lain sedang berjalan, dilewati');
      return { skipped: true, reason: 'already_running' };
    }

    const wanted = String(sourceId || source || '').trim().toLowerCase() || null;
    let selected = adapterList;
    if (wanted) {
      selected = adapterList.filter((adapter) => adapter.source.id === wanted);
      if (selected.length === 0) {
        const known = SOURCE_BY_ID[wanted];
        return {
          skipped: true,
          reason: known ? 'source_disabled' : 'unknown_source',
          sourceId: wanted,
          results: [],
        };
      }
    }
    if (selected.length === 0) {
      return { skipped: true, reason: 'no_sources_enabled', results: [] };
    }

    running = true;
    try {
      const results = [];
      for (const adapter of selected) {
        results.push(await runOne(adapter, { trigger }));
      }

      if (results.length === 1 && results[0].skipped && results[0].reason === 'robots_disallowed') {
        return { skipped: true, reason: 'robots_disallowed', sourceId: results[0].sourceId, results };
      }

      const stats = results.reduce(
        (acc, result) => {
          for (const key of Object.keys(acc)) acc[key] += result.stats?.[key] || 0;
          return acc;
        },
        { found: 0, inserted: 0, updated: 0, failed: 0, skipped: 0 },
      );
      const errors = results.flatMap((result) =>
        (result.errors || []).map((error) => `[${result.sourceId}] ${error}`),
      );
      const anySuccess = results.some((result) => result.status === 'success' || result.status === 'partial');
      const status = results.every((result) => result.status === 'success')
        ? 'success'
        : anySuccess
          ? 'partial'
          : 'failed';
      const firstError = results.find((result) => result.error)?.error;
      return {
        skipped: false,
        status,
        stats,
        errors,
        results,
        ...(status === 'failed' && firstError ? { error: firstError } : {}),
      };
    } finally {
      running = false;
    }
  }

  return {
    run,
    get running() {
      return running;
    },
    get sources() {
      return adapterList.map((adapter) => adapter.source);
    },
  };
}
