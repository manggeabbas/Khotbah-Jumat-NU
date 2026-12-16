/**
 * Orchestrator sumber NU Online: discovery URL + pengambilan artikel.
 */
import { parseListing, parseArticle, normalizeUrl, isAllowedArticleUrl } from './parser.js';
import { SOURCE_BY_ID } from './sources.js';

/**
 * @param {{ fetchClient: object, config: object, logger?: object }} deps
 */
export function createNuOnlineScraper({ fetchClient, config, logger, source } = {}) {
  const def = source ||
    config?.scraper?.sources?.find((item) => item.id === 'nuonline') ||
    SOURCE_BY_ID.nuonline;
  const base = def.baseUrl || 'https://islam.nu.or.id';
  const listPath = def.listPath || '/khutbah';

  /**
   * Menemukan URL artikel dari halaman listing (dengan pagination).
   * @returns {Promise<Array<{url:string,title:string,dateText:string|null}>>}
   */
  async function discover({ maxPages = 1 } = {}) {
    const found = new Map();
    let page = normalizeUrl(listPath, base);
    let pages = 0;
    const visitedPages = new Set();

    while (page && pages < maxPages && !visitedPages.has(page)) {
      visitedPages.add(page);
      const html = await fetchClient.getText(page);
      const { items, nextPage } = parseListing(html, base);
      for (const item of items) found.set(item.url, item);
      logger?.debug('[SCRAPER] listing dipindai', { page, items: items.length });
      page = nextPage;
      pages++;
    }
    return [...found.values()];
  }

  async function fetchArticle(url) {
    const html = await fetchClient.getText(url);
    return parseArticle(html, url, base);
  }

  return {
    id: 'nuonline',
    name: 'NU Online',
    source: def,
    discover,
    fetchArticle,
    base,
    baseUrl: base,
    listPath,
    isAllowedUrl: (url) => isAllowedArticleUrl(url, base),
  };
}
