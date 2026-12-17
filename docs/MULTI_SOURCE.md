# Multi-Sumber Bot Khutbah Jumat

Dokumen ini mencatat Fase 0–1 (fondasi adapter + migrasi database) dan
adapter Muhammadiyah metadata-only. Nama repo tetap `Khotbah-Jumat-NU`.

## Prinsip: metadata-first

Sumber baru secara bawaan hanya menyimpan:

- judul, penulis (bila tersedia), tanggal, dan kategori;
- cuplikan pendek maksimal 400 karakter;
- gambar bila tersedia;
- URL/tautan artikel asli dan atribusi sumber.

Isi penuh dan PDF hanya dibuka per sumber bila izin penggunaan konten jelas.
Menu utama adalah pemilih sumber: Semua Sumber (bila lebih dari satu sumber
aktif) atau satu sumber aktif; Cari dan Terbaru terfilter per sumber,
sedangkan favorit dan riwayat tetap lintas sumber. Daftar dan halaman
artikel menampilkan label sumber.

## Menu sumber

```text
🌐 Semua Sumber
🟢 NU Online        🔵 Muhammadiyah
🔖 Favorit          📚 Riwayat
ℹ️ Tentang Bot
```

Memilih sumber membuka submenu `📚 Sumber: <nama>` berisi
`🔎 Cari di <nama>`, `🆕 Terbaru dari <nama>`, dan `⬅️ Ganti Sumber`
(untuk Semua Sumber labelnya `🔎 Cari Khutbah` / `🆕 Khutbah Terbaru`).
Tombol sumber dibangun dinamis dari sumber aktif (`SOURCES_ENABLED`),
jadi sumber masa depan tinggal ditambah ke registri. Bila hanya satu
sumber aktif, tombol sumber itu tetap tampil tanpa Semua Sumber agar
asal materi tetap jelas dan navigasinya konsisten.

Pilihan sumber disimpan di session in-memory per pengguna (TTL sama
dengan state pencarian), sehingga kata kunci yang diketik setelah prompt
pencarian dan pagination hasil tetap terfilter sumber yang sama. Bila
session hilang karena restart/TTL, pencarian kembali ke Semua Sumber.
Perintah langsung `/search` dan `/latest`, serta callback lama
`menu:search`/`menu:latest` dari pesan lama, selalu berarti Semua
Sumber. ID sumber tak dikenal pada callback juga diperlakukan sebagai
Semua Sumber, tidak pernah diteruskan mentah ke query; filter database
memakai parameter binding.

## Audit Fase 0

### NU Online (`nuonline`) — sumber existing

- Listing: `https://islam.nu.or.id/khutbah`.
- Kebijakan bawaan `metadata_only`.
- Saklar lama `FULL_CONTENT_ENABLED=true` hanya berlaku untuk NU Online dan
  hanya boleh dipakai setelah izin penggunaan konten dipastikan pemilik.
- `npm run sync:full` tetap khusus indeks penuh NU Online.

### Muhammadiyah (`muhammadiyah`) — metadata-only secara bawaan

Temuan audit syarat penggunaan Muhammadiyah.or.id:

- pengambilan data otomatis secara berlebihan dilarang;
- pengutipan/pembagian untuk informasi, pendidikan, dakwah, dan tujuan
  nonkomersial diperbolehkan dengan mencantumkan penulis bila tersedia,
  menyebutkan Muhammadiyah.or.id sebagai sumber, dan menyertakan tautan
  halaman asli;
- penerbitan ulang dalam jumlah besar memerlukan izin tertulis.

Konsekuensi implementasi (bawaan, tanpa opt-in pemilik bot):

- kebijakan `metadata_only`; `FULL_CONTENT_ENABLED` lama tidak pernah
  membuka Muhammadiyah;
- `content`, `khutbah_1`, dan `khutbah_2` selalu `null`;
- cuplikan dibatasi maksimal 400 karakter;
- PDF tidak ditampilkan dan handler PDF menolak artikel metadata-only;
- discovery memakai arsip tag `https://muhammadiyah.or.id/tag/khutbah/`
  karena arsip itu tercampur khutbah hari raya, gerhana, nikah, dan artikel
  lain, lalu difilter ketat khusus khutbah Jumat;
- batas sopan bawaan: jeda minimal 3 detik, maksimal 2 halaman listing, dan
  maksimal 20 artikel per siklus (atau lebih kecil bila konfigurasi global
  lebih kecil);
- robots.txt diperiksa per domain sebelum listing dan artikel. Isi
  `robots.txt` Muhammadiyah belum terverifikasi saat audit browser, jadi
  runtime tetap wajib menghormatinya dan membatalkan sumber itu bila listing
  dilarang.

