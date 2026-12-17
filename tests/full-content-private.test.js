import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findConfigProblems, loadConfig } from '../src/config.js';
import { parseMuhammadiyahArticle } from '../src/scraper/muhammadiyah.js';
import { buildArticleRecord, createSyncService } from '../src/scraper/sync.js';
import { createMemoryStore } from '../src/database/memoryStore.js';
import { createRepositories } from '../src/database/repositories.js';
import { canShowFullContent, formatArticleBody } from '../src/bot/messages.js';
import { createBot } from '../src/bot/createBot.js';
import { createSessionStore } from '../src/bot/session.js';
import { createSearchService } from '../src/search/search.js';

const fullHtml = readFileSync(
  new URL('./fixtures/muhammadiyah-article-full.html', import.meta.url),
  'utf8',
);
const articleUrl = 'https://muhammadiyah.or.id/2025/08/khutbah-jumat-menjaga-amanah-fixture/';
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

test('default: Muhammadiyah tetap metadata-only dan PRIVATE_MODE mati', () => {
  const cfg = loadConfig({});
  const muh = cfg.scraper.sources.find((s) => s.id === 'muhammadiyah');
  assert.equal(muh.contentPolicy, 'metadata_only');
  assert.deepEqual(cfg.content.fullContentSources, []);
  assert.equal(cfg.access.privateMode, false);
});

test('opt-in FULL_CONTENT_SOURCES membuka Muhammadiyah; saklar lama tidak', () => {
  const optIn = loadConfig({ FULL_CONTENT_SOURCES: 'nuonline,muhammadiyah' });
  assert.equal(
    optIn.scraper.sources.find((s) => s.id === 'muhammadiyah').contentPolicy,
    'full_text_allowed',
  );
  assert.deepEqual(optIn.content.fullContentSources, ['nuonline', 'muhammadiyah']);

  const legacy = loadConfig({ FULL_CONTENT_ENABLED: 'true' });
  assert.equal(
    legacy.scraper.sources.find((s) => s.id === 'nuonline').contentPolicy,
    'full_text_allowed',
  );
  assert.equal(
    legacy.scraper.sources.find((s) => s.id === 'muhammadiyah').contentPolicy,
    'metadata_only',
  );
  assert.deepEqual(legacy.content.fullContentSources, ['nuonline']);
});

test('parser Muhammadiyah: bawaan membuang isi, opt-in mengekstrak + memisah khutbah', () => {
  const meta = parseMuhammadiyahArticle(fullHtml, articleUrl);
  assert.equal(meta.content, null);
  assert.equal(meta.khutbah_1, null);
  assert.equal(meta.khutbah_2, null);
  assert.equal(meta.content_policy, 'metadata_only');
  assert.ok(meta.snippet.length <= 400);

  const full = parseMuhammadiyahArticle(fullHtml, articleUrl, undefined, { fullContent: true });
  assert.equal(full.content_policy, 'full_text_allowed');
  assert.match(full.content, /khutbah pertama tentang amanah/);
  assert.match(full.khutbah_1, /khutbah pertama tentang amanah/);
  assert.doesNotMatch(full.khutbah_1, /Penutup sintetis/);
  assert.match(full.khutbah_2, /Penutup sintetis khutbah kedua/);
  assert.match(full.content, /الْأَمَانَاتِ/); // teks Arab dipertahankan
  for (const junk of [/Bagikan artikel/, /Artikel terkait/, /Menu navigasi/, /Sidebar fixture/, /tidak boleh tersimpan/]) {
    assert.doesNotMatch(full.content, junk);
  }
  assert.ok(full.snippet.length <= 400);
});

test('parser Muhammadiyah opt-in tanpa penanda: seluruh badan di khutbah_1', () => {
  const noMarkers = fullHtml.replace(/<h2>Khutbah (Pertama|Kedua)<\/h2>/g, '');
  const full = parseMuhammadiyahArticle(noMarkers, articleUrl, undefined, { fullContent: true });
  assert.ok(full.content);
  assert.equal(full.khutbah_1, full.content);
  assert.equal(full.khutbah_2, null);
});

