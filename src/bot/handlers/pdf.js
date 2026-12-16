/**
 * Ekspor PDF hanya untuk artikel full_text_allowed yang punya isi penuh.
 */
import { ERRORS, canShowFullContent, sourceLabel } from '../messages.js';
import { backToMenuKeyboard } from '../keyboards/keyboards.js';
import { respond, ackCallback } from '../context.js';
import { sendDocumentViaFetch } from '../upload.js';

/**
 * Menghapus pesan status "Sedang menyiapkan PDF..." agar tidak menumpuk
 * di chat. Kegagalan penghapusan diabaikan (mis. tanpa izin / pesan lama).
 */
async function deleteStatusMessage(ctx, messageId, logger) {
  if (!messageId) return;
  try {
    if (typeof ctx.deleteMessage === 'function') {
      await ctx.deleteMessage(messageId);
    } else if (typeof ctx.telegram?.deleteMessage === 'function') {
      await ctx.telegram.deleteMessage(ctx.chat.id, messageId);
    }
  } catch (err) {
    logger?.warn('[PDF] gagal menghapus pesan status', { error: err.message });
  }
}

export function createPdfHandlers({ config, repos, pdfService, logger, uploadDocument }) {
  const upload =
    uploadDocument ||
    ((ctx, file, article) =>
      sendDocumentViaFetch({
        token: config.telegram.token,
        chatId: ctx.chat.id,
        filePath: file.path,
        filename: file.filename,
        caption: `🕌 Khutbah Jumat (PDF) — Sumber: ${sourceLabel(article)}`,
      }));

  return {
    async export(ctx, articleId) {
      await ackCallback(ctx);

      if (!pdfService) return respond(ctx, ERRORS.pdf, { reply_markup: backToMenuKeyboard() });

      let article;
      try {
        article = await repos.articles.findById(articleId);
      } catch (err) {
        logger?.error('[PDF] gagal memuat artikel', err);
        return respond(ctx, ERRORS.database);
      }
      if (!article) return respond(ctx, ERRORS.notFound, { reply_markup: backToMenuKeyboard() });
      if (!canShowFullContent(article, { fullContentEnabled: config.content?.fullContentEnabled, fullContentSources: config.content?.fullContentSources })) {
        return respond(
          ctx,
          '⚠️ Ekspor PDF tidak tersedia untuk artikel ini.\n\n' +
            `Artikel dari ${sourceLabel(article)} ditampilkan sebagai metadata dan cuplikan. ` +
            'Silakan buka artikel asli untuk naskah lengkap.',
          { reply_markup: backToMenuKeyboard() },
        );
      }

      // Pesan status hanya sementara: dihapus lagi setelah PDF terkirim / gagal.
      const statusMsg = await ctx.reply('⏳ Sedang menyiapkan PDF...');

      let file = null;
      try {
        file = await pdfService.generate(article);
        await upload(ctx, file, article);
      } catch (err) {
        logger?.error('[PDF] gagal membuat/mengirim', err);
        return respond(ctx, ERRORS.pdf, { reply_markup: backToMenuKeyboard() });
      } finally {
        await deleteStatusMessage(ctx, statusMsg?.message_id, logger);
        if (file?.path) {
          try {
            await pdfService.cleanup(file.path);
          } catch (err) {
            logger?.warn('[PDF] gagal menghapus file sementara', { error: err.message });
          }
        }
      }
    },
  };
}
