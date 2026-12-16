import { createHash } from 'node:crypto';

function normalizeDedupePart(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Kunci dedupe lintas sumber dari judul + penulis ternormalisasi. */
export function dedupeKeyFor(title, author) {
  const normalized = `${normalizeDedupePart(title)}\n${normalizeDedupePart(author)}`;
  return createHash('sha256').update(normalized).digest('hex');
}