test('buildArticleRecord: opt-in menyimpan isi Muhammadiyah, default membuangnya', () => {
  const parsed = parseMuhammadiyahArticle(fullHtml, articleUrl, undefined, { fullContent: true });

  const optCfg = loadConfig({ FULL_CONTENT_SOURCES: 'muhammadiyah' });
  const optSource = optCfg.scraper.sources.find((s) => s.id === 'muhammadiyah');
  const optRecord = buildArticleRecord(parsed, optCfg, optSource);
  assert.equal(optRecord.status, 'active');
  assert.equal(optRecord.content_policy, 'full_text_allowed');
  assert.match(optRecord.content, /khutbah pertama/);
  assert.match(optRecord.khutbah_2, /Penutup sintetis/);

  const defCfg = loadConfig({});
  const defSource = defCfg.scraper.sources.find((s) => s.id === 'muhammadiyah');
  const defRecord = buildArticleRecord(parsed, defCfg, defSource);
  assert.equal(defRecord.content_policy, 'metadata_only');
  assert.equal(defRecord.content, null);
  assert.equal(defRecord.khutbah_1, null);
  assert.equal(defRecord.khutbah_2, null);
});

test('sync ulang: opt-in mengisi artikel lama, opt-out membersihkan isi lagi', async () => {
  const repos = createRepositories(createMemoryStore());
  let fullContent = false;
  const makeSync = (cfg) => {
    const source = cfg.scraper.sources.find((s) => s.id === 'muhammadiyah');
    return createSyncService({
      repos,
      config: cfg,
      logger: silentLogger,
      adapters: [
        {
          source,
          scraper: {
            id: 'muhammadiyah',
            source,
            isAllowedUrl: () => true,
            async discover() {
              return [{ url: articleUrl, title: 'Khutbah Jumat: Menjaga Amanah' }];
            },
            async fetchArticle(url) {
              return parseMuhammadiyahArticle(fullHtml, url, undefined, { fullContent });
            },
          },
          robots: { async allowed() { return true; } },
        },
      ],
    });
  };
  const stored = async () =>
    (await repos.articles.latest({ limit: 5, sourceId: 'muhammadiyah' }))[0];

  await makeSync(loadConfig({})).run({ trigger: 'test', sourceId: 'muhammadiyah' });
  let article = await stored();
  assert.equal(article.content_policy, 'metadata_only');
  assert.equal(article.content, null);

  fullContent = true;
  await makeSync(loadConfig({ FULL_CONTENT_SOURCES: 'muhammadiyah' }))
    .run({ trigger: 'test', sourceId: 'muhammadiyah' });
  article = await stored();
  assert.equal(article.content_policy, 'full_text_allowed');
  assert.match(article.content, /khutbah pertama/);
  assert.match(article.khutbah_2, /Penutup sintetis/);

  fullContent = false;
  await makeSync(loadConfig({})).run({ trigger: 'test', sourceId: 'muhammadiyah' });
  article = await stored();
  assert.equal(article.content_policy, 'metadata_only');
  assert.equal(article.content, null);
  assert.equal(article.khutbah_1, null);
  assert.equal(article.khutbah_2, null);
});

test('tampilan: isi penuh Muhammadiyah hanya saat opt-in aktif di config', () => {
  const article = {
    title: 'Khutbah Jumat: Menjaga Amanah',
    source: 'Muhammadiyah',
    source_id: 'muhammadiyah',
    content_policy: 'full_text_allowed',
    content: 'ISI PENUH SINTETIS',
    snippet: 'cuplikan sintetis',
    url: articleUrl,
  };
  const optCfg = loadConfig({ FULL_CONTENT_SOURCES: 'muhammadiyah' });
  assert.equal(canShowFullContent(article, optCfg.content), true);
  assert.equal(formatArticleBody(article, optCfg.content), 'ISI PENUH SINTETIS');

  const defCfg = loadConfig({});
  assert.equal(canShowFullContent(article, defCfg.content), false);
  assert.match(formatArticleBody(article, defCfg.content), /cuplikan sintetis/);
  assert.doesNotMatch(formatArticleBody(article, defCfg.content), /ISI PENUH/);
});

