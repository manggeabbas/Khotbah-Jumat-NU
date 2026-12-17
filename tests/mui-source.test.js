import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import {
  cleanMuiAuthor,
  createMuiScraper,
  isAllowedMuiUrl,
  isFridayKhutbahMui,
  parseMuiArticle,
  parseMuiDate,
  parseMuiListing,
} from '../src/scraper/mui.js';
import { buildArticleRecord, createSyncService } from '../src/scraper/sync.js';
import { createMemoryStore } from '../src/database/memoryStore.js';
import { createRepositories } from '../src/database/repositories.js';
import { mainMenuKeyboard } from '../src/bot/keyboards/keyboards.js';
import { enabledSources, resolveSourceSelection } from '../src/bot/sourceSelection.js';
import { aboutText, canShowFullContent, sourceLabel } from '../src/bot/messages.js';

const listingHtml = readFileSync(new URL('./fixtures/mui-listing.html', import.meta.url), 'utf8');
const articleHtml = readFileSync(new URL('./fixtures/mui-article.html', import.meta.url), 'utf8');
const articleUrl = 'https://mui.or.id/baca/khutbah/khutbah-jumat-menjaga-lisan-fixture';

test('config: MUI aktif secara bawaan, metadata-only, bisa dimatikan', () => {
  const cfg = loadConfig({});
  assert.deepEqual(
    cfg.scraper.enabledSources.map((s) => s.id),
    ['nuonline', 'muhammadiyah', 'mui'],
  );
  const mui = cfg.scraper.sources.find((s) => s.id === 'mui');
  assert.equal(mui.name, 'MUI');
  assert.equal(mui.emoji, '🟡');
  assert.equal(mui.baseUrl, 'https://mui.or.id');
  assert.equal(mui.listPath, '/info-khutbah');
  assert.equal(mui.contentPolicy, 'metadata_only');
  assert.equal(mui.requestDelayMs, 3000);
  assert.equal(mui.maxListingPages, 2);
  assert.equal(mui.maxArticles, 20);

  const tanpaMui = loadConfig({ SOURCES_ENABLED: 'nuonline,muhammadiyah' });
  assert.deepEqual(
    tanpaMui.scraper.enabledSources.map((s) => s.id),
    ['nuonline', 'muhammadiyah'],
  );
});

test('config: saklar lama tidak membuka MUI, opt-in eksplisit membuka', () => {
  const legacy = loadConfig({ FULL_CONTENT_ENABLED: 'true' });
  assert.equal(legacy.scraper.sources.find((s) => s.id === 'mui').contentPolicy, 'metadata_only');
  assert.deepEqual(legacy.content.fullContentSources, ['nuonline']);

  const optIn = loadConfig({ FULL_CONTENT_SOURCES: 'nuonline,muhammadiyah,mui' });
  assert.equal(optIn.scraper.sources.find((s) => s.id === 'mui').contentPolicy, 'full_text_allowed');
  assert.deepEqual(optIn.content.fullContentSources, ['nuonline', 'muhammadiyah', 'mui']);
});

test('MUI listing: hanya khutbah Jumat (termasuk typo Khubah), pagination query utuh', () => {
  const { items, nextPage } = parseMuiListing(listingHtml);
  assert.equal(items.length, 2);
  assert.match(items[0].title, /Menjaga Lisan/);
  assert.match(items[1].title, /Khubah Jumat: Sabar/);
  assert.equal(items[0].source_id, 'mui');
  assert.equal(items[0].source, 'MUI');
  assert.equal(items[0].category, 'Khutbah');
  // 12 Des 2025 13:45 WIB = 06:45 UTC.
  assert.equal(items[0].published_at, '2025-12-12T06:45:00.000Z');
  assert.equal(nextPage, 'https://mui.or.id/info-khutbah?per_page=20&page=2');

  assert.equal(isFridayKhutbahMui('Khutbah Jumat: Sabar'), true);
  assert.equal(isFridayKhutbahMui("Khubah Jum'at: Sabar"), true);
  assert.equal(isFridayKhutbahMui('Khutbah Idul Fitri: Fitrah'), false);
  assert.equal(isFridayKhutbahMui('Khutbah Iduladha: Ibrahim'), false);
  assert.equal(isFridayKhutbahMui('Khutbah Gerhana Bulan'), false);
  assert.equal(isFridayKhutbahMui('Khutbah Nikah: Sakinah'), false);
  assert.equal(isFridayKhutbahMui('Keutamaan Sedekah di Hari Jumat'), false);
  assert.equal(isFridayKhutbahMui(''), false);

  assert.equal(isAllowedMuiUrl(articleUrl), true);
  assert.equal(isAllowedMuiUrl('https://www.mui.or.id/baca/khutbah/slug-fixture'), true);
  assert.equal(isAllowedMuiUrl('https://mui.or.id/baca/berita/slug-fixture'), false);
  assert.equal(isAllowedMuiUrl('https://mui.or.id/info-khutbah'), false);
  assert.equal(isAllowedMuiUrl('https://contoh.or.id/baca/khutbah/slug-fixture'), false);
});

