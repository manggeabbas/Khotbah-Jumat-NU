/**
 * Definisi inline keyboard. Mengembalikan objek biasa (reply_markup) agar
 * tidak bergantung pada instance Telegraf dan mudah dites.
 *
 * Callback menu sumber:
 * - `src:<id|all>`          buka submenu sumber
 * - `srcsearch:<id|all>`    mulai pencarian terfilter sumber
 * - `srclatest:<id|all>:<p>` daftar terbaru terfilter sumber + halaman
 * Callback lama `menu:search`/`menu:latest` tetap ditangani createBot
 * sebagai Semua Sumber.
 */
import { ALL_SOURCES_ID, ALL_SOURCES_NAME } from '../sourceSelection.js';

/**
 * Label tombol daftar: buang awalan "Khutbah Jumat:" yang redundan dengan
 * judul menu, supaya lebih banyak judul muat dalam satu baris tombol
 * (Telegram hanya menampilkan satu baris teks per tombol).
 */
function buttonLabel(item, i) {
  const title = (item.title || '').trim().replace(/^Khutbah Jumat:\s*/, '');
  return `${i + 1}. ${title}`;
}

const sourceIdOf = (selection) => selection?.id || ALL_SOURCES_ID;

/**
 * Menu utama = pemilih sumber. Tombol sumber dibangun dinamis dari sumber
 * aktif; "Semua Sumber" hanya tampil bila lebih dari satu sumber aktif.
 * Bila hanya satu sumber aktif, tombol sumber itu tetap ditampilkan agar
 * pengguna tetap melihat dari mana materinya berasal (konsisten, dan
 * submenu-nya sama seperti sumber lain).
 */
export function mainMenuKeyboard({ isAdmin = false, sources = [] } = {}) {
  const rows = [];
  if (sources.length > 1) {
    rows.push([{ text: `🌐 ${ALL_SOURCES_NAME}`, callback_data: `src:${ALL_SOURCES_ID}` }]);
  }
  for (let i = 0; i < sources.length; i += 2) {
    rows.push(
      sources.slice(i, i + 2).map((source) => ({
        text: `${source.emoji || '📚'} ${source.name}`,
        callback_data: `src:${source.id}`,
      })),
    );
  }
  rows.push([
    { text: '🔖 Favorit', callback_data: 'menu:fav' },
    { text: '📚 Riwayat', callback_data: 'menu:history' },
  ]);
  rows.push([{ text: 'ℹ️ Tentang Bot', callback_data: 'menu:about' }]);
  if (isAdmin) rows.push([{ text: '⚙️ Admin', callback_data: 'menu:admin' }]);
  return { inline_keyboard: rows };
}

/** Submenu satu sumber (atau Semua Sumber). */
export function sourceMenuKeyboard(selection) {
  const id = sourceIdOf(selection);
  const isAll = !selection || selection.isAll;
  return {
    inline_keyboard: [
      [{ text: isAll ? '🔎 Cari Khutbah' : `🔎 Cari di ${selection.name}`, callback_data: `srcsearch:${id}` }],
      [
        {
          text: isAll ? '🆕 Khutbah Terbaru' : `🆕 Terbaru dari ${selection.name}`,
          callback_data: `srclatest:${id}:0`,
        },
      ],
      [{ text: '⬅️ Ganti Sumber', callback_data: 'menu:main' }],
    ],
  };
}

export function searchPromptKeyboard(selection = null) {
  return {
    inline_keyboard: [
      [
        { text: '⬅️ Kembali', callback_data: `src:${sourceIdOf(selection)}` },
        { text: '🏠 Menu Utama', callback_data: 'menu:main' },
      ],
    ],
  };
}

export function searchResultsKeyboard({ items, page, hasMore, selection = null }) {
  // Satu tombol per baris berisi nomor + judul, jadi pengguna menekan judulnya langsung.
  const rows = items.map((item, i) => [
    { text: buttonLabel(item, i), callback_data: `art:${item.id}` },
  ]);
  if (hasMore) rows.push([{ text: '➡️ Halaman Berikutnya', callback_data: `srch:page:${page + 1}` }]);
  if (page > 0) rows.push([{ text: '⬅️ Halaman Sebelumnya', callback_data: `srch:page:${page - 1}` }]);
  rows.push([
    { text: '🔎 Cari Tema Lain', callback_data: `srcsearch:${sourceIdOf(selection)}` },
    { text: '⬅️ Ganti Sumber', callback_data: 'menu:main' },
  ]);
  rows.push([{ text: '🏠 Menu Utama', callback_data: 'menu:main' }]);
  return { inline_keyboard: rows };
}

export function articleActionsKeyboard({ articleId, canExportPdf, isFavorite = false, selection = null }) {
  const id = sourceIdOf(selection);
  const rows = [[{ text: '⬅️ Kembali', callback_data: 'art:back' }]];
  const actions = [];
  if (canExportPdf) actions.push({ text: '📄 Ekspor PDF', callback_data: `pdf:${articleId}` });
  actions.push(
    isFavorite
      ? { text: '🗑️ Hapus Favorit', callback_data: `fav:del:${articleId}` }
      : { text: '⭐ Favorit', callback_data: `fav:add:${articleId}` },
  );
  rows.push(actions);
  rows.push([
    { text: '🔄 Khutbah Lain', callback_data: `srclatest:${id}:0` },
    { text: '🔎 Cari Tema Baru', callback_data: `srcsearch:${id}` },
  ]);
  rows.push([{ text: '🏠 Menu Utama', callback_data: 'menu:main' }]);
  return { inline_keyboard: rows };
}

export function listKeyboard({
  items,
  page,
  hasMore,
  itemCallback = (item) => `art:${item.id}`,
  pageCallback = (p) => `list:page:${p}`,
  backButtons = null,
}) {
  const rows = items.map((item, i) => [
    { text: buttonLabel(item, i), callback_data: itemCallback(item) },
  ]);
  if (hasMore) rows.push([{ text: '➡️ Halaman Berikutnya', callback_data: pageCallback(page + 1) }]);
  if (page > 0) rows.push([{ text: '⬅️ Halaman Sebelumnya', callback_data: pageCallback(page - 1) }]);
  rows.push(
    backButtons || [{ text: '🏠 Menu Utama', callback_data: 'menu:main' }],
  );
  return { inline_keyboard: rows };
}

export function adminKeyboard() {
  return {
    inline_keyboard: [
      [{ text: '📊 Status', callback_data: 'admin:status' }],
      [{ text: '📈 Statistik', callback_data: 'admin:stats' }],
      [{ text: '🔄 Sinkronisasi Sekarang', callback_data: 'admin:sync' }],
      [{ text: '📰 Artikel Terbaru', callback_data: 'admin:articles' }],
      [{ text: '👥 Pengguna', callback_data: 'admin:users' }],
      [{ text: '📋 Log Sinkronisasi', callback_data: 'admin:syncs' }],
      [{ text: '📋 Error Log', callback_data: 'admin:errors' }],
      [{ text: '🏠 Menu Utama', callback_data: 'menu:main' }],
    ],
  };
}

export function backToMenuKeyboard() {
  return { inline_keyboard: [[{ text: '🏠 Menu Utama', callback_data: 'menu:main' }]] };
}
