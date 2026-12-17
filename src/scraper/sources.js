/**
 * Registri sumber khutbah.
 *
 * Kebijakan bawaan semua sumber adalah metadata_only. Isi penuh hanya dapat
 * dibuka untuk sumber yang ditandai fullContentEligible DAN disebut eksplisit
 * pemilik bot di FULL_CONTENT_SOURCES (opt-in per sumber, mis. untuk
 * penggunaan pribadi). Tanpa opt-in itu tidak ada sumber yang berubah.
 * Saklar lama FULL_CONTENT_ENABLED=true hanya membuka NU Online.
 * Catatan: syarat Muhammadiyah mewajibkan izin tertulis untuk penerbitan
 * ulang dalam jumlah besar; syarat MUI mewajibkan atribusi sumber dan
 * konteks yang tidak menyesatkan tanpa izin eksplisit penerbitan ulang isi
 * penuh massal. Opt-in adalah keputusan pemilik bot dan syarat sumber
 * tetap berlaku bila bot dibuka publik/dibagikan.
 */

export const CONTENT_POLICIES = Object.freeze({
  METADATA_ONLY: 'metadata_only',
  FULL_TEXT_ALLOWED: 'full_text_allowed',
  DISABLED: 'disabled',
});

export const SOURCE_REGISTRY = Object.freeze([
  Object.freeze({
    id: 'nuonline',
    name: 'NU Online',
    emoji: '🟢',
    baseUrl: 'https://islam.nu.or.id',
    listPath: '/khutbah',
    contentPolicy: CONTENT_POLICIES.METADATA_ONLY,
    fullContentEligible: true,
    enabled: true,
    requestDelayMs: 1500,
    maxListingPages: 3,
    maxArticles: 50,
  }),
  Object.freeze({
    id: 'muhammadiyah',
    name: 'Muhammadiyah',
    emoji: '🔵',
    baseUrl: 'https://muhammadiyah.or.id',
    listPath: '/tag/khutbah/',
    contentPolicy: CONTENT_POLICIES.METADATA_ONLY,
    // Eligible hanya berarti BISA dibuka lewat opt-in eksplisit
    // FULL_CONTENT_SOURCES; bawaan tetap metadata_only.
    fullContentEligible: true,
    enabled: true,
    // Syarat Muhammadiyah melarang pengambilan otomatis berlebihan; pakai
    // jeda dan batas yang lebih kecil daripada sumber existing.
    requestDelayMs: 3000,
    maxListingPages: 2,
    maxArticles: 20,
  }),
  Object.freeze({
    id: 'mui',
    name: 'MUI',
    emoji: '🟡',
    baseUrl: 'https://mui.or.id',
    listPath: '/info-khutbah',
    contentPolicy: CONTENT_POLICIES.METADATA_ONLY,
    // Syarat MUI: penggunaan ulang wajib mencantumkan sumber dan tidak
    // menyesatkan konteks asli; tidak ada izin eksplisit penerbitan ulang
    // isi penuh massal, jadi bawaan metadata_only dan isi penuh hanya
    // lewat opt-in eksplisit FULL_CONTENT_SOURCES.
    fullContentEligible: true,
    enabled: true,
    // Batas sopan sama seperti Muhammadiyah.
    requestDelayMs: 3000,
    maxListingPages: 2,
    maxArticles: 20,
  }),
]);

export const SOURCE_BY_ID = Object.freeze(
  Object.fromEntries(SOURCE_REGISTRY.map((source) => [source.id, source])),
);

export function parseSourceIdList(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  return [...new Set(String(raw).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

/**
 * Menyelesaikan daftar sumber efektif dari environment.
 *
 * @param {{ enabledIds?: string[]|null, fullContentEnabled?: boolean,
 *   fullContentSourceIds?: string[]|null }} opts
 * @returns {{ sources: object[], unknownEnabledIds: string[],
 *   unknownFullContentIds: string[] }}
 */
export function resolveSources({
  enabledIds = null,
  fullContentEnabled = false,
  fullContentSourceIds = null,
} = {}) {
  const enabledSet = enabledIds === null
    ? new Set(SOURCE_REGISTRY.filter((s) => s.enabled).map((s) => s.id))
    : new Set(enabledIds);
  const fullSet = new Set(fullContentSourceIds || []);

  // Kompatibilitas lama: FULL_CONTENT_ENABLED=true hanya membuka NU Online.
  if (fullContentEnabled) fullSet.add('nuonline');

  const sources = SOURCE_REGISTRY.map((source) => {
    const wantsFull = fullSet.has(source.id);
    const contentPolicy = wantsFull && source.fullContentEligible
      ? CONTENT_POLICIES.FULL_TEXT_ALLOWED
      : source.contentPolicy;
    return Object.freeze({
      ...source,
      enabled: enabledSet.has(source.id),
      contentPolicy,
    });
  });

  return {
    sources,
    unknownEnabledIds: [...enabledSet].filter((id) => !SOURCE_BY_ID[id]),
    unknownFullContentIds: [...fullSet].filter((id) => !SOURCE_BY_ID[id]),
  };
}

export function findSource(sources, sourceId) {
  if (!sourceId) return null;
  const wanted = String(sourceId).trim().toLowerCase();
  return (sources || SOURCE_REGISTRY).find((source) => source.id === wanted) || null;
}

export function sourceByName(sources, name) {
  if (!name) return null;
  const wanted = String(name).trim().toLowerCase();
  return (sources || SOURCE_REGISTRY).find((source) => source.name.toLowerCase() === wanted) || null;
}

export function isFullTextAllowed(source) {
  return source?.contentPolicy === CONTENT_POLICIES.FULL_TEXT_ALLOWED;
}