test('PRIVATE_MODE: tanpa owner ID fail-closed, daftar owner didukung', () => {
  assert.throws(() => loadConfig({ PRIVATE_MODE: 'true' }), /PRIVATE_MODE=true membutuhkan TELEGRAM_USER_ID/);
  const cfg = loadConfig({ PRIVATE_MODE: 'true', TELEGRAM_USER_ID: '999,888' });
  assert.equal(cfg.access.privateMode, true);
  assert.deepEqual(cfg.access.ownerIds, ['999', '888']);
  assert.deepEqual(findConfigProblems({ ...cfg, telegram: { token: 'x' } }), []);
});

// ---- Bot mock (pola sama seperti source-menu.test.js) ----
let calls = [];
let patchedProto = null;
let originalCallApi = null;

function installTelegramMock(bot) {
  if (!patchedProto) {
    patchedProto = Object.getPrototypeOf(bot.telegram);
    originalCallApi = patchedProto.callApi;
    patchedProto.callApi = async function (method, payload) {
      calls.push({ method, payload });
      if (method === 'getMe') {
        return { id: 1, is_bot: true, first_name: 'TestBot', username: 'testbot' };
      }
      return {
        message_id: calls.length,
        chat: { id: payload?.chat_id ?? 1 },
        date: Math.floor(Date.now() / 1000),
      };
    };
  }
}

after(() => {
  if (patchedProto && originalCallApi) patchedProto.callApi = originalCallApi;
});

async function setupBot(env = {}, seed = []) {
  const config = loadConfig(env);
  config.telegram.token = '123456:TESTTOKEN';
  if (!config.admin.telegramIds.length) config.admin.telegramIds = ['999'];
  const repos = createRepositories(createMemoryStore());
  for (const article of seed) await repos.articles.upsert(article);
  const services = {
    repos,
    session: createSessionStore(),
    searchService: createSearchService({ repos, config, logger: silentLogger }),
    syncService: { running: false, run: async () => ({ skipped: true, reason: 'disabled' }) },
    pdfService: { generate: async () => ({ path: '/tmp/none.pdf', filename: 'x.pdf' }), cleanup: async () => {} },
  };
  const { bot, handlers } = createBot({ config, services, logger: silentLogger });
  installTelegramMock(bot);
  calls = [];
  return { bot, handlers, repos, config };
}

function privateMessage(text, userId) {
  return {
    update_id: Math.floor(Math.random() * 1e6),
    message: {
      message_id: Math.floor(Math.random() * 1e6),
      date: Math.floor(Date.now() / 1000),
      chat: { id: userId, type: 'private' },
      from: { id: userId, is_bot: false, first_name: 'Tester', username: 'tester' },
      text,
      entities: text.startsWith('/')
        ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }]
        : undefined,
    },
  };
}

function callback(data, userId) {
  return {
    update_id: Math.floor(Math.random() * 1e6),
    callback_query: {
      id: `cb-${Math.random()}`,
      from: { id: userId, is_bot: false, first_name: 'Tester', username: 'tester' },
      message: {
        message_id: Math.floor(Math.random() * 1e6),
        chat: { id: userId, type: 'private' },
        date: Math.floor(Date.now() / 1000),
        text: 'previous',
      },
      chat_instance: 'ci',
      data,
    },
  };
}

const allTexts = () =>
  calls.filter((c) => ['sendMessage', 'editMessageText'].includes(c.method)).map((c) => c.payload.text);
const allButtons = () =>
  calls.flatMap((c) => c.payload?.reply_markup?.inline_keyboard?.flat() || []);

