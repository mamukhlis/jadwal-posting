# Jadwal Posting

Aplikasi Windows pribadi untuk mengelola banyak akun Facebook Page dan
YouTube dalam sesi terisolasi, lalu menjadwalkan posting lewat penjadwalan
bawaan platform (Meta Business Suite dan YouTube Studio). Laptop boleh mati
setelah upload selesai karena jadwalnya disimpan oleh platform.

Status saat ini: **spike**. Yang sedang dibuktikan adalah fondasinya:

- Sidebar multi-akun hanya Facebook dan YouTube, tiap akun sesi login
  terisolasi sendiri.
- Panel Spike untuk uji login dan uji upload file di dalam sesi akun
  terpilih. Login selalu dilakukan sendiri oleh pemilik akun di halaman
  resmi platform, termasuk 2FA/captcha; aplikasi tidak meminta kata sandi
  di luar halaman resmi itu.
- Build installer Windows NSIS lewat GitHub Actions.

Belum ada fitur penjadwalan massal, antrean, atau autopost di versi spike
ini.

## Build Windows (GitHub Actions)

1. Buka tab **Actions** di repo ini.
2. Pilih workflow **Build Jadwal Posting (Windows)**.
3. Klik **Run workflow**, tunggu selesai, lalu unduh artefak
   `JadwalPosting-windows-x64-nsis` dan jalankan installernya.

Workflow hanya membangun installer; tidak menerbitkan Release.

## Pengembangan lokal

```bash
npm ci
npm run build
```

Ikon aplikasi tidak disimpan sebagai file biner di repo. Ikon digenerate
dari data base64 teks di `scripts/app-icon-data.json` oleh
`scripts/generate-app-icons.mjs`, yang berjalan otomatis di awal
`npm run build` dan sebagai langkah eksplisit di workflow sebelum build
Tauri. Hasil generate (`src-tauri/icons/*`, `browser-extension/icons/*.png`,
`public/logos/jadwal-posting-icon.png`) diabaikan git. Karena Rust
meng-embed sebagian ikon saat compile, jalankan generate ikon (atau
`npm run build`) sebelum menjalankan `cargo` langsung pada clone baru.

Build desktop lokal memakai konfigurasi `src-tauri/tauri.desktop.conf.json`
(sidecar fondasi fork masih dirujuk konfigurasi bundle, jadi binarinya
perlu diambil dulu dengan `node scripts/fetch-sing-box.mjs`).

## Asal-usul dan lisensi

Jadwal Posting adalah aplikasi terpisah yang dibangun dari salinan fork
Studio Kita, yang merupakan fork dari
[ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager)
(basis v0.9.7), berlisensi Apache License 2.0. Lihat `LICENSE` dan
`NOTICE`. Kode fondasi fork yang tidak dipakai permukaan spike (protokol
layanan lain, browser extension, sinkronisasi) masih ada di repo dan
disingkirkan bertahap; permukaan yang ditampilkan hanya multi-akun
Facebook/YouTube dan panel Spike.
