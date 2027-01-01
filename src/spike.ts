// Panel Spike Jadwal Posting: sidebar dua bagian (Facebook / YouTube) dan
// panel uji login + upload. Semua teks permukaan ini Bahasa Indonesia.
// Spike tidak pernah menekan tombol jadwal/posting di halaman platform;
// tombol itu selalu ditekan Andro sendiri.
import { invoke } from "@tauri-apps/api/core";
import { escapeHtml } from "./i18n";
import type { AccountRecord, ManagerSnapshot, ProviderInfo } from "./types";
import "./spike.css";

export const SPIKE_PROVIDER_IDS = ["facebook", "youtube"] as const;

export function isSpikeProviderId(providerId: string | null | undefined): boolean {
  return providerId === "facebook" || providerId === "youtube";
}

export function spikeProviderLabel(providerId: string): string {
  return providerId === "facebook" ? "Facebook" : providerId === "youtube" ? "YouTube" : providerId;
}

// Status jujur: aplikasi belum punya deteksi login khusus Facebook/YouTube,
// jadi status hanya menyatakan yang benar-benar diketahui aplikasi.
export function spikeAccountStatus(state: ManagerSnapshot, acc: AccountRecord): string {
  if (state.activeAccount?.providerId === acc.providerId && state.activeAccount?.uuid === acc.uuid) {
    return "Sedang dibuka";
  }
  if (state.switchingAccount?.providerId === acc.providerId && state.switchingAccount?.uuid === acc.uuid) {
    return "Sedang dibuka…";
  }
  if (acc.authState === "authenticated") {
    return "Terdeteksi login";
  }
  if (state.warmAccounts.some((k) => k.providerId === acc.providerId && k.uuid === acc.uuid)) {
    return "Terbuka, tidur saat tidak aktif";
  }
  return "Belum dibuka";
}

function accountInitial(alias: string): string {
  return Array.from(alias.trim())[0]?.toUpperCase() ?? "A";
}

function renderAccountRow(state: ManagerSnapshot, acc: AccountRecord): string {
  const active =
    state.activeAccount?.providerId === acc.providerId && state.activeAccount?.uuid === acc.uuid;
  const status = spikeAccountStatus(state, acc);
  return `
    <div class="spike-acc-row ${active ? "active" : ""}" data-provider-id="${escapeHtml(acc.providerId)}" data-switch-uuid="${escapeHtml(acc.uuid)}" title="Buka akun ${escapeHtml(acc.alias)}">
      <span class="spike-acc-avatar" aria-hidden="true">${escapeHtml(accountInitial(acc.alias))}</span>
      <span class="spike-acc-body">
        <span class="spike-acc-name">${escapeHtml(acc.alias)}</span>
        <span class="spike-acc-status">${escapeHtml(status)}</span>
      </span>
      <span class="spike-acc-ops">
        <button class="spike-icon-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-rename-uuid="${escapeHtml(acc.uuid)}" title="Ubah nama akun" type="button">Ubah</button>
        <button class="spike-icon-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" title="Hapus akun dari aplikasi" type="button">Hapus</button>
      </span>
    </div>
  `;
}

function renderProviderSection(
  state: ManagerSnapshot,
  provider: ProviderInfo,
  query: string
): string {
  const accounts = state.accounts.filter(
    (a) =>
      a.providerId === provider.id &&
      (!query || a.alias.toLowerCase().includes(query))
  );
  const total = state.accounts.filter((a) => a.providerId === provider.id).length;
  const entryLabel =
    provider.id === "facebook" ? "Meta Business Suite" : "YouTube Studio";
  return `
    <section class="spike-section" aria-label="Akun ${escapeHtml(provider.shortName)}">
      <div class="spike-section-head">
        <span class="spike-section-badge ${escapeHtml(provider.id)}" aria-hidden="true">${escapeHtml(accountInitial(provider.shortName))}</span>
        <span class="spike-section-title">${escapeHtml(provider.shortName)}</span>
        <span class="spike-section-count">${total}</span>
        <button class="spike-add-btn" data-desktop-add-provider="${escapeHtml(provider.id)}" title="Tambah akun ${escapeHtml(provider.shortName)}" type="button">+ Tambah Akun</button>
      </div>
      <div class="spike-section-sub">Login sendiri di ${escapeHtml(entryLabel)}; sesi tiap akun terisolasi.</div>
      ${
        accounts.length === 0
          ? `<div class="spike-empty">${query ? "Tidak ada akun yang cocok dengan pencarian." : `Belum ada akun ${escapeHtml(provider.shortName)}. Tekan + Tambah Akun, beri nama, lalu login sendiri.`}</div>`
          : accounts.map((acc) => renderAccountRow(state, acc)).join("")
      }
    </section>
  `;
}

