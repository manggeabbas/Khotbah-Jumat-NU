/**
 * Pilihan sumber di menu bot.
 *
 * Pilihan "Semua Sumber" memakai id khusus `all`. ID sumber lain selalu
 * divalidasi terhadap sumber aktif di konfigurasi; nilai tak dikenal
 * (mis. callback lama/rusak) diperlakukan sebagai Semua Sumber agar bot
 * tidak error dan tidak pernah meneruskan ID mentah ke query database.
 */
import { SOURCE_REGISTRY } from '../scraper/sources.js';

export const ALL_SOURCES_ID = 'all';
export const ALL_SOURCES_NAME = 'Semua Sumber';

/** Daftar sumber aktif dari config; fallback registri bawaan untuk test lama. */
export function enabledSources(config) {
  const fromConfig =
    config?.scraper?.enabledSources ||
    config?.scraper?.sources?.filter((source) => source.enabled !== false);
  const sources = fromConfig?.length ? fromConfig : SOURCE_REGISTRY.filter((s) => s.enabled);
  return sources.map((source) => ({
    id: String(source.id).toLowerCase(),
    name: source.name || source.id,
    emoji: source.emoji || '📚',
  }));
}

/**
 * Selesaikan ID pilihan (dari callback/session) menjadi pilihan aman.
 * @returns {{ id: string, name: string, emoji: string, source: object|null,
 *   isAll: boolean, valid: boolean }}
 */
export function resolveSourceSelection(config, rawId) {
  const wanted = String(rawId || ALL_SOURCES_ID).trim().toLowerCase();
  if (wanted === ALL_SOURCES_ID) {
    return { id: ALL_SOURCES_ID, name: ALL_SOURCES_NAME, emoji: '🌐', source: null, isAll: true, valid: true };
  }
  const source = enabledSources(config).find((s) => s.id === wanted) || null;
  if (!source) {
    return { id: ALL_SOURCES_ID, name: ALL_SOURCES_NAME, emoji: '🌐', source: null, isAll: true, valid: false };
  }
  return { id: source.id, name: source.name, emoji: source.emoji, source, isAll: false, valid: true };
}

/** ID untuk filter repository: null berarti lintas sumber. */
export function sourceFilterId(selection) {
  return selection && !selection.isAll ? selection.id : null;
}