## Konfigurasi

```env
# Default bila kosong: nuonline,muhammadiyah
SOURCES_ENABLED=nuonline,muhammadiyah

# Legacy: hanya membuka NU Online, tidak pernah Muhammadiyah.
FULL_CONTENT_ENABLED=false

# Opt-in eksplisit isi penuh per sumber. Tanpa baris ini semua sumber
# tetap metadata_only.
FULL_CONTENT_SOURCES=

# Mode pribadi: bot hanya melayani owner (TELEGRAM_USER_ID).
PRIVATE_MODE=false
```

### Isi penuh opt-in untuk penggunaan pribadi

Pemilik bot dapat membuka isi penuh per sumber secara eksplisit, misalnya
untuk bot pribadi yang hanya dipakai sendiri:

```env
PRIVATE_MODE=true
TELEGRAM_USER_ID=<id-telegram-owner>
FULL_CONTENT_SOURCES=nuonline,muhammadiyah
```

Perilakunya:

- `PRIVATE_MODE=true` membatasi seluruh bot hanya untuk owner
  (`TELEGRAM_USER_ID`, boleh daftar dipisah koma); pengguna lain menerima
  penolakan singkat. Tanpa owner ID bot tidak dijalankan (fail-closed).
- Sumber yang disebut di `FULL_CONTENT_SOURCES` menjadi
  `full_text_allowed`: badan artikel disimpan (`content`,
  `khutbah_1`/`khutbah_2` dipisah pada penanda Khutbah Pertama/Kedua),
  ditampilkan penuh di Telegram (terpecah per batas pesan) dengan tombol
  PDF, dan atribusi penulis/sumber/tautan asli selalu tampil.
- Artikel lama yang tersimpan metadata-only terisi penuh pada sync
  berikutnya setelah opt-in; mematikan opt-in lalu sync ulang
  membersihkan isi tersimpan dan tampilan kembali cuplikan.
- Ini keputusan pemilik bot: syarat penggunaan sumber (termasuk izin
  tertulis Muhammadiyah untuk penerbitan ulang jumlah besar) tetap
  berlaku bila bot dibuka publik atau dibagikan ke orang lain.

Menonaktifkan Muhammadiyah tanpa mengubah kode:

```env
SOURCES_ENABLED=nuonline
```

ID sumber tidak dikenal menghasilkan error konfigurasi yang jelas.

## Sinkronisasi

```bash
npm run sync                    # semua sumber aktif, berurutan
npm run sync -- muhammadiyah    # satu sumber
npm run sync -- nuonline        # satu sumber
```

Di Telegram, admin dapat memakai `/sync`, `/sync nuonline`, atau
`/sync muhammadiyah`. Satu sumber gagal tidak menggagalkan sumber lain.
Setiap sumber menulis baris `sync_logs` sendiri dengan `source_id`.

## Migrasi database

Migrasi bersifat aditif dan idempoten, dijalankan oleh `npm run db:init`
dan saat boot:

- tabel baru `sources`;
- kolom baru `articles.source_id`, `external_id`, `canonical_url`,
  `dedupe_key`, dan `content_policy`;
- kolom baru `sync_logs.source_id`;
- artikel lama di-backfill ke `nuonline`, `canonical_url = url`, dan
  kebijakan sesuai ada/tidaknya isi penuh lama;
- indeks unik `(source_id, canonical_url)`, unik parsial
  `(source_id, external_id)`, serta indeks sumber/tanggal dan dedupe;
- ID artikel, favorit, dan riwayat lama tidak diubah.

## Deploy Termux yang aman (setelah push)

1. Backup database, misalnya salin `data/khutbah.db` ke folder `backup/`
   dengan tanggal, saat bot berhenti.
2. Pastikan hanya satu instance bot memakai token yang sama.
3. `git pull`, lalu `npm ci` bila dependency berubah.
4. `npm run db:init` untuk migrasi aditif.
5. Uji sinkronisasi terbatas satu sumber dulu:
   `npm run sync -- muhammadiyah`.
6. Jalankan bot dan tes `/start`, pencarian, artikel Muhammadiyah,
   favorit, `/tentang`, dan admin `/sync muhammadiyah`.
7. Restart lewat PM2 bila dipakai, lalu verifikasi bot membalas.

Rollback tercepat: set `SOURCES_ENABLED=nuonline` dan restart. Bila perlu
kembali ke kode sebelumnya, checkout commit lama; database hasil migrasi
aditif tetap dapat dipakai karena kolom/tabel baru hanya tambahan.
