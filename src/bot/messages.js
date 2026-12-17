/**
 * Pembentuk teks pesan Telegram (pure functions, mudah dites).
 */
import { SOURCE_BY_ID, SOURCE_REGISTRY } from '../scraper/sources.js';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export function formatDate(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  // Tanggal sumber Indonesia; tampilkan menurut WIB agar tengah malam WIB
  // tidak bergeser menjadi hari sebelumnya dalam UTC.
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(d);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return `${get('day')} ${MONTHS_ID[get('month') - 1]} ${get('year')}`;
}

export function welcomeText() {
  return (
    '🕌 BOT KHUTBAH JUMAT\n\n' +
    "Assalamu'alaikum.\n\n" +
    'Saya dapat membantu Anda mencari materi\n' +
    'khutbah Jumat berdasarkan tema.\n\n' +
    'Pilih sumber materi:'
  );
}

export function sourceMenuText(selection) {
  const name = selection?.name || 'Semua Sumber';
  const scope = selection?.isAll
    ? 'Mencari dan menampilkan khutbah dari semua sumber aktif.'
    : `Mencari dan menampilkan khutbah dari ${name} saja.`;
  return `📚 Sumber: ${name}\n\n${scope}\n\nSilakan pilih menu:`;
}

export function helpText() {
  return (
    '🕌 BANTUAN\n\n' +
    '/start — pilih sumber & menu utama\n' +
    '/menu — tampilkan menu sumber\n' +
    '/latest — khutbah terbaru dari semua sumber\n' +
    '/search — cari khutbah dari semua sumber\n' +
    '/help — bantuan ini\n\n' +
    'Untuk mencari dari satu sumber saja, pilih\n' +
    'sumbernya di menu utama, lalu tekan\n' +
    '🔎 Cari di sumber tersebut dan ketik temanya.\n\n' +
    'Favorit dan Riwayat berisi campuran semua\n' +
    'sumber; label sumber tampil di tiap khutbah.'
  );
}

export function unknownCommandText() {
  return (
    '⚠️ Maaf, perintah tidak dikenal.\n\n' +
    'Ketik /help untuk daftar perintah, atau gunakan menu di bawah ini.'
  );
}

export function sourceLabel(article) {
  return article?.source || SOURCE_BY_ID[article?.source_id]?.name || 'NU Online';
}

function listItem(item, index) {
  return `${index + 1}. ${item.title} — ${sourceLabel(item)}`;
}

export function aboutText({ fullContentEnabled = false, sources = null } = {}) {
  const names = (sources || [])
    .filter((source) => source.enabled !== false)
    .map((source) => source.name || source)
    .filter(Boolean);
  const sourceText = names.length > 0
    ? names.join(', ')
    : SOURCE_REGISTRY.filter((source) => source.enabled).map((source) => source.name).join(', ');
  let base =
    '🕌 BOT KHUTBAH JUMAT\n\n' +
    'Bot ini membantu mencari dan membaca\n' +
    'materi khutbah Jumat berdasarkan tema.\n\n' +
    `Sumber materi:\n${sourceText}\n\n` +
    'Bot tidak mengubah substansi materi sumber.\n\n' +
    'Untuk artikel lengkap dan informasi terbaru,\n' +
    'silakan merujuk ke sumber asli.';
  base +=
    '\n\nPilih sumber di menu utama untuk mencari dari satu sumber saja, ' +
    'atau Semua Sumber untuk lintas sumber. Favorit dan Riwayat tetap ' +
    'campuran semua sumber.';
  const fullNames = (sources || [])
    .filter((source) => source.enabled !== false && source.contentPolicy === 'full_text_allowed')
    .map((source) => source.name || source)
    .filter(Boolean);
  if (fullNames.length > 0) {
    base +=
      `\n\nℹ️ Isi penuh ditampilkan untuk: ${fullNames.join(', ')} ` +
      '(opt-in pemilik bot), selalu dengan penulis, sumber, dan tautan asli.';
  }
  base +=
    '\n\nℹ️ Sumber metadata-only ditampilkan sebagai metadata dan cuplikan, ' +
    'serta ditautkan ke artikel aslinya.';
  return base;
}

