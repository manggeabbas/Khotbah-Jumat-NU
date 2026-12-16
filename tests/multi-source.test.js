import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/config.js';
import {
  isFridayKhutbah,
  parseMuhammadiyahArticle,
  parseMuhammadiyahListing,
} from '../src/scraper/muhammadiyah.js';
import { buildArticleRecord, createSyncService } from '../src/scraper/sync.js';
import { createMemoryStore } from '../src/database/memoryStore.js';
import { createRepositories } from '../src/database/repositories.js';
import { applySchema } from '../src/database/init.js';
import { aboutText, canShowFullContent, formatLatestList } from '../src/bot/messages.js';

const listingHtml = readFileSync(new URL('./fixtures/muhammadiyah-listing.html', import.meta.url), 'utf8');
const articleHtml = readFileSync(new URL('./fixtures/muhammadiyah-article.html', import.meta.url), 'utf8');
const articleUrl = 'https://muhammadiyah.or.id/2025/08/khutbah-jumat-menjaga-amanah-fixture/';

function syncConfig() {
  return {
    content: { fullContentEnabled: true, fullContentSources: ['nuonline'], snippetMaxLength: 400 },
    scraper: {
      maxListingPages: 2,
      maxArticles: 20,
      sources: loadConfig({ FULL_CONTENT_ENABLED: 'true' }).scraper.sources,
    },
  };
}

test('config: SOURCES_ENABLED default mengaktifkan NU Online + Muhammadiyah', () => {
  const cfg = loadConfig({});
  assert.deepEqual(cfg.scraper.enabledSources.map((s) => s.id), ['nuonline', 'muhammadiyah']);
  assert.equal(cfg.scraper.sources.find((s) => s.id === 'muhammadiyah').contentPolicy, 'metadata_only');
});

test('config: SOURCES_ENABLED eksplisit dan tidak dikenal', () => {
  const cfg = loadConfig({ SOURCES_ENABLED: 'muhammadiyah' });
  assert.deepEqual(cfg.scraper.enabledSources.map((s) => s.id), ['muhammadiyah']);
  assert.throws(() => loadConfig({ SOURCES_ENABLED: 'tidak-ada' }), /SOURCES_ENABLED tidak dikenal/);
});

test('config: FULL_CONTENT_ENABLED lama tidak membuka Muhammadiyah', () => {
  const cfg = loadConfig({
    FULL_CONTENT_ENABLED: 'true',
    FULL_CONTENT_SOURCES: 'nuonline,muhammadiyah',
  });
  assert.equal(cfg.scraper.sources.find((s) => s.id === 'nuonline').contentPolicy, 'full_text_allowed');
  assert.equal(cfg.scraper.sources.find((s) => s.id === 'muhammadiyah').contentPolicy, 'metadata_only');
  assert.deepEqual(cfg.content.fullContentSources, ['nuonline']);
});

test('Muhammadiyah listing: hanya khutbah Jumat, pagination terdeteksi', () => {
  const { items, nextPage } = parseMuhammadiyahListing(listingHtml);
  assert.equal(items.length, 2);
  assert.match(items[0].title, /Menjaga Amanah/);
  assert.equal(items[0].published_at, '2025-08-07T17:00:00.000Z');
  assert.equal(items[0].source_id, 'muhammadiyah');
  assert.equal(nextPage, 'https://muhammadiyah.or.id/tag/khutbah/page/2');
  assert.equal(isFridayKhutbah("Khutbah Jum'at: Sabar"), true);
  assert.equal(isFridayKhutbah('Khutbah Idulfitri'), false);
  assert.equal(isFridayKhutbah('Khutbah Gerhana'), false);
});

test('Muhammadiyah article: metadata lengkap, isi penuh tidak dikembalikan', () => {
  const parsed = parseMuhammadiyahArticle(articleHtml, articleUrl);
  assert.equal(parsed.title, 'Khutbah Jumat: Menjaga Amanah');
  assert.equal(parsed.author, 'Penulis Fixture');
  assert.equal(parsed.category, 'Khutbah Jumat');
  assert.match(parsed.snippet, /menjaga amanah/i);
  assert.match(parsed.image_url, /fixture-amanah/);
  assert.equal(parsed.canonical_url, 'https://muhammadiyah.or.id/2025/08/khutbah-jumat-menjaga-amanah-fixture');
  assert.equal(parsed.content, null);
  assert.equal(parsed.khutbah_1, null);
  assert.equal(parsed.khutbah_2, null);
  assert.equal(parsed.content_policy, 'metadata_only');
});

test('buildArticleRecord: Muhammadiyah tetap metadata-only walau parser memberi isi', () => {
  const parsed = {
    ...parseMuhammadiyahArticle(articleHtml, articleUrl),
    content: 'isi '.repeat(300),
    khutbah_1: 'satu',
    khutbah_2: 'dua',
    snippet: 'cuplikan '.repeat(100),
  };
  const cfg = syncConfig();
  const source = cfg.scraper.sources.find((s) => s.id === 'muhammadiyah');
  const record = buildArticleRecord(parsed, cfg, source);
  assert.equal(record.status, 'active');
  assert.equal(record.source_id, 'muhammadiyah');
  assert.equal(record.source, 'Muhammadiyah');
  assert.equal(record.content_policy, 'metadata_only');
  assert.equal(record.content, null);
  assert.equal(record.khutbah_1, null);
  assert.equal(record.khutbah_2, null);
  assert.ok(record.snippet.length <= 400);
  assert.ok(record.dedupe_key);
  assert.equal(canShowFullContent({ ...record, content: 'isi' }, cfg.content), false);
});

