#!/usr/bin/env node
/**
 * Inisialisasi database SQLite dari nol (idempoten).
 *
 *   npm run db:init            -> buat data/khutbah.db + seluruh tabel/indeks
 *   npm run db:init -- <path>  -> tentukan path lain (opsional)
 *
 * Perintah aman dijalankan berulang kali: seluruh DDL memakai
 * `CREATE ... IF NOT EXISTS` sehingga tidak merusak data yang sudah ada.
 *
 * Tidak pernah membuat/menghapus database production tanpa diminta.
 */
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadEnv } from '../loadEnv.js';
import { ENV_KEYS } from '../config.js';
import { SOURCE_REGISTRY } from '../scraper/sources.js';
import { dedupeKeyFor } from '../utils/dedupe.js';

export { dedupeKeyFor };

const SCHEMA_PATH = fileURLToPath(new URL('./schema.sql', import.meta.url));

/** Path file schema.sql (untuk tes/dokumentasi). */
export function getSchemaPath() {
  return SCHEMA_PATH;
}

/** Isi skema SQLite. */
export function readSchema() {
  return readFileSync(SCHEMA_PATH, 'utf8');
}

function tableColumns(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
}

function addColumnIfMissing(db, table, column, definition) {
  if (!tableColumns(db, table).has(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}

/**
 * Migrasi aditif multi-sumber untuk database lama. Hanya menambah tabel,
 * kolom, dan indeks; tidak menghapus/menulis ulang favorit maupun riwayat.
 */
export function migrateMultiSource(db) {
  addColumnIfMissing(db, 'articles', 'source_id', "TEXT NOT NULL DEFAULT 'nuonline'");
  addColumnIfMissing(db, 'articles', 'external_id', 'TEXT');
  addColumnIfMissing(db, 'articles', 'canonical_url', 'TEXT');
  addColumnIfMissing(db, 'articles', 'dedupe_key', 'TEXT');
  const contentPolicyAdded = addColumnIfMissing(db, 'articles', 'content_policy', "TEXT NOT NULL DEFAULT 'metadata_only'");
  addColumnIfMissing(db, 'sync_logs', 'source_id', 'TEXT');

  const now = new Date().toISOString();
  const upsertSource = db.prepare(`
    INSERT INTO sources (id, name, base_url, content_policy, enabled, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      base_url = excluded.base_url,
      updated_at = excluded.updated_at
  `);
  for (const source of SOURCE_REGISTRY) {
    upsertSource.run(
      source.id,
      source.name,
      source.baseUrl,
      source.contentPolicy,
      source.enabled ? 1 : 0,
      now,
      now,
    );
  }

  db.exec(`
    UPDATE articles
    SET source_id = CASE
          WHEN lower(source) = 'muhammadiyah' THEN 'muhammadiyah'
          WHEN lower(source) = 'mui' THEN 'mui'
          ELSE 'nuonline'
        END
    WHERE source_id IS NULL OR trim(source_id) = '' OR source_id = 'nuonline';
    UPDATE articles SET canonical_url = url
    WHERE canonical_url IS NULL OR trim(canonical_url) = '';
    UPDATE articles
    SET content_policy = CASE
          WHEN content IS NOT NULL AND length(trim(content)) > 0 THEN 'full_text_allowed'
          ELSE 'metadata_only'
        END
    WHERE content_policy IS NULL OR trim(content_policy) = '';
    UPDATE sync_logs SET source_id = 'nuonline'
    WHERE source_id IS NULL OR trim(source_id) = '';
  `);

  if (contentPolicyAdded) {
    db.exec(`
      UPDATE articles
      SET content_policy = CASE
            WHEN content IS NOT NULL AND length(trim(content)) > 0 THEN 'full_text_allowed'
            ELSE 'metadata_only'
          END
    `);
  }

  const missingDedupe = db
    .prepare('SELECT id, title, author FROM articles WHERE dedupe_key IS NULL OR trim(dedupe_key) = ?')
    .all('');
  const updateDedupe = db.prepare('UPDATE articles SET dedupe_key = ? WHERE id = ?');
  for (const row of missingDedupe) {
    updateDedupe.run(dedupeKeyFor(row.title, row.author), row.id);
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS articles_source_canonical_key
      ON articles (source_id, canonical_url);
    CREATE UNIQUE INDEX IF NOT EXISTS articles_source_external_key
      ON articles (source_id, external_id)
      WHERE external_id IS NOT NULL AND trim(external_id) <> '';
    CREATE INDEX IF NOT EXISTS articles_source_published_idx
      ON articles (source_id, published_at DESC);
    CREATE INDEX IF NOT EXISTS articles_dedupe_key_idx
      ON articles (dedupe_key);
    CREATE INDEX IF NOT EXISTS sync_logs_source_started_idx
      ON sync_logs (source_id, started_at DESC);
  `);
  return true;
}

/** Menerapkan seluruh DDL skema + migrasi aditif. Idempoten. */
export function applySchema(db) {
  db.exec(readSchema());
  migrateMultiSource(db);
  return true;
}

/**
 * Membuka (atau membuat) database SQLite pada `dbPath`, menyiapkan direktori,
 * dan menerapkan skema. Idempoten.
 *
 * @param {{ dbPath: string, logger?: object }} opts
 * @returns {{ db: DatabaseSync, path: string }}
 */
export function initDatabase({ dbPath, logger } = {}) {
  const path = dbPath || `data/khutbah.db`;
  const isMemory = path === ':memory:';
  if (!isMemory) {
    mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  // WAL lebih tahan terhadap crash dan ramah pembaca paralel; diabaikan untuk
  // database in-memory.
  if (!isMemory) {
    try {
      db.exec('PRAGMA journal_mode = WAL');
    } catch (err) {
      logger?.warn?.('[DB:INIT] WAL tidak tersedia, memakai mode default', { error: err?.message });
    }
  }
  db.exec('PRAGMA busy_timeout = 5000');
  applySchema(db);
  logger?.info?.(`[DB:INIT] Siap: ${isMemory ? ':memory:' : resolve(path)}`);
  return { db, path };
}

/** Ringkasan tabel & indeks (dipakai CLI/verifikasi). */
export function summarize(db) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);
  return { tables, indexes };
}

function main() {
  loadEnv();
  const cliPath = process.argv.slice(2).find((a) => !a.startsWith('-'));
  const dbPath = cliPath || process.env[ENV_KEYS.sqliteDbPath] || 'data/khutbah.db';

  const { db, path } = initDatabase({ dbPath });
  const { tables, indexes } = summarize(db);
  const fk = db.prepare('PRAGMA foreign_keys').get();

  process.stdout.write('\nDATABASE SQLITE — INISIALISASI\n');
  process.stdout.write('==============================\n');
  process.stdout.write(`Path       : ${path === ':memory:' ? path : resolve(path)}\n`);
  process.stdout.write(`Foreign key: ${fk?.foreign_keys ? 'aktif' : 'NONAKTIF'}\n`);
  process.stdout.write(`Tabel (${tables.length})  : ${tables.join(', ')}\n`);
  process.stdout.write(`Indeks (${indexes.length}) : ${indexes.join(', ')}\n`);
  process.stdout.write('\nSelesai — database siap dipakai (aman dijalankan ulang).\n');
  db.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
