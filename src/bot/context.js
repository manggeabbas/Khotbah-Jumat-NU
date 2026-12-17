/**
 * Helper konteks Telegram: pastikan user tersimpan & cek admin.
 * Identitas diambil dari update Telegram (ctx.from), bukan input bebas.
 */
import { privateModeText } from './messages.js';

export function getTelegramUser(ctx) {
  return ctx?.from || ctx?.update?.callback_query?.from || null;
}

export function isAdminUser(ctx, config) {
  const user = getTelegramUser(ctx);
  if (!user) return false;
  const ids = config?.admin?.telegramIds || [];
  return ids.includes(String(user.id));
}

export function isPrivateMode(config) {
  return config?.access?.privateMode === true;
}

/**
 * Gerbang mode pribadi (PRIVATE_MODE=true): hanya owner (TELEGRAM_USER_ID,
 * boleh daftar) yang diloloskan; pengguna lain menerima penolakan singkat
 * dan update tidak diteruskan ke handler mana pun. Default mati.
 * Fail-closed: privateMode tanpa owner ID = error saat bot dibuat.
 */
export function createPrivateModeGate(config, logger) {
  if (isPrivateMode(config) && !(config?.admin?.telegramIds?.length > 0)) {
    throw new Error(
      'PRIVATE_MODE=true membutuhkan TELEGRAM_USER_ID terisi (ID Telegram owner); ' +
        'bot tidak dijalankan (fail-closed).',
    );
  }
  return async function privateModeGate(ctx, next) {
    if (!isPrivateMode(config) || isAdminUser(ctx, config)) return next();
    logger?.info?.('[PRIVATE] update non-owner ditolak', {
      userId: getTelegramUser(ctx)?.id ?? null,
    });
    if (ctx.callbackQuery && typeof ctx.answerCbQuery === 'function') {
      try {
        await ctx.answerCbQuery(privateModeText(), { show_alert: true });
        return undefined;
      } catch {
        /* lanjut ke reply biasa */
      }
    }
    try {
      await ctx.reply(privateModeText());
    } catch {
      /* abaikan kegagalan membalas penolakan */
    }
    return undefined;
  };
}

export async function ensureUser(ctx, repos) {
  const user = getTelegramUser(ctx);
  if (!user) return null;
  return repos.users.upsertByTelegramId({
    telegram_id: user.id,
    username: user.username,
    first_name: user.first_name,
    last_name: user.last_name,
  });
}

/**
 * Membalas callback dengan edit bila memungkinkan, jika tidak kirim pesan baru.
 */
export async function respond(ctx, text, extra = {}) {
  const isCallback = Boolean(ctx.callbackQuery);
  if (isCallback && typeof ctx.editMessageText === 'function') {
    try {
      await ctx.editMessageText(text, extra);
      return;
    } catch {
      // Pesan sama / tidak bisa diedit -> kirim baru.
    }
  }
  await ctx.reply(text, extra);
}

export async function ackCallback(ctx) {
  if (ctx.callbackQuery && typeof ctx.answerCbQuery === 'function') {
    try {
      await ctx.answerCbQuery();
    } catch {
      /* abaikan */
    }
  }
}
