/**
 * Pembaca artikel, daftar terbaru, dan riwayat.
 */
import {
  formatArticleHeader,
  formatArticleBody,
  formatArticleFooter,
  articleActionsPrompt,
  formatLatestList,
  formatHistoryList,
  ERRORS,
  canShowFullContent,
} from '../messages.js';
import { articleActionsKeyboard, listKeyboard, backToMenuKeyboard } from '../keyboards/keyboards.js';
import { ensureUser, respond } from '../context.js';
import { resolveSourceSelection, sourceFilterId } from '../sourceSelection.js';
import { splitLongMessage } from '../../utils/splitMessage.js';

export function createArticleHandlers({ config, repos, session, logger }) {
  const pageSize = config.search?.maxResults || 8;

  function canExportPdf(article) {
    return canShowFullContent(article, {
      fullContentEnabled: config.content?.fullContentEnabled,
      fullContentSources: config.content?.fullContentSources,
    });
  }

  async function sendArticle(ctx, article) {
    const user = await ensureUser(ctx, repos);
    let isFavorite = false;
    if (user) {
      try {
        await repos.history.record(user.id, article.id);
        await repos.history.trim(user.id, config.history.max);
        isFavorite = await repos.favorites.exists(user.id, article.id);
      } catch (err) {
        logger?.warn('[ARTICLE] gagal mencatat riwayat/favorit', { error: err.message });
      }
    }

    const header = formatArticleHeader(article);
    const body = formatArticleBody(article, { fullContentEnabled: config.content?.fullContentEnabled, fullContentSources: config.content?.fullContentSources });
    const footer = formatArticleFooter(article);
    const full = `${header}\n\n${body}\n\n${footer}`;

    const parts = splitLongMessage(full, { partLabel: article.title });
    for (const part of parts) {
      await ctx.reply(part);
    }
    await ctx.reply(articleActionsPrompt(article), {
      reply_markup: articleActionsKeyboard({
        articleId: article.id,
        canExportPdf: canExportPdf(article),
        isFavorite,
        selection: resolveSourceSelection(config, session?.get(ctx.from.id)?.selectedSourceId),
      }),
    });
  }

  return {
    async show(ctx, articleId) {
      let article;
      try {
        article = await repos.articles.findById(articleId);
      } catch (err) {
        logger?.error('[ARTICLE] gagal memuat', err);
        return respond(ctx, ERRORS.database);
      }
      if (!article) return respond(ctx, ERRORS.notFound, { reply_markup: backToMenuKeyboard() });
      session.update(ctx.from.id, { lastArticleId: article.id });
      try {
        await sendArticle(ctx, article);
      } catch (err) {
        logger?.error('[ARTICLE] gagal mengirim', err);
        await respond(ctx, ERRORS.generic);
      }
    },

    /** Daftar terbaru; rawSourceId 'all'/tak dikenal = Semua Sumber. */
    async latest(ctx, page = 0, rawSourceId = 'all') {
      const selection = resolveSourceSelection(config, rawSourceId);
      session?.update(ctx.from.id, {
        selectedSourceId: selection.id,
        lastView: 'latest',
        latestPage: page,
        state: 'idle',
      });
      let items;
      try {
        items = await repos.articles.latest({
          limit: pageSize + 1,
          offset: page * pageSize,
          sourceId: sourceFilterId(selection),
        });
      } catch (err) {
        logger?.error('[LATEST] gagal', err);
        return respond(ctx, ERRORS.database);
      }
      const hasMore = items.length > pageSize;
      const visible = items.slice(0, pageSize);
      const backButtons = [
        { text: '⬅️ Ganti Sumber', callback_data: 'menu:main' },
        { text: '🏠 Menu Utama', callback_data: 'menu:main' },
      ];
      if (visible.length === 0) {
        const scope = selection.isAll ? '' : ` dari ${selection.name}`;
        return respond(ctx, `🆕 Belum ada artikel terbaru${scope}.`, {
          reply_markup: { inline_keyboard: [backButtons] },
        });
      }
      await respond(ctx, formatLatestList({ items: visible, page, selection }), {
        reply_markup: listKeyboard({
          items: visible,
          page,
          hasMore,
          pageCallback: (p) => `srclatest:${selection.id}:${p}`,
          backButtons,
        }),
      });
    },

    /** Riwayat tetap global: campuran semua sumber, label sumber tampil. */
    async history(ctx, page = 0) {
      session?.update(ctx.from.id, { lastView: 'history', histPage: page, state: 'idle' });
      const user = await ensureUser(ctx, repos);
      if (!user) return respond(ctx, ERRORS.generic);
      let items;
      try {
        items = await repos.history.listByUser(user.id, { limit: pageSize + 1, offset: page * pageSize });
      } catch (err) {
        logger?.error('[HISTORY] gagal', err);
        return respond(ctx, ERRORS.database);
      }
      const hasMore = items.length > pageSize;
      const visible = items.slice(0, pageSize);
      await respond(ctx, formatHistoryList({ items: visible, page }), {
        reply_markup:
          visible.length === 0
            ? backToMenuKeyboard()
            : listKeyboard({ items: visible, page, hasMore, pageCallback: (p) => `hist:page:${p}` }),
      });
    },
  };
}