test('MUI tanggal: Indonesia + jam WIB/WITA dan ISO', () => {
  assert.equal(parseMuiDate('Jumat, 12 Desember 2025 13:45 WIB'), '2025-12-12T06:45:00.000Z');
  assert.equal(parseMuiDate('12 Desember 2025 | 13.45 WITA'), '2025-12-12T05:45:00.000Z');
  assert.equal(parseMuiDate('2025-12-12T13:45:00+07:00'), '2025-12-12T06:45:00.000Z');
  assert.equal(parseMuiDate('bukan tanggal'), null);
});

test('MUI article: metadata lengkap, penulis bersih, isi tidak dikembalikan', () => {
  const parsed = parseMuiArticle(articleHtml, articleUrl);
  assert.equal(parsed.title, 'Khutbah Jumat: Menjaga Lisan di Era Digital');
  assert.equal(parsed.author, 'Dr. H. Penulis Fixture, M.Ag');
  assert.equal(cleanMuiAuthor('Oleh: Nama Contoh, Ketua MUI Kota Tangerang'), 'Nama Contoh');
  assert.equal(parsed.category, 'Khutbah');
  assert.equal(parsed.published_at, '2025-12-12T06:45:00.000Z');
  assert.match(parsed.snippet, /menjaga lisan/i);
  assert.ok(parsed.snippet.length <= 400);
  assert.match(parsed.image_url, /fixture-lisan/);
  assert.equal(parsed.canonical_url, articleUrl);
  assert.equal(parsed.external_id, 'khutbah-jumat-menjaga-lisan-fixture');
  assert.equal(parsed.content, null);
  assert.equal(parsed.khutbah_1, null);
  assert.equal(parsed.khutbah_2, null);
  assert.equal(parsed.content_policy, 'metadata_only');
});

test('MUI article opt-in: Khutbah I/II terpisah, Arab utuh, sampah dibuang', () => {
  const parsed = parseMuiArticle(articleHtml, articleUrl, { fullContent: true });
  assert.equal(parsed.content_policy, 'full_text_allowed');
  assert.match(parsed.khutbah_1, /khutbah pertama tentang menjaga lisan/);
  assert.match(parsed.khutbah_1, /وَقُلْ لِعِبَادِي/);
  assert.match(parsed.khutbah_2, /khutbah kedua/);
  assert.doesNotMatch(parsed.content, /Bagikan artikel|Artikel terkait|Menu navigasi|Sidebar|Oleh:/);
  assert.doesNotMatch(parsed.khutbah_1, /khutbah kedua/);
});

test('buildArticleRecord MUI: bawaan metadata-only, opt-in isi penuh', () => {
  const parsed = parseMuiArticle(articleHtml, articleUrl, { fullContent: true });

  const cfgDefault = loadConfig({});
  const muiDefault = cfgDefault.scraper.sources.find((s) => s.id === 'mui');
  const recordDefault = buildArticleRecord(parsed, cfgDefault, muiDefault);
  assert.equal(recordDefault.status, 'active');
  assert.equal(recordDefault.source_id, 'mui');
  assert.equal(recordDefault.source, 'MUI');
  assert.equal(recordDefault.content_policy, 'metadata_only');
  assert.equal(recordDefault.content, null);
  assert.equal(recordDefault.khutbah_1, null);
  assert.ok(recordDefault.snippet.length <= 400);
  assert.equal(canShowFullContent({ ...recordDefault, content: 'isi' }, cfgDefault.content), false);

  const cfgOptIn = loadConfig({ FULL_CONTENT_SOURCES: 'mui' });
  const muiOptIn = cfgOptIn.scraper.sources.find((s) => s.id === 'mui');
  const recordFull = buildArticleRecord(parsed, cfgOptIn, muiOptIn);
  assert.equal(recordFull.content_policy, 'full_text_allowed');
  assert.match(recordFull.khutbah_1, /menjaga lisan/);
  assert.match(recordFull.khutbah_2, /khutbah kedua/);
  assert.equal(canShowFullContent(recordFull, cfgOptIn.content), true);
});

