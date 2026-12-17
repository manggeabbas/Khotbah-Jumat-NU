import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { createBot } from '../src/bot/createBot.js';
import { createMemoryStore } from '../src/database/memoryStore.js';
import { createSqliteStore } from '../src/database/sqliteStore.js';
import { createRepositories } from '../src/database/repositories.js';
import { createSessionStore } from '../src/bot/session.js';
import { createSearchService } from '../src/search/search.js';
import { mainMenuKeyboard, sourceMenuKeyboard } from '../src/bot/keyboards/keyboards.js';
import { enabledSources, resolveSourceSelection } from '../src/bot/sourceSelection.js';
import { sourceMenuText } from '../src/bot/messages.js';

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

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

function botConfig(env = {}) {
  const cfg = loadConfig(env);
  cfg.telegram.token = '123456:TESTTOKEN';
  cfg.admin.telegramIds = ['999'];
  return cfg;
}

const seedArticles = [
  {
    title: 'Khutbah Jumat: Sabar NU',
    url: 'https://islam.nu.or.id/khutbah/sabar-nu',
    source: 'NU Online',
    source_id: 'nuonline',
    snippet: 'sabar dari NU',
    content_hash: 'nu-sabar',
    published_at: '2026-09-04T00:00:00.000Z',
  },
  {
    title: 'Khutbah Jumat: Sabar Muhammadiyah',
    url: 'https://muhammadiyah.or.id/khutbah-jumat-sabar/',
    source: 'Muhammadiyah',
    source_id: 'muhammadiyah',
    snippet: 'sabar dari Muhammadiyah',
    content_hash: 'muh-sabar',
    published_at: '2026-09-05T00:00:00.000Z',
  },
];

async function setup({ env = {}, seed = seedArticles } = {}) {
  const config = botConfig(env);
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
  return { bot, handlers, calls, repos, config, services };
}

function privateMessage(text, userId = 1) {
  const entities = text.startsWith('/')
    ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }]
    : undefined;
  return {
    update_id: Math.floor(Math.random() * 1e6),
    message: {
      message_id: Math.floor(Math.random() * 1e6),
      date: Math.floor(Date.now() / 1000),
      chat: { id: userId, type: 'private' },
      from: { id: userId, is_bot: false, first_name: 'Tester', username: 'tester' },
      text,
      entities,
    },
  };
}