test('sync: satu sumber gagal, sumber lain tetap jalan; ulang tanpa duplikat', async () => {
  const repos = createRepositories(createMemoryStore());
  const cfg = syncConfig();
  const [nu, muh] = cfg.scraper.sources;
  const muhParsed = parseMuhammadiyahArticle(articleHtml, articleUrl);
  let nuCalls = 0;
  const adapters = [
    {
      source: nu,
      scraper: {
        id: 'nuonline',
        source: nu,
        isAllowedUrl: () => true,
        async discover() { nuCalls++; throw new Error('NU fixture gagal'); },
        async fetchArticle() { throw new Error('tidak dipanggil'); },
      },
      robots: { async allowed() { return true; } },
    },
    {
      source: muh,
      scraper: {
        id: 'muhammadiyah',
        source: muh,
        isAllowedUrl: () => true,
        async discover() { return [{ url: articleUrl, title: muhParsed.title }]; },
        async fetchArticle() { return muhParsed; },
      },
      robots: { async allowed() { return true; } },
    },
  ];
  const sync = createSyncService({ repos, config: cfg, adapters });

  const first = await sync.run({ trigger: 'test' });
  assert.equal(first.status, 'partial');
  assert.equal(first.results.find((r) => r.sourceId === 'nuonline').status, 'failed');
  assert.equal(first.results.find((r) => r.sourceId === 'muhammadiyah').stats.inserted, 1);
  assert.equal(await repos.articles.count(), 1);

  const second = await sync.run({ trigger: 'test', sourceId: 'muhammadiyah' });
  assert.equal(second.status, 'success');
  assert.equal(second.stats.inserted, 0);
  assert.equal(await repos.articles.count(), 1);
  assert.equal(nuCalls, 1, 'run sourceId tidak menjalankan sumber lain');

  const logs = await repos.syncLogs.list({ limit: 10, offset: 0 });
  assert.deepEqual(new Set(logs.map((log) => log.source_id)), new Set(['nuonline', 'muhammadiyah']));
  const saved = (await repos.articles.latest({ limit: 1, offset: 0 }))[0];
  assert.equal(saved.content, null);
  assert.equal(saved.content_policy, 'metadata_only');
});

test('UI: daftar berlabel sumber dan /tentang menyebut sumber aktif', () => {
  const list = formatLatestList({
    items: [{ title: 'Khutbah Jumat: Amanah', source: 'Muhammadiyah', source_id: 'muhammadiyah' }],
    page: 0,
  });
  assert.match(list, /Amanah — Muhammadiyah/);
  const about = aboutText({ sources: loadConfig({}).scraper.enabledSources });
  assert.match(about, /NU Online, Muhammadiyah/);
});

test('migrasi DB lama sintetis: backfill NU, favorit/riwayat utuh, idempoten', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, slug TEXT,
      url TEXT NOT NULL, author TEXT, published_at TEXT, language TEXT DEFAULT 'id',
      description TEXT, snippet TEXT, category TEXT, content TEXT, khutbah_1 TEXT,
      khutbah_2 TEXT, image_url TEXT, source TEXT NOT NULL DEFAULT 'NU Online',
      content_hash TEXT, status TEXT NOT NULL DEFAULT 'active', last_synced_at TEXT,
      created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      updated_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
    );
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id INTEGER NOT NULL,
      username TEXT, first_name TEXT, last_name TEXT,
      created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      last_active_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
    );
    CREATE TABLE favorites (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      article_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      UNIQUE(user_id, article_id)
    );
    CREATE TABLE history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      article_id INTEGER NOT NULL, opened_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
    );
    CREATE TABLE sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z', finished_at TEXT,
      articles_found INTEGER NOT NULL DEFAULT 0, articles_inserted INTEGER NOT NULL DEFAULT 0,
      articles_updated INTEGER NOT NULL DEFAULT 0, articles_failed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'running', error_message TEXT
    );
    INSERT INTO articles (id, title, url, author, snippet, content, source)
    VALUES (7, 'Artikel Lama', 'https://islam.nu.or.id/khutbah/artikel-lama-ABC', 'Penulis Lama', 'cuplikan lama', 'isi penuh lama', 'NU Online');
    INSERT INTO users (id, telegram_id) VALUES (3, 12345);
    INSERT INTO favorites (user_id, article_id) VALUES (3, 7);
    INSERT INTO history (user_id, article_id) VALUES (3, 7);
    INSERT INTO sync_logs (id, status) VALUES (1, 'success');
  `);

  applySchema(db);
  applySchema(db);

  const article = db.prepare('SELECT * FROM articles WHERE id = 7').get();
  assert.equal(article.source_id, 'nuonline');
  assert.equal(article.canonical_url, article.url);
  assert.equal(article.content_policy, 'full_text_allowed');
  assert.ok(article.dedupe_key);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM favorites WHERE article_id = 7').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history WHERE article_id = 7').get().n, 1);
  assert.equal(db.prepare('SELECT source_id FROM sync_logs WHERE id = 1').get().source_id, 'nuonline');
  assert.deepEqual(
    db.prepare('SELECT id FROM sources ORDER BY id').all().map((row) => row.id),
    ['muhammadiyah', 'nuonline'],
  );
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
  assert.ok(indexes.includes('articles_source_canonical_key'));
  assert.ok(indexes.includes('articles_source_external_key'));
  db.close();
});
