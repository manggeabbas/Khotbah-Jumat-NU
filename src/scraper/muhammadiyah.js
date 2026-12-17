/**
 * Adapter Muhammadiyah.or.id — metadata-only secara bawaan.
 *
 * Syarat penggunaan situs membolehkan pengutipan/pembagian dakwah
 * nonkomersial dengan atribusi dan tautan asli, tetapi penerbitan ulang
 * dalam jumlah besar memerlukan izin tertulis. Karena itu parser ini secara
 * bawaan hanya mengekstrak metadata dan cuplikan pendek.
 *
 * Pengecualian opt-in pemilik bot: bila sumber ini disebut eksplisit di
 * FULL_CONTENT_SOURCES (kebijakan efektif full_text_allowed, mis. untuk
 * penggunaan pribadi), badan artikel diekstrak menjadi isi penuh. Tanpa
 * opt-in itu perilaku metadata-only tidak berubah sama sekali.
 */
import * as cheerio from 'cheerio';
import { cleanHtmlBody, normalizeText, splitKhutbahSections } from './cleaner.js';
import { normalizeUrl, parseIndonesianDate } from './parser.js';
import { SOURCE_BY_ID } from './sources.js';

const BASE = 'https://muhammadiyah.or.id';
const REJECT_TITLE = [
  /khutbah\s+(idul\s*)?(fitri|adha)/i,
  /khutbah\s+.*\b(gerhana|nikah|istisqa|istisqo)\b/i,
  /\b(bolekah|bolehkah|apakah|bagaimana hukum|hukum)\b.*\?/i,
  /teknis pelaksanaan khutbah/i,
  /pembukaan khutbah/i,
  /membelakangi mimbar/i,
  /mengedarkan kotak infak/i,
  /salat jumat dijamak/i,
];

function normalizeTitle(value) {
  return normalizeText(value).replace(/[’‘]/g, "'");
}

export function isAllowedMuhammadiyahUrl(raw, base = BASE) {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host !== 'muhammadiyah.or.id' && host !== 'www.muhammadiyah.or.id') return false;
    const path = u.pathname.replace(/\/+$/, '') || '/';
    if (/^\/(category|tag|author|page|wp-admin|wp-content|wp-json)(\/|$)/i.test(path)) return false;
    // Artikel WordPress modern: /YYYY/MM/slug/; artikel lama: /slug/.
    return /^\/\d{4}\/\d{2}\/[^/]+$/.test(path) || /^\/[^/]+$/.test(path);
  } catch {
    return false;
  }
}