export function searchPromptText(selection = null) {
  const scope = selection && !selection.isAll ? ` di ${selection.name}` : '';
  return (
    `🔎 CARI KHUTBAH${scope ? ` — ${selection.name.toUpperCase()}` : ''}\n\n` +
    `Ketik tema atau kata kunci khutbah${scope}\n` +
    'yang ingin Anda cari.\n\n' +
    'Contoh:\n' +
    '• sabar\n• kematian\n• keluarga\n• rezeki\n• akhlak\n• shalat\n• sedekah'
  );
}

export function formatSearchResults({ query, items, total, page, pageSize, selection = null }) {
  const sourceName = selection?.name || 'Semua Sumber';
  const lines = [
    `🔎 HASIL PENCARIAN — ${sourceName.toUpperCase()}`,
    '',
    `Tema: ${query}`,
    `Sumber: ${sourceName}`,
    '',
    `Ditemukan ${total} materi khutbah.`,
    '',
  ];
  items.forEach((item, i) => lines.push(listItem(item, i)));
  lines.push('', 'Silakan tekan judul di bawah:');
  const start = page * pageSize + 1;
  const end = Math.min((page + 1) * pageSize, total);
  if (total > pageSize) lines.push('', `Menampilkan ${start}–${end} dari ${total}.`);
  return lines.join('\n');
}

export function noResultsText(query, selection = null) {
  const scope = selection && !selection.isAll ? ` di ${selection.name}` : '';
  return (
    `⚠️ Tidak ada materi yang cocok untuk "${query}"${scope}.\n\n` +
    'Silakan coba kata kunci lain' +
    (scope ? ' atau ganti sumber.' : '.')
  );
}

export function formatArticleHeader(article) {
  const lines = ['🕌 KHUTBAH JUMAT', '', 'Judul:', article.title || '-', ''];
  if (article.author) lines.push(`✍️ Penulis:`, article.author, '');
  lines.push('📅 Tanggal:', formatDate(article.published_at), '', '━━━━━━━━━━━━━━━━━━');
  return lines.join('\n');
}

/**
 * Body artikel. Mode aman -> cuplikan + tautan sumber, bukan isi penuh.
 */
export function canShowFullContent(article, { fullContentEnabled = false, fullContentSources = null } = {}) {
  if (!article?.content) return false;
  if (article.content_policy === 'metadata_only' || article.content_policy === 'disabled') return false;
  const sourceId = article.source_id || 'nuonline';
  if (Array.isArray(fullContentSources)) {
    // Konfigurasi produksi: kebijakan artikel + sumber masih diizinkan saat ini.
    return article.content_policy === 'full_text_allowed' && fullContentSources.includes(sourceId);
  }
  if (article.content_policy === 'full_text_allowed') {
    // Konfigurasi/test lama tanpa daftar sumber: saklar legacy hanya NU.
    return Boolean(fullContentEnabled && sourceId === 'nuonline');
  }
  // Artikel lama sebelum kolom content_policy: saklar legacy hanya untuk NU.
  return Boolean(fullContentEnabled && sourceId === 'nuonline');
}

export function formatArticleBody(article, { fullContentEnabled = false, fullContentSources = null } = {}) {
  if (canShowFullContent(article, { fullContentEnabled, fullContentSources })) {
    return article.content;
  }
  const snippet = article.snippet || article.description || '';
  const note =
    'ℹ️ Bot menampilkan cuplikan. Untuk naskah lengkap, ' +
    `silakan buka artikel asli di ${sourceLabel(article)}.`;
  return [snippet, '', note].join('\n');
}

export function formatArticleFooter(article) {
  return ['━━━━━━━━━━━━━━━━━━', '', '📚 Sumber:', sourceLabel(article), '', '🔗 Artikel asli:', article.url || '-'].join('\n');
}

export function articleActionsPrompt(article = null) {
  return ['━━━━━━━━━━━━━━━━━━', '', `📚 Sumber: ${sourceLabel(article)}`, '', 'Pilih tindakan:'].join('\n');
}