function callback(data, userId = 1) {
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

test('menu sumber: keyboard dinamis dari sumber aktif + admin', () => {
  const sources = enabledSources(botConfig());
  const kb = mainMenuKeyboard({ isAdmin: true, sources });
  const flat = kb.inline_keyboard.flat();
  assert.deepEqual(
    flat.map((b) => b.callback_data),
    ['src:all', 'src:nuonline', 'src:muhammadiyah', 'src:mui', 'menu:fav', 'menu:history', 'menu:about', 'menu:admin'],
  );
  assert.match(flat[0].text, /Semua Sumber/);
  assert.match(flat[1].text, /🟢 NU Online/);
  assert.match(flat[2].text, /🔵 Muhammadiyah/);
  assert.match(flat[3].text, /🟡 MUI/);

  // Satu sumber aktif: tanpa Semua Sumber, tombol sumbernya tetap tampil.
  const single = mainMenuKeyboard({ sources: enabledSources(botConfig({ SOURCES_ENABLED: 'nuonline' })) });
  assert.deepEqual(
    single.inline_keyboard.flat().map((b) => b.callback_data),
    ['src:nuonline', 'menu:fav', 'menu:history', 'menu:about'],
  );

  // Sumber masa depan tinggal ditambah ke daftar: dua tombol per baris.
  const future = mainMenuKeyboard({
    sources: [...sources, { id: 'elipski', name: 'ELIPSKI', emoji: '🟣' }],
  });
  assert.ok(future.inline_keyboard.flat().some((b) => b.callback_data === 'src:elipski'));
});

test('submenu sumber: label Cari/Terbaru per sumber dan Semua', () => {
  const cfg = botConfig();
  const muh = resolveSourceSelection(cfg, 'muhammadiyah');
  assert.match(sourceMenuText(muh), /📚 Sumber: Muhammadiyah/);
  assert.deepEqual(
    sourceMenuKeyboard(muh).inline_keyboard.flat().map((b) => [b.text, b.callback_data]),
    [
      ['🔎 Cari di Muhammadiyah', 'srcsearch:muhammadiyah'],
      ['🆕 Terbaru dari Muhammadiyah', 'srclatest:muhammadiyah:0'],
      ['⬅️ Ganti Sumber', 'menu:main'],
    ],
  );

  const all = resolveSourceSelection(cfg, 'all');
  assert.deepEqual(
    sourceMenuKeyboard(all).inline_keyboard.flat().map((b) => b.text),
    ['🔎 Cari Khutbah', '🆕 Khutbah Terbaru', '⬅️ Ganti Sumber'],
  );
});

test('sourceId tak dikenal aman: jadi Semua Sumber', () => {
  const cfg = botConfig();
  for (const raw of ['tidak-ada', "x'; DROP TABLE articles; --", '', null, undefined]) {
    const selection = resolveSourceSelection(cfg, raw);
    assert.equal(selection.id, 'all', String(raw));
    assert.equal(selection.isAll, true);
  }
  assert.equal(resolveSourceSelection(cfg, 'tidak-ada').valid, false);
  assert.equal(resolveSourceSelection(cfg, 'MUHAMMADIYAH').id, 'muhammadiyah');
  // Sumber yang dinonaktifkan juga tidak bisa dipilih.
  assert.equal(
    resolveSourceSelection(botConfig({ SOURCES_ENABLED: 'nuonline' }), 'muhammadiyah').id,
    'all',
  );
});

test('repository: search/latest terfilter sourceId (memory + SQLite)', async () => {
  for (const store of [createMemoryStore(), createSqliteStore({ path: ':memory:' })]) {
    const repos = createRepositories(store);
    for (const article of seedArticles) await repos.articles.upsert(article);

    const muhSearch = await repos.articles.search({ terms: ['sabar'], limit: 8, offset: 0, sourceId: 'muhammadiyah' });
    assert.equal(muhSearch.total, 1);
    assert.equal(muhSearch.items[0].source_id, 'muhammadiyah');

    const allSearch = await repos.articles.search({ terms: ['sabar'], limit: 8, offset: 0 });
    assert.equal(allSearch.total, 2);

    // ID berbentuk injeksi tidak diteruskan sebagai filter: lintas sumber, tanpa error.
    const injected = await repos.articles.search({
      terms: ['sabar'],
      limit: 8,
      offset: 0,
      sourceId: "muhammadiyah' OR '1'='1",
    });
    assert.equal(injected.total, 2);

    const nuLatest = await repos.articles.latest({ limit: 8, offset: 0, sourceId: 'nuonline' });
    assert.deepEqual(nuLatest.map((a) => a.source_id), ['nuonline']);
    const allLatest = await repos.articles.latest({ limit: 8, offset: 0 });
    assert.equal(allLatest.length, 2);
    store.close?.();
  }
});

test('alur bot: pilih Muhammadiyah -> cari terfilter -> kembali ke hasil', async () => {
  const { bot, services } = await setup();

  await bot.handleUpdate(privateMessage('/start'));
  assert.ok(allButtons().some((b) => b.callback_data === 'src:muhammadiyah'));
  assert.ok(allTexts().some((t) => t.includes('Pilih sumber materi')));

  calls.length = 0;
  await bot.handleUpdate(callback('src:muhammadiyah'));
  assert.ok(allTexts().some((t) => t.includes('📚 Sumber: Muhammadiyah')));
  assert.equal(services.session.get(1).selectedSourceId, 'muhammadiyah');

  calls.length = 0;
  await bot.handleUpdate(callback('srcsearch:muhammadiyah'));
  assert.ok(allTexts().some((t) => t.includes('CARI KHUTBAH — MUHAMMADIYAH')));

  calls.length = 0;
  await bot.handleUpdate(privateMessage('sabar'));
  const results = allTexts().find((t) => t.includes('HASIL PENCARIAN'));
  assert.ok(results.includes('HASIL PENCARIAN — MUHAMMADIYAH'));
  assert.ok(results.includes('Sabar Muhammadiyah — Muhammadiyah'));
  assert.ok(!results.includes('Sabar NU'));

  // Buka artikel lalu Kembali: kembali ke hasil pencarian terfilter.
  const articleButton = allButtons().find((b) => /^art:\d+$/.test(b.callback_data));
  calls.length = 0;
  await bot.handleUpdate(callback(articleButton.callback_data));
  assert.ok(allTexts().some((t) => t.includes('Sabar Muhammadiyah')));
  // Tombol artikel mengikuti sumber terpilih.
  assert.ok(allButtons().some((b) => b.callback_data === 'srclatest:muhammadiyah:0'));
  assert.ok(allButtons().some((b) => b.callback_data === 'srcsearch:muhammadiyah'));

  calls.length = 0;
  await bot.handleUpdate(callback('art:back'));
  assert.ok(allTexts().some((t) => t.includes('HASIL PENCARIAN — MUHAMMADIYAH')));
});

test('alur bot: terbaru per sumber, callback lama = Semua Sumber', async () => {
  const { bot } = await setup();

  await bot.handleUpdate(callback('srclatest:nuonline:0'));
  let latest = allTexts().find((t) => t.includes('KHUTBAH TERBARU'));
  assert.ok(latest.includes('KHUTBAH TERBARU — NU ONLINE'));
  assert.ok(latest.includes('Sabar NU — NU Online'));
  assert.ok(!latest.includes('Sabar Muhammadiyah'));

  calls.length = 0;
  await bot.handleUpdate(callback('menu:latest'));
  latest = allTexts().find((t) => t.includes('KHUTBAH TERBARU'));
  assert.ok(latest.includes('KHUTBAH TERBARU — SEMUA SUMBER'));
  assert.ok(latest.includes('Sabar NU'));
  assert.ok(latest.includes('Sabar Muhammadiyah'));

  calls.length = 0;
  await bot.handleUpdate(callback('menu:search'));
  assert.ok(allTexts().some((t) => t.includes('🔎 CARI KHUTBAH') && !t.includes('MUHAMMADIYAH')));

  calls.length = 0;
  await bot.handleUpdate(privateMessage('sabar'));
  const results = allTexts().find((t) => t.includes('HASIL PENCARIAN'));
  assert.ok(results.includes('SEMUA SUMBER'));
  assert.ok(results.includes('Sabar NU'));
  assert.ok(results.includes('Sabar Muhammadiyah'));

  // Callback sumber tak dikenal tidak error: submenu Semua Sumber.
  calls.length = 0;
  await bot.handleUpdate(callback('src:tidak-ada'));
  assert.ok(allTexts().some((t) => t.includes('📚 Sumber: Semua Sumber')));
});

test('favorit & riwayat tetap global walau sumber terpilih Muhammadiyah', async () => {
  const { bot, repos } = await setup();
  const user = await repos.users.upsertByTelegramId({ telegram_id: 1, first_name: 'T' });
  const articles = await repos.articles.latest({ limit: 8, offset: 0 });
  for (const article of articles) {
    await repos.favorites.add(user.id, article.id);
    await repos.history.record(user.id, article.id);
  }

  await bot.handleUpdate(callback('src:muhammadiyah'));
  calls.length = 0;
  await bot.handleUpdate(callback('menu:fav'));
  let list = allTexts().find((t) => t.includes('FAVORIT'));
  assert.ok(list.includes('Sabar NU — NU Online'));
  assert.ok(list.includes('Sabar Muhammadiyah — Muhammadiyah'));

  calls.length = 0;
  await bot.handleUpdate(callback('menu:history'));
  list = allTexts().find((t) => t.includes('RIWAYAT'));
  assert.ok(list.includes('Sabar NU — NU Online'));
  assert.ok(list.includes('Sabar Muhammadiyah — Muhammadiyah'));
});