export function isFridayKhutbah(title, category = '') {
  const t = normalizeTitle(title);
  const c = normalizeTitle(category);
  if (!t) return false;
  if (REJECT_TITLE.some((re) => re.test(t))) return false;
  if (/khutbah\s+jum'?at/i.test(c)) return true;
  return (
    /^khutbah\s+jum'?at\b/i.test(t) ||
    /\(khutbah\s+jum'?at\)\s*$/i.test(t) ||
    /\bkhutbah\s+jum'?at\s*:/i.test(t)
  );
}

const EN_MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

export function parseMuhammadiyahDate(value) {
  if (!value) return null;
  const text = normalizeText(value);
  const iso = text.match(/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
  if (iso) {
    const d = new Date(text.includes('T') || text.includes(' ') ? text : `${text}T00:00:00+07:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (slash) {
    const d = new Date(
      `${slash[3]}-${slash[2].padStart(2, '0')}-${slash[1].padStart(2, '0')}T00:00:00+07:00`,
    );
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const indonesian = parseIndonesianDate(text);
  if (indonesian) return indonesian;
  const english = text.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\b/i);
  if (english) {
    const month = EN_MONTHS[english[1].toLowerCase()];
    const d = new Date(
      `${english[3]}-${String(month).padStart(2, '0')}-${english[2].padStart(2, '0')}T00:00:00+07:00`,
    );
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function cardFor($, el) {
  let node = $(el);
  for (let i = 0; i < 5 && node.length > 0; i++) {
    if (node.is('article, li, .post, .entry, .card, .item')) return node;
    node = node.parent();
  }
  return $(el).parent();
}

function firstText($, root, selectors) {
  for (const selector of selectors) {
    const text = normalizeText(root.find(selector).first().text());
    if (text) return text;
  }
  return null;
}

export function parseMuhammadiyahListing(html, base = BASE) {
  const $ = cheerio.load(html || '');
  const items = [];
  const seen = new Set();

  $('h2 a[href], h3 a[href], a[href] h2, a[href] h3').each((_, el) => {
    const anchor = $(el).is('a') ? $(el) : $(el).closest('a');
    const href = anchor.attr('href');
    if (!href || !isAllowedMuhammadiyahUrl(href, base)) return;
    const url = normalizeUrl(href, base);
    if (!url || seen.has(url)) return;

    const title = normalizeTitle(anchor.text() || $(el).text());
    const card = cardFor($, anchor);
    const category = firstText($, card, [
      'a[rel~="category"]',
      'a[href*="/category/"]',
      '.category',
      '.cat-links',
    ]) || 'Khutbah Jumat';
    if (!isFridayKhutbah(title, category)) return;

    const dateText =
      card.find('time[datetime]').first().attr('datetime') ||
      firstText($, card, ['time', '.date', '.entry-date', '.post-date']) ||
      normalizeText(card.text()).match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/)?.[0] ||
      null;
    const img = card.find('img').first();
    const imageRaw = img.attr('src') || img.attr('data-src') || null;
    const excerpt = firstText($, card, ['.entry-summary p', '.excerpt p', '.excerpt', 'p']);

    seen.add(url);
    items.push({
      url,
      title,
      dateText,
      published_at: parseMuhammadiyahDate(dateText),
      category: /khutbah\s+jum'?at/i.test(category) ? 'Khutbah Jumat' : category,
      imageUrl: imageRaw ? normalizeUrl(imageRaw, base) : null,
      description: excerpt && excerpt !== title ? excerpt.slice(0, 400) : null,
      source_id: 'muhammadiyah',
      source: 'Muhammadiyah',
    });
  });

  let nextPage = null;
  $('a[rel~="next"], a.next, a.page-numbers.next').each((_, el) => {
    if (nextPage) return;
    const href = $(el).attr('href');
    if (!href) return;
    const abs = normalizeUrl(href, base);
    if (abs && /\/page\/\d+$/.test(new URL(abs).pathname)) nextPage = abs;
  });
  if (!nextPage) {
    $('a[href*="/page/"]').each((_, el) => {
      if (nextPage) return;
      const text = normalizeText($(el).text()).toLowerCase();
      if (!/next|berikut|selanjutnya|›|»/.test(text)) return;
      const abs = normalizeUrl($(el).attr('href'), base);
      if (abs && /\/page\/\d+$/.test(new URL(abs).pathname)) nextPage = abs;
    });
  }

  return { items, nextPage };
}

function extractAuthor($) {
  const candidates = [
    $('meta[name="author"]').attr('content'),
    $('.author a').first().text(),
    $('[rel="author"]').first().text(),
    $('.byline .author').first().text(),
    $('.entry-author').first().text(),
  ];
  for (const candidate of candidates) {
    const text = normalizeText(candidate || '');
    if (text && !/^https?:\/\//i.test(text) && text.length < 120) return text;
  }
  const bodyText = normalizeText($('.entry-content, article, main').first().text()).slice(0, 3000);
  const match = bodyText.match(/\b(?:Penulis|Oleh)\s*:\s*([^\n|]{2,100})/i);
  return match ? normalizeText(match[1]).replace(/\s{2,}.*$/, '') : null;
}

/**
 * Ekstrak badan artikel (hanya dipanggil saat opt-in isi penuh aktif).
 * Membuang navigasi/share/related dan mempertahankan paragraf + teks Arab.
 * @returns {{ content: string|null, khutbah_1: string|null, khutbah_2: string|null }}
 */
export function extractMuhammadiyahBody($) {
  const root =
    $('.entry-content').first().length > 0
      ? $('.entry-content').first()
      : $('article').first().length > 0
        ? $('article').first()
        : $('main').first();
  if (!root || root.length === 0) return { content: null, khutbah_1: null, khutbah_2: null };

  const $clone = root.clone();
  $clone
    .find(
      'script, style, noscript, iframe, form, nav, aside, header, footer, ' +
        'h1.entry-title, .byline, .entry-meta, .post-meta, time, ' +
        'a[rel~="category"], .cat-links, .entry-footer, .post-tags, ' +
        '.share, .sharedaddy, .social, .social-share, .related, ' +
        '.jp-relatedposts, .yarpp-related, [class*="share"], [id*="share"], ' +
        '[class*="related"], [id*="related"]',
    )
    .remove();

  const { blocks, text } = cleanHtmlBody($.html($clone));
  // Buang baris penulis di awal badan (sudah tampil sebagai atribusi).
  const kept = blocks.filter(
    (block, i) => !(i < 3 && /^(penulis|oleh)\s*:/i.test(block.text)),
  );
  const { khutbah1, khutbah2, full } = splitKhutbahSections(kept);
  const content = (kept.length === blocks.length ? text : full) || null;
  return {
    content,
    // Tanpa penanda Pertama/Kedua: seluruh badan sebagai khutbah_1.
    khutbah_1: khutbah1 || (!khutbah2 ? content : null),
    khutbah_2: khutbah2,
  };
}

export function parseMuhammadiyahArticle(html, url, base = BASE, options = {}) {
  // Toleransi pemanggilan parse(html, url, { fullContent: true }).
  if (base && typeof base === 'object') {
    options = base;
    base = BASE;
  }
  const fullContent = options?.fullContent === true;
  const $ = cheerio.load(html || '');
  const canonicalRaw = normalizeUrl($('link[rel="canonical"]').attr('href') || url, base) || url;
  const canonical = isAllowedMuhammadiyahUrl(canonicalRaw, base)
    ? canonicalRaw
    : normalizeUrl(url, base) || url;

  const title = normalizeTitle(
    $('h1.entry-title').first().text() ||
      $('h1').first().text() ||
      $('meta[property="og:title"]').attr('content') ||
      '',
  ).replace(/\s*[|–-]\s*Muhammadiyah\s*$/i, '');

  const description = normalizeText(
    $('meta[name="description"]').attr('content') ||
      $('meta[property="og:description"]').attr('content') ||
      '',
  ) || null;

  const publishedAt =
    parseMuhammadiyahDate($('meta[property="article:published_time"]').attr('content')) ||
    parseMuhammadiyahDate($('time[datetime]').first().attr('datetime')) ||
    parseMuhammadiyahDate(firstText($, $.root(), ['time', '.entry-date', '.post-date', '.date']));

  const category = firstText($, $.root(), [
    'a[rel~="category"]',
    'a[href*="/category/"]',
    '.cat-links a',
    '.category a',
  ]) || 'Khutbah Jumat';

  const paragraphs = [];
  $('.entry-content p, article p, main p').each((_, el) => {
    if (paragraphs.join(' ').length >= 400) return;
    const text = normalizeText($(el).text());
    if (text && text.length >= 40 && !/^(penulis|oleh)\s*:/i.test(text)) paragraphs.push(text);
  });
  const snippet = (description || paragraphs.join(' ')).slice(0, 400).trim() || null;
  const imageUrl = normalizeText($('meta[property="og:image"]').attr('content') || '') || null;
  const slug = new URL(canonical).pathname.split('/').filter(Boolean).pop() || null;
  const body = fullContent
    ? extractMuhammadiyahBody($)
    : { content: null, khutbah_1: null, khutbah_2: null };

  return {
    title: title || null,
    url: canonical,
    canonical_url: canonical,
    external_id: slug,
    slug,
    author: extractAuthor($),
    published_at: publishedAt,
    language: 'id',
    description,
    snippet,
    category: /khutbah\s+jum'?at/i.test(category) ? 'Khutbah Jumat' : category,
    // Bawaan metadata-only: isi penuh hanya bila opt-in pemilik bot aktif.
    content: body.content,
    khutbah_1: body.khutbah_1,
    khutbah_2: body.khutbah_2,
    image_url: imageUrl,
    source: 'Muhammadiyah',
    source_id: 'muhammadiyah',
    content_policy: fullContent && body.content ? 'full_text_allowed' : 'metadata_only',
  };
}

export function createMuhammadiyahScraper({ fetchClient, config, logger, source } = {}) {
  const def = source ||
    config?.scraper?.sources?.find((item) => item.id === 'muhammadiyah') ||
    SOURCE_BY_ID.muhammadiyah;
  const base = def.baseUrl || BASE;
  const listPath = def.listPath || '/tag/khutbah/';

  async function discover({ maxPages = 1 } = {}) {
    const found = new Map();
    let page = normalizeUrl(listPath, base);
    let pages = 0;
    const visited = new Set();
    while (page && pages < maxPages && !visited.has(page)) {
      visited.add(page);
      const html = await fetchClient.getText(page);
      const { items, nextPage } = parseMuhammadiyahListing(html, base);
      for (const item of items) found.set(item.url, item);
      logger?.debug('[SCRAPER:muhammadiyah] listing dipindai', { page, items: items.length });
      page = nextPage;
      pages++;
    }
    return [...found.values()];
  }

  async function fetchArticle(url) {
    const html = await fetchClient.getText(url);
    // Isi penuh hanya bila kebijakan efektif sumber ini full_text_allowed
    // (opt-in eksplisit FULL_CONTENT_SOURCES di config).
    const fullContent =
      def.contentPolicy === 'full_text_allowed' ||
      (config?.content?.fullContentSources || []).includes('muhammadiyah');
    return parseMuhammadiyahArticle(html, url, base, { fullContent });
  }

  return {
    id: 'muhammadiyah',
    name: 'Muhammadiyah',
    source: def,
    base,
    baseUrl: base,
    listPath,
    discover,
    fetchArticle,
    isAllowedUrl: (url) => isAllowedMuhammadiyahUrl(url, base),
  };
}
