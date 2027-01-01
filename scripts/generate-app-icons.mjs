// Menulis file icon biner Jadwal Posting dari data base64 (app-icon-data.json).
// Diperlukan karena icon .png/.ico/.icns tidak bisa di-upload sebagai teks;
// script ini jalan otomatis di awal `npm run build` (beforeBuildCommand Tauri),
// jadi installer selalu memakai icon kalender + putar Jadwal Posting.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(join(root, "scripts", "app-icon-data.json"), "utf8"));
const iconsDir = join(root, "src-tauri", "icons");

let count = 0;
for (const [relativePath, base64] of Object.entries(data.files)) {
  const target = join(iconsDir, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(base64, "base64"));
  count += 1;
}
console.log(`generate-app-icons: ${count} file icon ditulis ke src-tauri/icons`);

// Ikon browser-extension (di-embed Rust lewat include_bytes! di
// browser_bridge.rs) memakai ikon Jadwal Posting yang sama.
for (const [name, source] of [["32.png", "32x32.png"], ["64.png", "64x64.png"], ["128.png", "128x128.png"]]) {
  const base64 = data.files[source];
  if (!base64) continue;
  const target = join(root, "browser-extension", "icons", name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(base64, "base64"));
}
console.log("generate-app-icons: browser-extension/icons/{32,64,128}.png ditulis");

// Ikon yang sama untuk di dalam aplikasi (logo top bar, modal akun, profil):
// PNG 128x128 cukup tajam untuk tampil 30-44px di layar HiDPI dan ringan.
// Ditulis ke public/ agar ikut terbundel Vite; file hasil generate ini
// diabaikan git (lihat .gitignore) karena sumbernya app-icon-data.json.
const inAppIcon = data.files["128x128.png"];
if (inAppIcon) {
  const target = join(root, "public", "logos", "jadwal-posting-icon.png");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(inAppIcon, "base64"));
  console.log("generate-app-icons: public/logos/jadwal-posting-icon.png ditulis");
}
