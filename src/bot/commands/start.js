/**
 * Command & menu dasar: /start, /menu, /help, tentang, submenu sumber.
 */
import { welcomeText, helpText, aboutText, unknownCommandText, sourceMenuText } from '../messages.js';
import { mainMenuKeyboard, backToMenuKeyboard, sourceMenuKeyboard } from '../keyboards/keyboards.js';
import { ensureUser, isAdminUser, respond } from '../context.js';
import { enabledSources, resolveSourceSelection } from '../sourceSelection.js';

export function createStartHandlers({ config, repos, session, logger }) {
  const menuFor = (ctx) =>
    mainMenuKeyboard({ isAdmin: isAdminUser(ctx, config), sources: enabledSources(config) });

  return {
    async start(ctx) {
      try {
        await ensureUser(ctx, repos);
      } catch (err) {
        logger?.error('[START] gagal menyimpan user', err);
      }
      await ctx.reply(welcomeText(), { reply_markup: menuFor(ctx) });
    },

    async menu(ctx) {
      await respond(ctx, welcomeText(), { reply_markup: menuFor(ctx) });
    },

    /** Submenu sumber terpilih; ID tak dikenal -> Semua Sumber. */
    async source(ctx, rawSourceId) {
      const selection = resolveSourceSelection(config, rawSourceId);
      session?.update(ctx.from.id, { selectedSourceId: selection.id, lastView: 'source', state: 'idle' });
      await respond(ctx, sourceMenuText(selection), { reply_markup: sourceMenuKeyboard(selection) });
    },

    async help(ctx) {
      await respond(ctx, helpText(), { reply_markup: menuFor(ctx) });
    },

    async about(ctx) {
      await respond(ctx, aboutText({ fullContentEnabled: config.content.fullContentEnabled, sources: config.scraper?.enabledSources || config.scraper?.sources }), {
        reply_markup: backToMenuKeyboard(),
      });
    },

    async fallbackText(ctx) {
      await respond(ctx, welcomeText(), { reply_markup: menuFor(ctx) });
    },

    async unknown(ctx) {
      await respond(ctx, unknownCommandText(), { reply_markup: menuFor(ctx) });
    },
  };
}
