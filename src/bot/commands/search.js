/**
 * Alur pencarian: prompt tema, eksekusi query, pagination.
 *
 * Pilihan sumber disimpan di session per user (`selectedSourceId`) saat
 * prompt dibuka, sehingga kata kunci yang diketik berikutnya terfilter ke
 * sumber itu. Callback pagination memakai pilihan yang sama dari session.
 * Bila session hilang (restart/TTL), pencarian kembali ke Semua Sumber.
 */
import { searchPromptText, formatSearchResults, noResultsText, ERRORS } from '../messages.js';
import { searchPromptKeyboard, searchResultsKeyboard } from '../keyboards/keyboards.js';
import { ensureUser, respond, ackCallback } from '../context.js';
import { resolveSourceSelection, sourceFilterId } from '../sourceSelection.js';

export function createSearchHandlers({ config, repos, searchService, session, logger }) {
  const selectionOf = (ctx, rawSourceId) =>
    resolveSourceSelection(config, rawSourceId ?? session.get(ctx.from.id)?.selectedSourceId);

  async function runQuery(ctx, text, page, selection) {
    const user = await ensureUser(ctx, repos);
    const userId = user?.id ?? null;

    let res;
    try {
      res = await searchService.search({ query: text, page, userId, sourceId: sourceFilterId(selection) });
    } catch (err) {
      logger?.error('[SEARCH] gagal', err);
      return respond(ctx, ERRORS.database, { reply_markup: searchPromptKeyboard(selection) });
    }

    session.update(ctx.from.id, {
      state: 'idle',
      selectedSourceId: selection.id,
      lastView: 'search',
      lastQuery: text,
      lastResults: res.items,
      lastTotal: res.total,
      page: res.page,
    });

    if (res.total === 0) {
      return respond(ctx, noResultsText(text, selection), { reply_markup: searchPromptKeyboard(selection) });
    }

    const text_ = formatSearchResults({
      query: text,
      items: res.items,
      total: res.total,
      page: res.page,
      pageSize: res.pageSize,
      selection,
    });
    const keyboard = searchResultsKeyboard({ items: res.items, page: res.page, hasMore: res.hasMore, selection });
    return respond(ctx, text_, { reply_markup: keyboard });
  }

  return {
    /** Mulai pencarian; rawSourceId 'all'/tak dikenal = Semua Sumber. */
    async begin(ctx, rawSourceId = 'all') {
      const selection = selectionOf(ctx, rawSourceId);
      session.update(ctx.from.id, { state: 'awaiting_search', selectedSourceId: selection.id });
      await respond(ctx, searchPromptText(selection), { reply_markup: searchPromptKeyboard(selection) });
    },

    async onText(ctx, text) {
      const selection = selectionOf(ctx);
      const query = String(text || '').trim();
      if (query.length < 2) {
        session.update(ctx.from.id, { state: 'awaiting_search', selectedSourceId: selection.id });
        return respond(ctx, searchPromptText(selection), { reply_markup: searchPromptKeyboard(selection) });
      }
      session.update(ctx.from.id, { state: 'idle' });
      return runQuery(ctx, query, 0, selection);
    },

    async page(ctx, page) {
      await ackCallback(ctx);
      const state = session.get(ctx.from.id) || {};
      const selection = selectionOf(ctx, state.selectedSourceId);
      const query = state.lastQuery;
      if (!query) {
        session.update(ctx.from.id, { state: 'awaiting_search', selectedSourceId: selection.id });
        return respond(ctx, searchPromptText(selection), { reply_markup: searchPromptKeyboard(selection) });
      }
      return runQuery(ctx, query, page, selection);
    },

    isAwaiting(ctx) {
      const state = session.get(ctx.from.id);
      return Boolean(state && state.state === 'awaiting_search');
    },
  };
}