export function renderSpikeSidebar(state: ManagerSnapshot, query: string): string {
  const q = query.trim().toLowerCase();
  const providers = SPIKE_PROVIDER_IDS.map((id) =>
    state.providers.find((p) => p.id === id)
  ).filter((p): p is ProviderInfo => Boolean(p));
  return `
    <div class="spike-sidebar">
      ${providers.map((p) => renderProviderSection(state, p, q)).join("")}
      <div class="spike-sidebar-note">
        Akun tidak aktif ditidurkan agar RAM ringan. Aplikasi tidak meminta
        atau menyimpan kata sandi di luar halaman login resmi platform.
      </div>
    </div>
  `;
}

// ---------- Panel Spike (uji login + upload) ----------

interface SpikeUploadResult {
  ok: boolean;
  steps: string[];
  finalUrl: string | null;
  detail: string;
}

interface SpikeFile {
  name: string;
  type: string;
  size: number;
  base64: string;
}

const JOURNAL_STORAGE_KEY = "jadwal_posting_spike_journal";
const SPIKE_MAX_FILE_BYTES = 25 * 1024 * 1024;
const SPIKE_WARN_FILE_BYTES = 10 * 1024 * 1024;

let selectedAccountKey = "";
let selectedFile: SpikeFile | null = null;
let spikeBusy = false;
let journal: string[] = loadJournal();

function loadJournal(): string[] {
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === "string").slice(-200);
    }
  } catch {
    // jurnal lokal tidak wajib; abaikan bila penyimpanan gagal
  }
  return [];
}

function saveJournal(): void {
  try {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journal.slice(-200)));
  } catch {
    // abaikan
  }
}

