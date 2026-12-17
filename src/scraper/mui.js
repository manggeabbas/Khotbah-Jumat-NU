/**
 * Adapter MUI (mui.or.id) — metadata-only secara bawaan.
 *
 * Audit 17 Des 2026: arsip khutbah di /info-khutbah berpaginasi
 * (?per_page=20&page=N), artikel di /baca/khutbah/<slug> dengan penulis
 * pola "Oleh: <nama>, <jabatan MUI ...>" dan penanda "Khutbah I"/"Khutbah II".
 * Syarat penggunaan MUI: konten informasi publik/edukasi/rujukan keagamaan,
 * hak cipta dilindungi, penggunaan ulang wajib mencantumkan sumber dan
 * tidak menyesatkan konteks asli, penggunaan situs secara wajar. Tidak ada
 * izin eksplisit penerbitan ulang isi penuh massal, jadi bawaan parser ini
 * hanya mengekstrak metadata dan cuplikan pendek.
 *
 * Pengecualian opt-in pemilik bot: bila sumber ini disebut eksplisit di
 * FULL_CONTENT_SOURCES (kebijakan efektif full_text_allowed, mis. untuk
 * penggunaan pribadi), badan artikel diekstrak menjadi isi penuh. Tanpa
 * opt-in itu perilaku metadata-only tidak berubah sama sekali.
 * robots.txt mui.or.id belum terverifikasi saat audit; robots guard per
 * domain di lapisan sync tetap berlaku sebelum listing dan artikel.
 */
import * as cheerio from 'cheerio';
import { cleanHtmlBody, normalizeText, splitKhutbahSections } from './cleaner.js';
import { normalizeUrl, parseIndonesianDate } from './parser.js';
import { SOURCE_BY_ID } from './sources.js';

const BASE = 'https://mui.or.id';
const REJECT_TITLE = [
  /khut?bah\s+(idul\s*)?(fitri|adha)/i,
  /khut?bah\s+.*\b(gerhana|nikah|istisqa|istisqo)\b/i,
];

function normalizeTitle(value) {
  return normalizeText(value).replace(/[’‘]/g, "'");
}

export function isAllowedMuiUrl(raw, base = BASE) {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host !== 'mui.or.id' && host !== 'www.mui.or.id') return false;
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return /^\/baca\/khutbah\/[^/]+$/.test(path);
  } catch {
    return false;
  }
}

/**
 * Hanya khutbah Jumat: judul berawalan "Khutbah Jumat" (toleran typo
 * "Khubah Jumat" yang kadang muncul di arsip MUI). Khutbah hari raya,
 * gerhana, nikah, dan judul tanpa penanda Jumat ditolak.
 */
export function isFridayKhutbahMui(title) {
  const t = normalizeTitle(title);
  if (!t) return false;
  if (REJECT_TITLE.some((re) => re.test(t))) return false;
  return /^khut?bah\s+jum'?at\b/i.test(t);
}

const ID_MONTHS = {
  januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6,
  juli: 7, agustus: 8, september: 9, oktober: 10, november: 11, desember: 12,
};
const TZ_OFFSETS = { WIB: '+07:00', WITA: '+08:00', WIT: '+09:00' };