test('PRIVATE_MODE: non-owner ditolak, owner diloloskan', async () => {
  const { bot } = await setupBot({ PRIVATE_MODE: 'true', TELEGRAM_USER_ID: '999' });

  await bot.handleUpdate(privateMessage('/start', 111));
  assert.equal(allTexts().length, 1);
  assert.match(allTexts()[0], /hanya untuk penggunaan pribadi/);
  assert.equal(allButtons().length, 0);

  calls = [];
  await bot.handleUpdate(callback('menu:main', 111));
  const answers = calls.filter((c) => c.method === 'answerCallbackQuery');
  assert.equal(answers.length, 1);
  assert.match(answers[0].payload.text, /penggunaan pribadi/);
  assert.equal(allTexts().length, 0);

  calls = [];
  await bot.handleUpdate(privateMessage('/start', 999));
  assert.match(allTexts().join('\n'), /BOT KHUTBAH JUMAT/);
  assert.ok(allButtons().some((b) => b.callback_data === 'src:muhammadiyah'));
});

test('PRIVATE_MODE mati: pengguna biasa tetap dilayani seperti sebelumnya', async () => {
  const { bot } = await setupBot({});
  await bot.handleUpdate(privateMessage('/start', 111));
  assert.match(allTexts().join('\n'), /BOT KHUTBAH JUMAT/);
});

test('createBot fail-closed: PRIVATE_MODE tanpa owner ID melempar error jelas', async () => {
  const config = loadConfig({ TELEGRAM_USER_ID: '999' });
  config.telegram.token = '123456:TESTTOKEN';
  config.access.privateMode = true;
  config.admin.telegramIds = [];
  const repos = createRepositories(createMemoryStore());
  assert.throws(
    () =>
      createBot({
        config,
        services: {
          repos,
          session: createSessionStore(),
          searchService: createSearchService({ repos, config, logger: silentLogger }),
          syncService: { running: false, run: async () => ({}) },
          pdfService: { generate: async () => ({}), cleanup: async () => {} },
        },
        logger: silentLogger,
      }),
    /PRIVATE_MODE=true membutuhkan TELEGRAM_USER_ID/,
  );
});

test('artikel Muhammadiyah isi penuh: terpecah, atribusi tampil, tombol PDF muncul', async () => {
  const longContent = `Khutbah Pertama\n\n${'Isi sintetis panjang untuk pengujian pemecahan pesan Telegram. '.repeat(120)}`;
  const seed = [
    {
      title: 'Khutbah Jumat: Menjaga Amanah',
      url: articleUrl,
      canonical_url: articleUrl.replace(/\/$/, ''),
      author: 'Penulis Fixture',
      source: 'Muhammadiyah',
      source_id: 'muhammadiyah',
      content_policy: 'full_text_allowed',
      content: longContent,
      khutbah_1: longContent,
      snippet: 'cuplikan sintetis',
      content_hash: 'muh-full-fixture',
      published_at: '2025-08-08T00:00:00.000Z',
    },
  ];

  const opt = await setupBot({ FULL_CONTENT_SOURCES: 'nuonline,muhammadiyah' }, seed);
  const article = (await opt.repos.articles.latest({ limit: 1, sourceId: 'muhammadiyah' }))[0];
  await opt.bot.handleUpdate(callback(`art:${article.id}`, 999));
  const texts = allTexts();
  assert.ok(texts.length > 2, 'isi panjang terpecah menjadi beberapa pesan');
  assert.match(texts.join('\n'), /Penulis Fixture/);
  assert.match(texts.join('\n'), /📚 Sumber:\nMuhammadiyah/);
  assert.match(texts.join('\n'), /muhammadiyah\.or\.id/);
  assert.ok(allButtons().some((b) => b.callback_data === `pdf:${article.id}`));

  const off = await setupBot({}, seed);
  const offArticle = (await off.repos.articles.latest({ limit: 1, sourceId: 'muhammadiyah' }))[0];
  await off.bot.handleUpdate(callback(`art:${offArticle.id}`, 999));
  assert.doesNotMatch(allTexts().join('\n'), /Isi sintetis panjang/);
  assert.match(allTexts().join('\n'), /cuplikan sintetis/);
  assert.ok(!allButtons().some((b) => b.callback_data === `pdf:${offArticle.id}`));
});