test('menu sumber: tiga sumber tampil, MUI bisa dipilih dan dimatikan', () => {
  const cfg = loadConfig({});
  const kb = mainMenuKeyboard({ sources: enabledSources(cfg) });
  const flat = kb.inline_keyboard.flat();
  assert.deepEqual(
    flat.map((b) => b.callback_data),
    ['src:all', 'src:nuonline', 'src:muhammadiyah', 'src:mui', 'menu:fav', 'menu:history', 'menu:about'],
  );
  assert.match(flat[3].text, /🟡 MUI/);
  assert.equal(resolveSourceSelection(cfg, 'mui').name, 'MUI');
  assert.equal(
    resolveSourceSelection(loadConfig({ SOURCES_ENABLED: 'nuonline' }), 'mui').id,
    'all',
  );
  assert.equal(sourceLabel({ source_id: 'mui' }), 'MUI');
  assert.match(aboutText({ sources: cfg.scraper.enabledSources }), /NU Online, Muhammadiyah, MUI/);
});

function muiSyncSetup(repos, env) {
  const config = loadConfig(env);
  const source = config.scraper.sources.find((s) => s.id === 'mui');
  const fetchClient = {
    async getText(url) {
      if (url.includes('/info-khutbah')) {
        return url.includes('page=1') ? listingHtml : '<html><body></body></html>';
      }
      // Artikel kedua (typo) memakai fixture yang sama dengan canonical sendiri.
      return articleHtml.replaceAll(
        'khutbah-jumat-menjaga-lisan-fixture',
        url.split('/').filter(Boolean).pop(),
      );
    },
  };
  const scraper = createMuiScraper({ fetchClient, config, source });
  const adapters = [{
    source,
    scraper,
    robots: { async allowed() { return true; } },
    maxListingPages: 2,
    maxArticles: 20,
  }];
  return createSyncService({ repos, config, adapters });
}

test('sync MUI: ulang tanpa duplikat, opt-in mengisi, opt-out membersihkan', async () => {
  const repos = createRepositories(createMemoryStore());

  const first = await muiSyncSetup(repos, {}).run({ trigger: 'test', sourceId: 'mui' });
  assert.equal(first.status, 'success');
  assert.equal(first.stats.inserted, 2);
  assert.equal(await repos.articles.count(), 2);
  let saved = await repos.articles.latest({ limit: 8, offset: 0, sourceId: 'mui' });
  assert.equal(saved.length, 2);
  assert.ok(saved.every((a) => a.content === null && a.content_policy === 'metadata_only'));

  const second = await muiSyncSetup(repos, {}).run({ trigger: 'test', sourceId: 'mui' });
  assert.equal(second.stats.inserted, 0);
  assert.equal(await repos.articles.count(), 2);

  const optIn = await muiSyncSetup(repos, { FULL_CONTENT_SOURCES: 'mui' })
    .run({ trigger: 'test', sourceId: 'mui' });
  assert.equal(optIn.status, 'success');
  assert.equal(await repos.articles.count(), 2);
  saved = await repos.articles.latest({ limit: 8, offset: 0, sourceId: 'mui' });
  assert.ok(saved.every((a) => a.content && a.khutbah_1 && a.khutbah_2));
  assert.ok(saved.every((a) => a.content_policy === 'full_text_allowed'));

  const optOut = await muiSyncSetup(repos, {}).run({ trigger: 'test', sourceId: 'mui' });
  assert.equal(optOut.status, 'success');
  saved = await repos.articles.latest({ limit: 8, offset: 0, sourceId: 'mui' });
  assert.ok(saved.every((a) => a.content === null && a.khutbah_1 === null));
  assert.ok(saved.every((a) => a.content_policy === 'metadata_only'));

  const logs = await repos.syncLogs.list({ limit: 10, offset: 0 });
  assert.ok(logs.every((log) => log.source_id === 'mui'));
});