export function parseMuiDate(value) {
  if (!value) return null;
  const text = normalizeText(value);
  const iso = text.match(/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
  if (iso) {
    const d = new Date(text.includes('T') || text.includes(' ') ? text : `${text}T00:00:00+07:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  // "Jumat, 12 Desember 2025 13:45 WIB" / "12 Desember 2025 | 13.45 WIB".
  const id = text.match(
    /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s*[|,]?\s*(?:pukul\s*)?(\d{1,2})[:.](\d{2}))?(?:\s*(WIB|WITA|WIT))?/i,
  );
  if (id && ID_MONTHS[id[2].toLowerCase()]) {
    const month = ID_MONTHS[id[2].toLowerCase()];
    const hour = id[4] !== undefined ? id[4].padStart(2, '0') : '00';
    const minute = id[5] !== undefined ? id[5] : '00';
    const offset = TZ_OFFSETS[(id[6] || 'WIB').toUpperCase()] || '+07:00';
    const d = new Date(
      `${id[3]}-${String(month).padStart(2, '0')}-${id[1].padStart(2, '0')}T${hour}:${minute}:00${offset}`,
    );
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return parseIndonesianDate(text);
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

const DATE_TEXT_RE =
  /\b\d{1,2}\s+(?:Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}(?:\s*[|,]?\s*\d{1,2}[:.]\d{2}(?:\s*(?:WIB|WITA|WIT))?)?/i;

export function parseMuiListing(html, base = BASE) {
  const $ = cheerio.load(html || '');
  const items = [];
  const seen = new Set();

  $('a[href*="/baca/khutbah/"]').each((_, el) => {
    const anchor = $(el);
    const href = anchor.attr('href');
    if (!href || !isAllowedMuiUrl(href, base)) return;
    const url = normalizeUrl(href, base);
    if (!url || seen.has(url)) return;

    const card = cardFor($, anchor);
    const heading = firstText($, anchor, ['h1', 'h2', 'h3', 'h4']) ||
      firstText($, card, ['h1 a', 'h2 a', 'h3 a', 'h1', 'h2', 'h3']);
    const title = normalizeTitle(heading || anchor.text());
    if (!isFridayKhutbahMui(title)) return;

    const dateText =
      card.find('time[datetime]').first().attr('datetime') ||
      firstText($, card, ['time', '.date', '.entry-date', '.post-date']) ||
      normalizeText(card.text()).match(DATE_TEXT_RE)?.[0] ||
      null;
    const img = card.find('img').first();
    const imageRaw = img.attr('src') || img.attr('data-src') || null;
    const excerpt = firstText($, card, ['.entry-summary p', '.excerpt p', '.excerpt', 'p']);

    seen.add(url);
    items.push({
      url,
      title,
      dateText,
      published_at: parseMuiDate(dateText),
      category: 'Khutbah',
      imageUrl: imageRaw ? normalizeUrl(imageRaw, base) : null,
      description:
        excerpt && excerpt !== title && !DATE_TEXT_RE.test(excerpt)
          ? excerpt.slice(0, 400)
          : null,
      source_id: 'mui',
      source: 'MUI',
    });
  });

  // Pagination MUI memakai query ?per_page=20&page=N; pertahankan query-nya
  // (normalizeUrl membuang query, jadi jangan dipakai di sini).
  let nextPage = null;
  $('a[href*="page="]').each((_, el) => {
    if (nextPage) return;
    const rel = ($(el).attr('rel') || '').toLowerCase();
    const text = normalizeText($(el).text()).toLowerCase();
    if (!rel.split(/\s+/).includes('next') && !/next|berikut|selanjutnya|›|»/.test(text)) return;
    try {
      const abs = new URL($(el).attr('href'), base);
      if (abs.hostname.toLowerCase().endsWith('mui.or.id') && /[?&]page=\d+/.test(abs.search)) {
        nextPage = abs.toString();
      }
    } catch { /* abaikan href rusak */ }
  });

  return { items, nextPage };
}

/**
 * Bersihkan baris penulis MUI: "Oleh: <nama>, <jabatan MUI ...>" menjadi
 * nama saja. Gelar setelah koma yang tidak menyebut MUI dipertahankan.
 */
export function cleanMuiAuthor(raw) {
  let text = normalizeText(raw || '').replace(/^(penulis|oleh)\s*:\s*/i, '');
  if (!text) return null;
  const muiJabatan = text.match(/^(.*?),\s*[^,]*\bMUI\b.*$/i);
  if (muiJabatan && muiJabatan[1].trim().length >= 2) text = muiJabatan[1].trim();
  return text.length < 160 ? text : null;
}

function extractAuthor($) {
  const meta = $('meta[name="author"]').attr('content');
  if (meta && normalizeText(meta) && !/^mui/i.test(normalizeText(meta))) {
    return cleanMuiAuthor(meta);
  }
  const candidates = [
    $('.author a').first().text(),
    $('[rel="author"]').first().text(),
    $('.byline').first().text(),
    $('.entry-author').first().text(),
  ];
  for (const candidate of candidates) {
    const author = cleanMuiAuthor(candidate);
    if (author && !/^https?:\/\//i.test(author)) return author;
  }
  const bodyText = normalizeText($('article, main, .entry-content').first().text()).slice(0, 4000);
  const match = bodyText.match(/\b(?:Penulis|Oleh)\s*:\s*([^\n|]{2,160})/i);
  return match ? cleanMuiAuthor(match[1]) : null;
}

/**
 * Ekstrak badan artikel (hanya dipanggil saat opt-in isi penuh aktif).
 * Membuang navigasi/share/related/byline dan mempertahankan paragraf +
 * teks Arab; penanda "Khutbah I"/"Khutbah II" dipisah cleaner existing.
 * @returns {{ content: string|null, khutbah_1: string|null, khutbah_2: string|null }}
 */
export function extractMuiBody($) {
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
        'h1, .byline, .entry-meta, .post-meta, time, ' +
        '.entry-footer, .post-tags, ' +
        '.share, .sharedaddy, .social, .social-share, .related, ' +
        '[class*="share"], [id*="share"], [class*="related"], [id*="related"]',
    )
    .remove();

  const { blocks, text } = cleanHtmlBody($.html($clone));
  // Buang baris penulis/tanggal/kategori di awal badan (sudah tampil
  // sebagai atribusi dan metadata).
  const kept = blocks.filter((block, i) => {
    if (i >= 4) return true;
    if (/^(penulis|oleh)\s*:/i.test(block.text)) return false;
    if (/^khutbah$/i.test(block.text)) return false;
    if (DATE_TEXT_RE.test(block.text) && block.text.length < 80) return false;
    return true;
  });
  const { khutbah1, khutbah2, full } = splitKhutbahSections(kept);
  const content = (kept.length === blocks.length ? text : full) || null;
  return {
    content,
    // Tanpa penanda Khutbah I/II: seluruh badan sebagai khutbah_1.
    khutbah_1: khutbah1 || (!khutbah2 ? content : null),
    khutbah_2: khutbah2,
  };
}

export function parseMuiArticle(html, url, base = BASE, options = {}) {
  // Toleransi pemanggilan parse(html, url, { fullContent: true }).
  if (base && typeof base === 'object') {
    options = base;
    base = BASE;
  }
  const fullContent = options?.fullContent === true;
  const $ = cheerio.load(html || '');
  const canonicalRaw = normalizeUrl($('link[rel="canonical"]').attr('href') || url, base) || url;
  const canonical = isAllowedMuiUrl(canonicalRaw, base)
    ? canonicalRaw
    : normalizeUrl(url, base) || url;

  const title = normalizeTitle(
    $('h1').first().text() ||
      $('meta[property="og:title"]').attr('content') ||
      '',
  ).replace(/\s*[|–-]\s*(MUI|Majelis Ulama Indonesia)\s*$/i, '');

  const description = normalizeText(
    $('meta[name="description"]').attr('content') ||
      $('meta[property="og:description"]').attr('content') ||
      '',
  ) || null;

  const publishedAt =
    parseMuiDate($('meta[property="article:published_time"]').attr('content')) ||
    parseMuiDate($('meta[name="date"]').attr('content')) ||
    parseMuiDate($('time[datetime]').first().attr('datetime')) ||
    parseMuiDate(firstText($, $.root(), ['time', '.entry-date', '.post-date', '.date'])) ||
    parseMuiDate(normalizeText($('article, main').first().text()).slice(0, 3000).match(DATE_TEXT_RE)?.[0]);

  const paragraphs = [];
  $('.entry-content p, article p, main p').each((_, el) => {
    if (paragraphs.join(' ').length >= 400) return;
    const text = normalizeText($(el).text());
    if (
      text &&
      text.length >= 40 &&
      !/^(penulis|oleh)\s*:/i.test(text) &&
      !/^khutbah\s+(i|ii|1|2|pertama|kedua)\b/i.test(text)
    ) {
      paragraphs.push(text);
    }
  });
  const snippet = (description || paragraphs.join(' ')).slice(0, 400).trim() || null;
  const imageUrl = normalizeText($('meta[property="og:image"]').attr('content') || '') || null;
  const slug = new URL(canonical).pathname.split('/').filter(Boolean).pop() || null;
  const body = fullContent
    ? extractMuiBody($)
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
    category: 'Khutbah',
    // Bawaan metadata-only: isi penuh hanya bila opt-in pemilik bot aktif.
    content: body.content,
    khutbah_1: body.khutbah_1,
    khutbah_2: body.khutbah_2,
    image_url: imageUrl,
    source: 'MUI',
    source_id: 'mui',
    content_policy: fullContent && body.content ? 'full_text_allowed' : 'metadata_only',
  };
}

export function createMuiScraper({ fetchClient, config, logger, source } = {}) {
  const def = source ||
    config?.scraper?.sources?.find((item) => item.id === 'mui') ||
    SOURCE_BY_ID.mui;
  const base = def.baseUrl || BASE;
  const listPath = def.listPath || '/info-khutbah';

  async function discover({ maxPages = 1 } = {}) {
    const found = new Map();
    for (let page = 1; page <= maxPages; page++) {
      // Arsip MUI berpaginasi lewat query; bangun URL-nya langsung karena
      // normalizeUrl membuang query string.
      const pageUrl = `${base}${listPath}?per_page=20&page=${page}`;
      const html = await fetchClient.getText(pageUrl);
      const { items } = parseMuiListing(html, base);
      for (const item of items) found.set(item.url, item);
      logger?.debug('[SCRAPER:mui] listing dipindai', { page: pageUrl, items: items.length });
      if (items.length === 0) break;
    }
    return [...found.values()];
  }

  async function fetchArticle(url) {
    const html = await fetchClient.getText(url);
    // Isi penuh hanya bila kebijakan efektif sumber ini full_text_allowed
    // (opt-in eksplisit FULL_CONTENT_SOURCES di config).
    const fullContent =
      def.contentPolicy === 'full_text_allowed' ||
      (config?.content?.fullContentSources || []).includes('mui');
    return parseMuiArticle(html, url, base, { fullContent });
  }

  return {
    id: 'mui',
    name: 'MUI',
    source: def,
    base,
    baseUrl: base,
    listPath,
    discover,
    fetchArticle,
    isAllowedUrl: (url) => isAllowedMuiUrl(url, base),
  };
}