function journalTime(): string {
  return new Date().toLocaleString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function pushJournal(lines: string[]): void {
  for (const line of lines) {
    journal.push(`[${journalTime()}] ${line}`);
  }
  journal = journal.slice(-200);
  saveJournal();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} byte`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function accountKeyOf(acc: AccountRecord): string {
  return `${acc.providerId}:${acc.uuid}`;
}

function resolveSelectedAccount(state: ManagerSnapshot): AccountRecord | null {
  const accounts = state.accounts.filter((a) => isSpikeProviderId(a.providerId));
  const selected = accounts.find((a) => accountKeyOf(a) === selectedAccountKey);
  if (selected) return selected;
  const active = accounts.find(
    (a) =>
      state.activeAccount?.providerId === a.providerId &&
      state.activeAccount?.uuid === a.uuid
  );
  return active ?? accounts[0] ?? null;
}

export function renderSpikeStage(state: ManagerSnapshot): string {
  const accounts = state.accounts.filter((a) => isSpikeProviderId(a.providerId));
  const selected = resolveSelectedAccount(state);
  if (selected) selectedAccountKey = accountKeyOf(selected);
  const canRun = Boolean(selected && selectedFile && !spikeBusy);
  return `
    <main class="wx-stage spike-stage">
      <div class="spike-stage-inner">
        <section class="spike-card">
          <h1 class="spike-title">Spike Uji Login + Upload</h1>
          <p class="spike-desc">
            Panel ini membuktikan tiga hal di Windows Andro: akun Facebook dan
            YouTube bisa login di sesi terisolasi, sesi bertahan setelah
            aplikasi ditutup-buka, dan file video kecil bisa masuk ke halaman
            upload platform. Spike <strong>tidak</strong> menjadwalkan atau
            memposting otomatis — tombol jadwal/posting di halaman platform
            selalu Andro yang menekan.
          </p>
        </section>

        <section class="spike-card">
          <h2>1. Akun</h2>
          ${
            accounts.length === 0
              ? `<p class="spike-desc">Belum ada akun. Tambah satu akun Facebook dan satu akun YouTube dari sidebar kiri, lalu login sendiri di halaman resmi platform (termasuk 2FA/captcha).</p>`
              : `<div class="spike-acc-list">
                  ${accounts
                    .map((acc) => {
                      const isSelected = selected && accountKeyOf(acc) === accountKeyOf(selected);
                      return `
                        <div class="spike-acc-line ${isSelected ? "selected" : ""}">
                          <span class="spike-section-badge ${escapeHtml(acc.providerId)}" aria-hidden="true">${escapeHtml(accountInitial(spikeProviderLabel(acc.providerId)))}</span>
                          <span class="spike-acc-body">
                            <span class="spike-acc-name">${escapeHtml(acc.alias)}</span>
                            <span class="spike-acc-status">${escapeHtml(spikeProviderLabel(acc.providerId))} · ${escapeHtml(spikeAccountStatus(state, acc))}</span>
                          </span>
                          <button class="spike-btn" data-spike-select="${escapeHtml(accountKeyOf(acc))}" type="button" ${spikeBusy ? "disabled" : ""}>${isSelected ? "Terpilih" : "Pilih"}</button>
                          <button class="spike-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-switch-uuid="${escapeHtml(acc.uuid)}" type="button" ${spikeBusy ? "disabled" : ""}>Buka akun</button>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>

        <section class="spike-card">
          <h2>2. File video kecil</h2>
          <div class="spike-file-row">
            <label class="spike-btn" for="spike-file-input">Pilih file video</label>
            <input id="spike-file-input" type="file" accept="video/*,.mp4,.mov,.webm" hidden ${spikeBusy ? "disabled" : ""} />
            <span class="spike-file-name">${
              selectedFile
                ? `${escapeHtml(selectedFile.name)} · ${escapeHtml(formatBytes(selectedFile.size))}`
                : "Belum ada file dipilih. Pakai video uji kecil di bawah 10 MB."
            }</span>
          </div>
          ${
            selectedFile && selectedFile.size > SPIKE_WARN_FILE_BYTES
              ? `<div class="spike-warn" style="margin-top:10px;">File ini di atas 10 MB. Injeksi skrip memuat seluruh file ke memori halaman, jadi untuk spike pakai file yang lebih kecil agar hasil ujinya bersih. Batas keras ${formatBytes(SPIKE_MAX_FILE_BYTES)}.</div>`
              : ""
          }
          <div class="spike-actions">
            <button id="spike-run-btn" class="spike-btn primary" type="button" ${canRun ? "" : "disabled"}>
              ${spikeBusy ? "Sedang menguji…" : "Uji upload ke akun terpilih"}
            </button>
            <button id="spike-retry-btn" class="spike-btn" type="button" ${canRun ? "" : "disabled"}>
              Coba injeksi lagi (tanpa navigasi ulang)
            </button>
            <button class="spike-btn" data-desktop-tab="chats" type="button">Lihat halaman akun</button>
          </div>
          <p class="spike-desc" style="margin-top:10px;">
            "Uji upload" membuka halaman upload platform di sesi akun terpilih
            lalu mencoba memasukkan file ke input upload-nya. Bila input file
            belum tampil, jurnal menjelaskan langkah manualnya (mis. klik Buat
            reel / Buat → Upload video di halaman akun), setelah itu kembali
            ke panel ini dan tekan "Coba injeksi lagi" — file dan akun tetap
            terpilih. Sesudah uji, tekan "Lihat halaman akun" untuk memeriksa
            nama file/pratinjau di halaman platform.
          </p>
        </section>

        <section class="spike-card">
          <h2>3. Jurnal langkah</h2>
          <pre class="spike-journal" id="spike-journal">${escapeHtml(
            journal.length > 0
              ? journal.join("\n")
              : "Jurnal masih kosong. Hasil tiap uji upload tercatat di sini dan bisa disalin untuk dikirim ke Muse."
          )}</pre>
          <div class="spike-actions">
            <button id="spike-copy-journal-btn" class="spike-btn" type="button" ${journal.length === 0 ? "disabled" : ""}>Salin jurnal</button>
            <button id="spike-clear-journal-btn" class="spike-btn" type="button" ${journal.length === 0 || spikeBusy ? "disabled" : ""}>Hapus jurnal</button>
          </div>
        </section>
      </div>
    </main>
  `;
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function bindSpikeEvents(
  state: ManagerSnapshot,
  deps: { rerender: () => void }
): void {
  document.querySelectorAll<HTMLButtonElement>("[data-spike-select]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedAccountKey = btn.dataset.spikeSelect ?? "";
      deps.rerender();
    });
  });

  const fileInput = document.querySelector<HTMLInputElement>("#spike-file-input");
  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > SPIKE_MAX_FILE_BYTES) {
      pushJournal([
        `File ditolak sebelum uji: ${file.name} (${formatBytes(file.size)}) melebihi batas keras ${formatBytes(SPIKE_MAX_FILE_BYTES)}. Pakai video kecil di bawah 10 MB.`,
      ]);
      selectedFile = null;
      deps.rerender();
      return;
    }
    try {
      const base64 = await fileToBase64(file);
      selectedFile = {
        name: file.name,
        type: file.type || "video/mp4",
        size: file.size,
        base64,
      };
      pushJournal([`File dipilih: ${file.name} (${formatBytes(file.size)}, ${selectedFile.type}).`]);
    } catch (err) {
      pushJournal([`Gagal membaca file ${file.name}: ${String(err)}`]);
      selectedFile = null;
    }
    deps.rerender();
  });

  const runUpload = async (navigate: boolean) => {
    if (spikeBusy) return;
    const acc = resolveSelectedAccount(state);
    if (!acc || !selectedFile) return;
    spikeBusy = true;
    pushJournal([
      `${navigate ? "Uji upload" : "Coba injeksi lagi"} dimulai: akun ${acc.alias} (${spikeProviderLabel(acc.providerId)}), file ${selectedFile.name}.`,
    ]);
    deps.rerender();
    try {
      const result = await invoke<SpikeUploadResult>("spike_upload_test", {
        providerId: acc.providerId,
        uuid: acc.uuid,
        fileName: selectedFile.name,
        mimeType: selectedFile.type,
        fileBase64: selectedFile.base64,
        navigate,
      });
      pushJournal(result.steps);
      pushJournal([
        `Hasil: ${result.ok ? "BERHASIL masuk input upload" : "BELUM berhasil"} — ${result.detail}${result.finalUrl ? ` URL terakhir: ${result.finalUrl}` : ""}`,
      ]);
    } catch (err) {
      pushJournal([
        `Uji upload gagal sebelum/saat memanggil backend: ${String(err)}. Catat pesan ini persis dan screenshot panel Spike.`,
      ]);
    } finally {
      spikeBusy = false;
      deps.rerender();
    }
  };

  document
    .querySelector<HTMLButtonElement>("#spike-run-btn")
    ?.addEventListener("click", () => void runUpload(true));
  document
    .querySelector<HTMLButtonElement>("#spike-retry-btn")
    ?.addEventListener("click", () => void runUpload(false));

  document
    .querySelector<HTMLButtonElement>("#spike-copy-journal-btn")
    ?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      const text = journal.join("\n");
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Jurnal tersalin";
      } catch {
        const pre = document.querySelector<HTMLElement>("#spike-journal");
        if (pre) {
          const range = document.createRange();
          range.selectNodeContents(pre);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        }
        btn.textContent = "Jurnal terpilih, tekan Ctrl+C";
      }
      window.setTimeout(() => deps.rerender(), 1800);
    });

  document
    .querySelector<HTMLButtonElement>("#spike-clear-journal-btn")
    ?.addEventListener("click", () => {
      journal = [];
      saveJournal();
      deps.rerender();
    });
}