export function formatLatestList({ items, page, total, selection = null }) {
  const sourceName = selection?.name || 'Semua Sumber';
  const lines = [`🆕 KHUTBAH TERBARU — ${sourceName.toUpperCase()}`, ''];
  items.forEach((item, i) => lines.push(listItem(item, i)));
  lines.push('', 'Silakan tekan judul di bawah:');
  return lines.join('\n');
}

export function formatFavoriteList({ items, page }) {
  if (items.length === 0) {
    return '🔖 FAVORIT\n\nBelum ada khutbah yang disimpan.\n\nSimpan khutbah dari menu artikel.';
  }
  const lines = ['🔖 FAVORIT', ''];
  items.forEach((item, i) => lines.push(listItem(item, i)));
  lines.push('', 'Silakan tekan judul di bawah:');
  return lines.join('\n');
}

export function formatHistoryList({ items, page }) {
  if (items.length === 0) {
    return '📚 RIWAYAT\n\nBelum ada riwayat khutbah yang dibuka.';
  }
  const lines = ['📚 RIWAYAT', ''];
  items.forEach((item, i) => lines.push(listItem(item, i)));
  lines.push('', 'Silakan tekan judul di bawah:');
  return lines.join('\n');
}

export function formatAdmin() {
  return (
    '⚙️ ADMIN\n\n' +
    '📊 Statistik\n' +
    '🔄 Sinkronisasi Sekarang\n' +
    '📰 Artikel Terbaru\n' +
    '👥 Pengguna\n' +
    '📋 Log Sinkronisasi\n' +
    '📋 Error Log'
  );
}

export function formatStats({ users, articles, favorites, history, searches, lastSync }) {
  const lines = [
    '📊 STATISTIK',
    '',
    `Users      : ${users}`,
    `Articles   : ${articles}`,
    `Favorites  : ${favorites}`,
    `History    : ${history}`,
    `Searches   : ${searches}`,
    '',
    `Last sync  : ${lastSync?.finished_at || lastSync?.started_at || '-'}`,
    `Sync status: ${lastSync?.status || '-'}`,
    `Sync source: ${lastSync?.source_id || '-'}`,
  ];
  return lines.join('\n');
}

export function formatSyncResult(result) {
  if (result.skipped) {
    return `ℹ️ Sinkronisasi dilewati: ${result.reason}.`;
  }
  const s = result.stats || {};
  const lines = [
    '✅ Sinkronisasi selesai.',
    '',
    `Ditemukan      : ${s.found ?? 0}`,
    `Artikel baru   : ${s.inserted ?? 0}`,
    `Diperbarui     : ${s.updated ?? 0}`,
    `Gagal diproses : ${s.failed ?? 0}`,
  ];
  for (const item of result.results || []) {
    lines.push(
      '',
      `${item.sourceId}: ${item.status || item.reason || '-'} ` +
        `(baru ${item.stats?.inserted ?? 0}, diperbarui ${item.stats?.updated ?? 0}, gagal ${item.stats?.failed ?? 0})`,
    );
  }
  return lines.join('\n');
}

export function privateModeText() {
  return (
    '🔒 Maaf, bot ini hanya untuk penggunaan pribadi pemiliknya.\n\n' +
    'Terima kasih sudah mampir.'
  );
}

export const ERRORS = Object.freeze({
  database: '⚠️ Sistem sedang mengalami gangguan.\nSilakan coba beberapa saat lagi.',
  notFound: '⚠️ Materi tidak dapat ditemukan.\n\nSilakan coba pencarian lain.',
  pdf: '⚠️ PDF gagal dibuat.\n\nSilakan coba kembali.',
  generic: '⚠️ Terjadi kesalahan. Silakan coba lagi.',
  notAdmin: '⛔ Anda tidak memiliki akses ke menu admin.',
  offline: '📶 Sumber sedang tidak dapat diakses. Artikel yang sudah tersimpan tetap dapat dibaca.',
});
