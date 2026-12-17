/**
 * Pabrik bot Telegram (long polling). Memisahkan transport dari logika bisnis:
 * handler murni berada di commands/ & handlers/, di sini hanya pemetaan.
 */
import { Telegraf } from 'telegraf';
import { createStartHandlers } from './commands/start.js';
import { createSearchHandlers } from './commands/search.js';
import { createAdminHandlers } from './commands/admin.js';
import { createArticleHandlers } from './handlers/article.js';
import { createFavoriteHandlers } from './handlers/favorite.js';
import { createPdfHandlers } from './handlers/pdf.js';
import { ackCallback, createPrivateModeGate } from './context.js';
import { ERRORS } from './messages.js';

/**
 * @param {{ config: object, services: object, logger?: object }} deps
 */
export function createBot({ config, services, logger }) {
  if (!config.telegram?.token) {
    throw new Error('TELEGRAM_BOT_TOKEN belum diset.');
  }
  const { repos, searchService, session, syncService, pdfService } = services;

  const startHandlers = createStartHandlers({ config, repos, session, logger });
  const searchHandlers = createSearchHandlers({ config, repos, searchService, session, logger });
  const articleHandlers = createArticleHandlers({ config, repos, session, logger });
  const favoriteHandlers = createFavoriteHandlers({ config, repos, session, logger });
  const pdfHandlers = createPdfHandlers({ config, repos, pdfService, logger, uploadDocument: services.uploadDocument });
  const adminHandlers = createAdminHandlers({ config, repos, syncService, logger });

  const handlers = {
    startHandlers,
    searchHandlers,
    articleHandlers,
    favoriteHandlers,
    pdfHandlers,
    adminHandlers,
  };

  const bot = new Telegraf(config.telegram.token, { handlerTimeout: 60_000 });

  // Mode pribadi (PRIVATE_MODE=true): gerbang pertama sebelum semua handler.
  // Melempar error fail-closed bila owner ID kosong.
  bot.use(createPrivateModeGate(config, logger));

  // ---- Commands ----
  bot.start((ctx) => startHandlers.start(ctx));
  bot.help((ctx) => startHandlers.help(ctx));
  bot.command('menu', (ctx) => startHandlers.menu(ctx));
  // Perintah langsung = Semua Sumber (lintas sumber seperti sebelumnya).
  bot.command('latest', (ctx) => articleHandlers.latest(ctx, 0, 'all'));
  bot.command('search', (ctx) => searchHandlers.begin(ctx, 'all'));
  bot.command('admin', (ctx) => adminHandlers.menu(ctx));
  bot.command('status', (ctx) => adminHandlers.status(ctx));
  bot.command('stat', (ctx) => adminHandlers.stats(ctx));
  bot.command('sync', (ctx) => adminHandlers.sync(ctx, ctx.payload || ctx.message?.text?.split(/\s+/)[1] || null));
  bot.command('tentang', (ctx) => startHandlers.about(ctx));

  // ---- Menu actions ----
  const action = (matcher, fn) =>
    bot.action(matcher, async (ctx) => {
      await ackCallback(ctx);
      return fn(ctx);
    });

  action('menu:main', (ctx) => startHandlers.menu(ctx));
  // Menu sumber: submenu, pencarian, dan terbaru terfilter per sumber.
  action(/^src:([A-Za-z0-9_-]+)$/, (ctx) => startHandlers.source(ctx, ctx.match[1]));
  action(/^srcsearch:([A-Za-z0-9_-]+)$/, (ctx) => searchHandlers.begin(ctx, ctx.match[1]));
  action(/^srclatest:([A-Za-z0-9_-]+):(\d+)$/, (ctx) =>
    articleHandlers.latest(ctx, Number(ctx.match[2]), ctx.match[1]),
  );
  // Callback lama dari pesan sebelum menu sumber: Semua Sumber.
  action('menu:search', (ctx) => searchHandlers.begin(ctx, 'all'));
  action('menu:latest', (ctx) => articleHandlers.latest(ctx, 0, 'all'));
  action('menu:fav', (ctx) => favoriteHandlers.list(ctx, 0));
  action('menu:history', (ctx) => articleHandlers.history(ctx, 0));
  action('menu:about', (ctx) => startHandlers.about(ctx));
  action('menu:admin', (ctx) => adminHandlers.menu(ctx));

  action(/^srch:page:(\d+)$/, (ctx) => searchHandlers.page(ctx, Number(ctx.match[1])));
  action(/^art:(\d+)$/, (ctx) => articleHandlers.show(ctx, Number(ctx.match[1])));
  action('art:back', (ctx) => {
    const state = session.get(ctx.from.id) || {};
    // Kembali ke daftar asal artikel dibuka; tanpa konteks -> submenu
    // sumber terpilih, atau menu utama bila belum pernah memilih.
    if (state.lastView === 'search' && state.lastQuery) return searchHandlers.page(ctx, state.page || 0);
    if (state.lastView === 'latest') {
      return articleHandlers.latest(ctx, state.latestPage || 0, state.selectedSourceId || 'all');
    }
    if (state.lastView === 'fav') return favoriteHandlers.list(ctx, state.favPage || 0);
    if (state.lastView === 'history') return articleHandlers.history(ctx, state.histPage || 0);
    if (state.selectedSourceId) return startHandlers.source(ctx, state.selectedSourceId);
    if (state.lastQuery) return searchHandlers.page(ctx, state.page || 0);
    return startHandlers.menu(ctx);
  });
  action(/^fav:add:(\d+)$/, (ctx) => favoriteHandlers.add(ctx, Number(ctx.match[1])));
  action(/^fav:del:(\d+)$/, (ctx) => favoriteHandlers.remove(ctx, Number(ctx.match[1])));
  action(/^fav:page:(\d+)$/, (ctx) => favoriteHandlers.list(ctx, Number(ctx.match[1])));
  action(/^hist:page:(\d+)$/, (ctx) => articleHandlers.history(ctx, Number(ctx.match[1])));
  // Pagination lama: Semua Sumber.
  action(/^latest:page:(\d+)$/, (ctx) => articleHandlers.latest(ctx, Number(ctx.match[1]), 'all'));
  action(/^pdf:(\d+)$/, (ctx) => pdfHandlers.export(ctx, Number(ctx.match[1])));
  action(/^admin:(status|stats|sync|articles|users|syncs|errors)$/, (ctx) => adminHandlers[ctx.match[1]](ctx));

  // ---- Teks bebas ----
  bot.on('text', async (ctx) => {
    const text = ctx.message?.text || '';
    if (text.startsWith('/')) return startHandlers.unknown(ctx); // perintah tak dikenal
    return searchHandlers.onText(ctx, text);
  });

  // ---- Error handling ----
  bot.catch(async (err, ctx) => {
    logger?.error('[TELEGRAM] error saat menangani update', err);
    try {
      await ctx.reply(ERRORS.generic);
    } catch {
      /* abaikan */
    }
  });

  let launchPromise = null;

  return {
    bot,
    handlers,
    async start() {
      launchPromise = bot
        .launch({ dropPendingUpdates: false }, () => {
          logger?.info('[TELEGRAM] Bot started');
        })
        .catch((err) => {
          if (err?.code === 409) {
            logger?.error(
              '[TELEGRAM] Konflik 409: token yang sama dipakai instance lain. Hentikan instance lain lalu coba lagi.',
            );
          } else if (err?.code === 401) {
            logger?.error('[TELEGRAM] 401: token tidak valid (periksa TELEGRAM_BOT_TOKEN).');
          } else {
            logger?.error('[TELEGRAM] launch gagal', err);
          }
        });
    },
    async stop() {
      try {
        await bot.stop('SIGTERM');
      } catch (err) {
        logger?.warn('[TELEGRAM] gagal berhenti', { error: err.message });
      }
      if (launchPromise) {
        try {
          await launchPromise;
        } catch {
          /* sudah ditangani */
        }
      }
    },
  };
}
