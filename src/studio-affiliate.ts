// Studio Affiliate — studio kedua untuk konten affiliate realistis.
//
// Inti: Clone Motion Video. Video referensi (link TikTok/YouTube/link
// langsung dan/atau file video gerakan) menentukan gerakan, timing, dan
// gerakan kamera; foto produk (file dan/atau link produk) menentukan
// produk yang harus persis sama (product lock); foto karakter/model
// manusia opsional menentukan siapa yang memperagakan. Mesin generate
// tetap akun Muse Andro sendiri ("Muse Video 2.0" per akun, dropdown
// yang sama dengan Studio Utama) lewat command `send_direct_message`
// yang sudah ada — tanpa API model eksternal, tanpa kredit/coin.
//
// Mode kedua: Iklan Produk Sinematik. Foto produk + mood sinematik →
// storyboard JSON terstruktur dari akun MV 2.0 terpilih (repair sekali,
// editor manual, gerbang persetujuan) → SATU generate visual bersih
// product-hero faceless tanpa teks overlay/logo karangan/musik →
// Editor final di VPS memasang headline/CTA/disclosure/label konsep
// secara deterministik (command `cinematic_render_final`). Mode dan
// preferensi sinematik tersimpan terpisah
// (localStorage `studio_affiliate_cinematic_prefs_v1`); job-nya masuk
// riwayat Hasil yang sama dengan kind "cinematic".
//
// Mode ketiga: Foto Produk Lifestyle. Foto produk + scene multi-pilih
// + mood + pilihan model (tanpa model/tangan saja/model sopan) →
// rencana set foto 4/6/9 yang disetujui Andro → SATU dispatch generate
// GAMBAR (bukan MV 2.0 video) ke akun Muse terpilih dengan product
// lock ketat dan tanpa teks promosi dilukis model. Tiap scene bisa
// diulangi sendiri sebagai job foto tunggal. Preferensi tersimpan
// terpisah (localStorage `studio_affiliate_lifestyle_prefs_v1`);
// job-nya kind "lifestyle" dan galeri Hasilnya tidak tercampur mode
// video. Tanpa backend/command baru.
//
// Panel ini hanya dirender saat tab Studio Affiliate aktif (lazy), tidak
// menambah dependensi, dan riwayat Hasilnya terpisah dari Studio Utama
// (localStorage `studio_affiliate_jobs_v1`). Status jujur sama seperti
// Studio Utama: gambar diam = "Baru gambar — belum video" sampai file
// video sungguhan tiba, dengan tombol "Lanjutkan jadi video".
import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, t, tBackend } from "./i18n";
import type {
  DirectApprovalRequest,
  GroupMediaAttachment,
  ManagerSnapshot,
} from "./types";
import {
  DURATIONS,
  RATIOS,
  accountDisplayName,
  affiliateNoSubtitleEnabled,
  accountStatusText,
  effectiveMediaKind,
  ensureFontPreviewLoaded,
  fontPanelHtml,
  hasVideoMedia,
  jobProgressHtml,
  mediaHtml,
  jobResyncHtml,
  mergeMedia,
  modelFieldHtml,
  readinessWarningHtml,
  museAccounts,
  selectedAccountUuid,
  selectedFontPalette,
  selectedFontPreset,
  setSelectedAccountUuid,
  statusLabel,
  studioCustomAccent,
  studioFontMode,
  studioThemeMode,
  themeStyleAttr,
  typographyLines,
  type StudioHost,
  type StudioJobStatus,
} from "./studio";
import { collectJobMessages, nextDispatchAcrossStudios } from "./job-progress";
import {
  bindVpsEvents,
  formatVpsSize,
  pickVideoMedia,
  vpsConnected,
  vpsConnection,
  vpsJobHtml,
  vpsPanelHtml,
} from "./vps";
import { FAEDAH_TRANSITIONS, type FaedahTransitionId } from "./faedah-logic";
import {
  CINEMATIC_MOODS,
  DEFAULT_CONCEPT_LABEL_TEXT,
  DEFAULT_DISCLOSURE_TEXT,
  buildCinematicContinueCommand,
  buildCinematicGenerateCommand,
  buildCinematicStoryboardCommand,
  cinematicApprovalSignature,
  cinematicMoodById,
  cinematicShotTotalSec,
  defaultCinematicShots,
  normalizeShotTiming,
  parseCinematicStoryboard,
  type CinematicPromptInput,
  type CinematicShot,
} from "./cinematic-logic";
import {
  isVideoStillSettling,
  observeJobOutcome,
  readinessFor,
} from "./video-readiness";
import {
  LIFESTYLE_COUNTS,
  LIFESTYLE_MODELS,
  LIFESTYLE_MOODS,
  LIFESTYLE_RATIOS,
  LIFESTYLE_SCENES,
  buildLifestyleSetCommand,
  buildLifestyleSingleCommand,
  deriveLifestyleStatus,
  distributeLifestylePlan,
  lifestyleApprovalSignature,
  lifestyleModelById,
  lifestyleMoodById,
  lifestyleSceneById,
  type LifestylePlanItem,
  type LifestylePromptInput,
} from "./lifestyle-logic";
import { ensureReadinessSeeded } from "./studio";

/** Potret bahan mode Iklan Produk Sinematik saat job dibuat. */
interface CinematicJobSnapshot {
  moodId: string;
  moodLabel: string;
  shotCount: number;
  shots: CinematicShot[];
  headline: string;
  subheadline: string;
  cta: string;
  disclosureEnabled: boolean;
  disclosureText: string;
  conceptEnabled: boolean;
  conceptText: string;
  transition: FaedahTransitionId;
  transitionDurationSec: number;
  productPhotoName: string;
  productPhotoSize: number;
  referenceVideoName?: string;
  /** Tanda tangan storyboard yang disetujui (penjaga generate dobel). */
  approvedSignature: string;
  // Editor final di VPS (render ulang tanpa kuota generate).
  renderStatus: "belum" | "berjalan" | "selesai" | "gagal";
  renderError: string;
  finalPath: string;
  finalName: string;
  finalSizeBytes: number;
  finalDurationSec: number;
  renderLog: string;
  renderWarnings: string[];
}

/** Potret bahan mode Foto Produk Lifestyle saat job dibuat. */
interface LifestyleJobSnapshot {
  /** Rencana foto yang disetujui (1 item untuk job ulangi tunggal). */
  plan: LifestylePlanItem[];
  moodId: string;
  moodLabel: string;
  modelId: string;
  modelLabel: string;
  accentColor: string;
  productNote: string;
  productPhotoName: string;
  productPhotoSize: number;
  /** Tanda tangan rencana yang disetujui (penjaga generate dobel). */
  approvedSignature: string;
  /** true bila penolakan generate gambar dinyatakan eksplisit akun. */
  refused?: boolean;
}

interface AffiliateJob {
  id: string;
  /** Job lama tanpa kind = Clone Motion. */
  kind?: "clone" | "cinematic" | "lifestyle";
  cinematic?: CinematicJobSnapshot;
  lifestyle?: LifestyleJobSnapshot;
  accountUuid: string;
  accountName: string;
  /** Ringkasan bahan untuk kartu riwayat. */
  summary: string;
  productName: string;
  referenceLink: string;
  productLink: string;
  extraNote: string;
  hasMotionFile: boolean;
  motionFileName?: string;
  hasProductImage: boolean;
  hasCharacterImage: boolean;
  ratio: string;
  /** null = durasi menyesuaikan video referensi. */
  durationSec: number | null;
  durationLabel: string;
  sfxId: string;
  sfxLabel: string;
  sfxCustom: string;
  /** true = job dibuat dengan opsi "Tanpa subtitle" (tanpa teks layar). */
  noSubtitle?: boolean;
  fontStyleName?: string;
  fontFamily?: string;
  fontSupportFamily?: string;
  fontCharacter?: string;
  fontPaletteName?: string;
  fontAccent?: string;
  fontTextColor?: string;
  createdAtMs: number;
  /** Waktu perintah generate/lanjutan terakhir dikirim (masa tunggu sinkron). */
  lastDispatchAtMs?: number;
  status: StudioJobStatus;
  assistantMsgId: string | null;
  stageLabel?: string | null;
  replyText: string;
  error: string | null;
  media: GroupMediaAttachment[];
  approval: DirectApprovalRequest | null;
  approvalMsgId?: string | null;
  baseMedia?: GroupMediaAttachment[];
  continueCount?: number;
}

interface AttachState {
  file: File;
  previewUrl: string;
}

const JOBS_STORAGE_KEY = "studio_affiliate_jobs_v1";
const MAX_JOBS = 60;
/** Batas lampiran backend `send_direct_message`: 50 MB per file. */
const MAX_ATTACH_BYTES = 50 * 1024 * 1024;

interface SfxPreset {
  id: string;
  labelKey: string;
  /** Instruksi SFX untuk akun Muse (Bahasa Indonesia, masuk ke perintah). */
  direction: string;
  /** Jenis preview bunyi lokal (WebAudio); null = tidak ada preview. */
  preview: "pop" | "whoosh" | "ketuk" | "ruangan" | null;
}

const SFX_PRESETS: SfxPreset[] = [
  {
    id: "tanpa",
    labelKey: "No sound effect",
    direction:
      "Tanpa sound effect tambahan; audio cukup suara natural adegan (dan narasi/dialog hanya bila memang ada di video referensi).",
    preview: null,
  },
  {
    id: "asli",
    labelKey: "Original sound from the reference video",
    direction:
      "Pertahankan karakter suara asli video referensi (suara suasana, bunyi produk, dan ritme audionya) semirip mungkin, disesuaikan dengan adegan baru.",
    preview: null,
  },
  {
    id: "produk",
    labelKey: "Product SFX — click / pop",
    direction:
      "Tambahkan sound effect produk yang renyah dan tepat waktu: bunyi klik/pop halus saat produk ditunjukkan, dibuka, ditekan, atau diletakkan, sinkron dengan gerakan tangan.",
    preview: "pop",
  },
  {
    id: "whoosh",
    labelKey: "Transition whoosh",
    direction:
      "Tambahkan bunyi whoosh transisi yang halus setiap pergantian sudut kamera atau momen produk masuk frame, tidak menutupi suara utama.",
    preview: "whoosh",
  },
  {
    id: "ketuk",
    labelKey: "Taps / knocks",
    direction:
      "Tambahkan bunyi ketukan/tepukan natural saat tangan mengetuk, menepuk, atau menyentuh produk, sinkron persis dengan kontak tangan.",
    preview: "ketuk",
  },
  {
    id: "ruangan",
    labelKey: "Room ambience",
    direction:
      "Tambahkan suara suasana ruangan yang natural dan pelan (ambience indoor) agar adegan terasa nyata, tanpa musik.",
    preview: "ruangan",
  },
];

let jobs: AffiliateJob[] = loadJobs();
let referenceLinkDraft = "";
let productLinkDraft = "";
let productNameDraft = "";
let extraNoteDraft = "";
let sfxCustomDraft = "";
let sfxId = "asli";
let ratio: string = "9:16";
/** null = "Menyesuaikan video referensi". */
let durationSec: number | null = null;
let motionFile: AttachState | null = null;
let productImage: AttachState | null = null;
let characterImage: AttachState | null = null;
let formError = "";
let dispatching = false;
let playingSfxId: string | null = null;

// ---------------------------------------------------------------------------
// Mode Iklan Produk Sinematik: preferensi + draft storyboard tersimpan
// terpisah dari Clone Motion. Foto produk memakai state lampiran yang
// sama (productImage) dan video referensi memakai motionFile, tetapi
// nama/ukuran foto terakhir dicatat agar sesudah restart aplikasi
// terlihat jelas foto harus dilampirkan lagi (File tidak bisa masuk
// localStorage).
// ---------------------------------------------------------------------------

const CINEMATIC_PREFS_KEY = "studio_affiliate_cinematic_prefs_v1";
const CINEMATIC_DURATIONS = [8, 10, 15, 20, 30, 45, 60] as const;

interface CinematicPending {
  accountUuid: string;
  assistantMsgId: string;
  dispatchedAtMs: number;
  stage: "storyboard" | "repair";
}

interface CinematicPrefs {
  mode: "clone" | "cinematic" | "lifestyle";
  productName: string;
  referenceLink: string;
  moodId: string;
  shotCount: number;
  durationSec: number;
  ratio: string;
  headline: string;
  subheadline: string;
  cta: string;
  sfxId: string;
  sfxCustom: string;
  halalConfirmed: boolean;
  honestConfirmed: boolean;
  disclosureEnabled: boolean;
  disclosureText: string;
  conceptEnabled: boolean;
  conceptText: string;
  transition: FaedahTransitionId;
  transitionDurationSec: number;
  shots: CinematicShot[];
  approvedSignature: string;
  productPhotoName: string;
  productPhotoSize: number;
  pending: CinematicPending | null;
  approval: DirectApprovalRequest | null;
  approvalMsgId: string;
  approvalAccountUuid: string;
}

function loadCinematicPrefs(): CinematicPrefs {
  const fallback: CinematicPrefs = {
    mode: "clone",
    productName: "",
    referenceLink: "",
    moodId: CINEMATIC_MOODS[0].id,
    shotCount: 6,
    durationSec: 15,
    ratio: "9:16",
    headline: "",
    subheadline: "",
    cta: "",
    sfxId: "produk",
    sfxCustom: "",
    halalConfirmed: false,
    honestConfirmed: false,
    disclosureEnabled: true,
    disclosureText: DEFAULT_DISCLOSURE_TEXT,
    conceptEnabled: true,
    conceptText: DEFAULT_CONCEPT_LABEL_TEXT,
    transition: "fade",
    transitionDurationSec: 0.7,
    shots: [],
    approvedSignature: "",
    productPhotoName: "",
    productPhotoSize: 0,
    pending: null,
    approval: null,
    approvalMsgId: "",
    approvalAccountUuid: "",
  };
  try {
    const parsed = JSON.parse(
      localStorage.getItem(CINEMATIC_PREFS_KEY) ?? "{}"
    ) as Partial<CinematicPrefs>;
    const text = (v: unknown, d: string) => (typeof v === "string" ? v : d);
    return {
      ...fallback,
      mode:
        parsed.mode === "cinematic" || parsed.mode === "lifestyle"
          ? parsed.mode
          : "clone",
      productName: text(parsed.productName, ""),
      referenceLink: text(parsed.referenceLink, ""),
      moodId: cinematicMoodById(text(parsed.moodId, fallback.moodId)).id,
      shotCount: parsed.shotCount === 9 ? 9 : 6,
      durationSec: (CINEMATIC_DURATIONS as readonly number[]).includes(
        Number(parsed.durationSec)
      )
        ? Number(parsed.durationSec)
        : 15,
      ratio: (RATIOS as readonly string[]).includes(text(parsed.ratio, "9:16"))
        ? text(parsed.ratio, "9:16")
        : "9:16",
      headline: text(parsed.headline, ""),
      subheadline: text(parsed.subheadline, ""),
      cta: text(parsed.cta, ""),
      sfxId: SFX_PRESETS.some((s) => s.id === parsed.sfxId)
        ? String(parsed.sfxId)
        : fallback.sfxId,
      sfxCustom: text(parsed.sfxCustom, ""),
      halalConfirmed: parsed.halalConfirmed === true,
      honestConfirmed: parsed.honestConfirmed === true,
      disclosureEnabled: parsed.disclosureEnabled !== false,
      disclosureText: text(parsed.disclosureText, DEFAULT_DISCLOSURE_TEXT),
      conceptEnabled: parsed.conceptEnabled !== false,
      conceptText: text(parsed.conceptText, DEFAULT_CONCEPT_LABEL_TEXT),
      transition: FAEDAH_TRANSITIONS.some((x) => x.id === parsed.transition)
        ? (parsed.transition as FaedahTransitionId)
        : "fade",
      transitionDurationSec: [0.4, 0.7, 1].includes(
        Number(parsed.transitionDurationSec)
      )
        ? Number(parsed.transitionDurationSec)
        : 0.7,
      shots: Array.isArray(parsed.shots)
        ? parsed.shots.filter(
            (s): s is CinematicShot =>
              Boolean(s) && typeof s.visual === "string" && s.visual.trim() !== ""
          )
        : [],
      approvedSignature: text(parsed.approvedSignature, ""),
      productPhotoName: text(parsed.productPhotoName, ""),
      productPhotoSize:
        typeof parsed.productPhotoSize === "number" ? parsed.productPhotoSize : 0,
      pending:
        parsed.pending &&
        typeof parsed.pending.accountUuid === "string" &&
        typeof parsed.pending.assistantMsgId === "string"
          ? {
              accountUuid: parsed.pending.accountUuid,
              assistantMsgId: parsed.pending.assistantMsgId,
              dispatchedAtMs:
                typeof parsed.pending.dispatchedAtMs === "number"
                  ? parsed.pending.dispatchedAtMs
                  : Date.now(),
              stage: parsed.pending.stage === "repair" ? "repair" : "storyboard",
            }
          : null,
      approval: parsed.approval ?? null,
      approvalMsgId: text(parsed.approvalMsgId, ""),
      approvalAccountUuid: text(parsed.approvalAccountUuid, ""),
    };
  } catch {
    return fallback;
  }
}

const cinematicPrefs = loadCinematicPrefs();
/** Pilihan SFX Clone Motion disimpan terpisah saat mode sinematik aktif. */
let cloneSfxId = sfxId;
let cloneSfxCustomDraft = sfxCustomDraft;
if (cinematicPrefs.mode === "cinematic") {
  sfxId = cinematicPrefs.sfxId;
  sfxCustomDraft = cinematicPrefs.sfxCustom;
}
let cinematicBusy: "" | "storyboard" = "";
/** Balasan akun yang gagal diurai, untuk editor manual storyboard. */
let cinematicManualRaw = "";
let cinematicManualOpen = false;
const cinematicRenderingIds = new Set<string>();

function saveCinematicPrefs(): void {
  try {
    localStorage.setItem(CINEMATIC_PREFS_KEY, JSON.stringify(cinematicPrefs));
  } catch {
    // Preferensi lokal gagal disimpan — abaikan.
  }
}

function cinematicPromptInput(): CinematicPromptInput {
  const preset = sfxPreset();
  return {
    productName: cinematicPrefs.productName,
    moodId: cinematicPrefs.moodId,
    shotCount: cinematicPrefs.shotCount,
    durationSec: cinematicPrefs.durationSec,
    ratio: cinematicPrefs.ratio,
    referenceLink: cinematicPrefs.referenceLink,
    headline: cinematicPrefs.headline,
    subheadline: cinematicPrefs.subheadline,
    cta: cinematicPrefs.cta,
    hasProductPhoto: Boolean(productImage),
    hasReferenceVideo: Boolean(motionFile),
    sfxDirection: preset.direction,
    sfxCustom: sfxCustomDraft.trim(),
  };
}

/** Tanda tangan draft saat ini; foto dari file sesi ini atau catatan terakhir. */
function cinematicCurrentSignature(): string {
  return cinematicApprovalSignature({
    productName: cinematicPrefs.productName,
    productPhotoName: productImage?.file.name ?? cinematicPrefs.productPhotoName,
    productPhotoSize: productImage?.file.size ?? cinematicPrefs.productPhotoSize,
    moodId: cinematicPrefs.moodId,
    shotCount: cinematicPrefs.shotCount,
    durationSec: cinematicPrefs.durationSec,
    ratio: cinematicPrefs.ratio,
    referenceLink: cinematicPrefs.referenceLink,
    shots: cinematicPrefs.shots,
  });
}

function cinematicStoryboardApproved(): boolean {
  return (
    cinematicPrefs.shots.length > 0 &&
    cinematicPrefs.approvedSignature !== "" &&
    cinematicPrefs.approvedSignature === cinematicCurrentSignature()
  );
}

/** Syarat yang belum terpenuhi untuk storyboard/generate (jujur di UI). */
function cinematicMissing(forGenerate: boolean): string[] {
  const missing: string[] = [];
  if (!productImage) missing.push(t("product photo"));
  if (!cinematicPrefs.productName.trim()) missing.push(t("product name"));
  if (!cinematicPrefs.halalConfirmed) missing.push(t("halal product confirmation"));
  if (!cinematicPrefs.honestConfirmed) missing.push(t("honest claims confirmation"));
  if (forGenerate && !cinematicStoryboardApproved()) {
    missing.push(t("approved storyboard"));
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Mode Foto Produk Lifestyle: preferensi tersimpan terpisah dari mode
// video. Foto produk memakai state lampiran yang sama (productImage);
// nama/ukuran foto terakhir dicatat agar sesudah restart jelas foto
// harus dilampirkan lagi (File tidak bisa masuk localStorage).
// ---------------------------------------------------------------------------

const LIFESTYLE_PREFS_KEY = "studio_affiliate_lifestyle_prefs_v1";

interface LifestylePrefs {
  productName: string;
  productNote: string;
  sceneIds: string[];
  count: number;
  ratio: string;
  moodId: string;
  modelId: string;
  accentColor: string;
  halalConfirmed: boolean;
  honestConfirmed: boolean;
  approvedSignature: string;
  productPhotoName: string;
  productPhotoSize: number;
}

function loadLifestylePrefs(): LifestylePrefs {
  const fallback: LifestylePrefs = {
    productName: "",
    productNote: "",
    sceneIds: ["keranjang-supermarket", "tas-bekal", "meja-makan-dapur", "outdoor-segar"],
    count: 6,
    ratio: "4:5",
    moodId: LIFESTYLE_MOODS[0].id,
    modelId: "tanpa-model",
    accentColor: "",
    halalConfirmed: false,
    honestConfirmed: false,
    approvedSignature: "",
    productPhotoName: "",
    productPhotoSize: 0,
  };
  try {
    const parsed = JSON.parse(
      localStorage.getItem(LIFESTYLE_PREFS_KEY) ?? "{}"
    ) as Partial<LifestylePrefs>;
    const text = (v: unknown, d: string) => (typeof v === "string" ? v : d);
    const sceneIds = Array.isArray(parsed.sceneIds)
      ? LIFESTYLE_SCENES.filter((s) => parsed.sceneIds?.includes(s.id)).map(
          (s) => s.id
        )
      : fallback.sceneIds;
    return {
      productName: text(parsed.productName, ""),
      productNote: text(parsed.productNote, ""),
      sceneIds,
      count: (LIFESTYLE_COUNTS as readonly number[]).includes(
        Number(parsed.count)
      )
        ? Number(parsed.count)
        : 6,
      ratio: (LIFESTYLE_RATIOS as readonly string[]).includes(
        text(parsed.ratio, "4:5")
      )
        ? text(parsed.ratio, "4:5")
        : "4:5",
      moodId: lifestyleMoodById(text(parsed.moodId, fallback.moodId)).id,
      modelId: lifestyleModelById(text(parsed.modelId, fallback.modelId)).id,
      accentColor: /^#[0-9a-fA-F]{6}$/.test(text(parsed.accentColor, ""))
        ? text(parsed.accentColor, "")
        : "",
      halalConfirmed: parsed.halalConfirmed === true,
      honestConfirmed: parsed.honestConfirmed === true,
      approvedSignature: text(parsed.approvedSignature, ""),
      productPhotoName: text(parsed.productPhotoName, ""),
      productPhotoSize:
        typeof parsed.productPhotoSize === "number" ? parsed.productPhotoSize : 0,
    };
  } catch {
    return fallback;
  }
}

const lifestylePrefs = loadLifestylePrefs();

function saveLifestylePrefs(): void {
  try {
    localStorage.setItem(LIFESTYLE_PREFS_KEY, JSON.stringify(lifestylePrefs));
  } catch {
    // Preferensi lokal gagal disimpan — abaikan.
  }
}

function lifestylePlan(): LifestylePlanItem[] {
  return distributeLifestylePlan(lifestylePrefs.sceneIds, lifestylePrefs.count);
}

function lifestylePromptInput(): LifestylePromptInput {
  return {
    productName: lifestylePrefs.productName,
    productNote: lifestylePrefs.productNote,
    moodId: lifestylePrefs.moodId,
    modelId: lifestylePrefs.modelId,
    ratio: lifestylePrefs.ratio,
    accentColor: lifestylePrefs.accentColor,
    hasProductPhoto: Boolean(productImage),
  };
}

function lifestyleCurrentSignature(): string {
  return lifestyleApprovalSignature({
    productName: lifestylePrefs.productName,
    productNote: lifestylePrefs.productNote,
    productPhotoName: productImage?.file.name ?? lifestylePrefs.productPhotoName,
    productPhotoSize: productImage?.file.size ?? lifestylePrefs.productPhotoSize,
    sceneIds: lifestylePrefs.sceneIds,
    count: lifestylePrefs.count,
    ratio: lifestylePrefs.ratio,
    moodId: lifestylePrefs.moodId,
    modelId: lifestylePrefs.modelId,
    accentColor: lifestylePrefs.accentColor,
  });
}

function lifestylePlanApproved(): boolean {
  return (
    lifestylePlan().length > 0 &&
    lifestylePrefs.approvedSignature !== "" &&
    lifestylePrefs.approvedSignature === lifestyleCurrentSignature()
  );
}

/** Syarat yang belum terpenuhi untuk generate set foto (jujur di UI). */
function lifestyleMissing(): string[] {
  const missing: string[] = [];
  if (!productImage) missing.push(t("product photo"));
  if (!lifestylePrefs.productName.trim()) missing.push(t("product name"));
  if (!lifestylePrefs.sceneIds.length) missing.push(t("at least one scene"));
  if (!lifestylePrefs.halalConfirmed) missing.push(t("halal product confirmation"));
  if (!lifestylePrefs.honestConfirmed) missing.push(t("honest claims confirmation"));
  if (!lifestylePlanApproved()) missing.push(t("approved photo plan"));
  return missing;
}

function lifestyleImageCount(job: AffiliateJob): number {
  return job.media.filter((m) => effectiveMediaKind(m) === "image").length;
}

function loadJobs(): AffiliateJob[] {
  try {
    const raw = localStorage.getItem(JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AffiliateJob[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((j) => j && typeof j.id === "string")
      .map((j) => {
        const normalized: AffiliateJob = {
          ...j,
          media: Array.isArray(j.media) ? j.media : [],
          cinematic:
            j.kind === "cinematic" && j.cinematic
              ? {
                  ...j.cinematic,
                  shots: Array.isArray(j.cinematic.shots) ? j.cinematic.shots : [],
                  renderWarnings: Array.isArray(j.cinematic.renderWarnings)
                    ? j.cinematic.renderWarnings
                    : [],
                  // Render yang terputus restart aplikasi tidak boleh
                  // tertahan "berjalan" selamanya; render ulang bebas kuota.
                  renderStatus:
                    j.cinematic.renderStatus === "berjalan"
                      ? "belum"
                      : j.cinematic.renderStatus ?? "belum",
                }
              : undefined,
          lifestyle:
            j.kind === "lifestyle" && j.lifestyle
              ? {
                  ...j.lifestyle,
                  plan: Array.isArray(j.lifestyle.plan) ? j.lifestyle.plan : [],
                }
              : undefined,
        };
        if (normalized.kind === "lifestyle") {
          // Job foto selesai hanya bila foto yang direncanakan tiba;
          // status lama yang tidak cocok diturunkan jujur, bukan dihapus.
          const planned = Math.max(1, normalized.lifestyle?.plan.length ?? 1);
          return normalized.status === "selesai" &&
            lifestyleImageCount(normalized) < planned
            ? { ...normalized, status: "belum_video" as StudioJobStatus }
            : normalized;
        }
        return normalized.status === "selesai" && !hasVideoMedia(normalized.media)
          ? { ...normalized, status: "belum_video" as StudioJobStatus }
          : normalized;
      })
      .slice(0, MAX_JOBS);
  } catch {
    return [];
  }
}

function saveJobs(): void {
  try {
    localStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify(jobs.slice(0, MAX_JOBS)));
  } catch {
    // Riwayat lokal gagal disimpan — abaikan.
  }
}

function sfxPreset(): SfxPreset {
  return SFX_PRESETS.find((s) => s.id === sfxId) ?? SFX_PRESETS[0];
}

function durationLabel(sec: number | null): string {
  return sec === null ? t("Match reference video") : t("{0} seconds", sec);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Sinkronkan status job affiliate dari pesan asisten di snapshot backend.
 * Pola sama dengan Studio Utama: pantau seluruh pesan asisten dalam satu
 * giliran (sejak pesan tercatat sampai sebelum pesan user berikutnya),
 * karena file video bisa tiba sebagai pesan susulan.
 */
export function syncAffiliateJobs(state: ManagerSnapshot): void {
  let changed = false;
  for (const job of jobs) {
    if (!job.assistantMsgId) continue;
    if (job.kind === "lifestyle") {
      const planned = Math.max(1, job.lifestyle?.plan.length ?? 1);
      if (job.status === "selesai" && lifestyleImageCount(job) >= planned) continue;
    } else if (job.status === "selesai" && hasVideoMedia(job.media)) continue;
    const chat = (state.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === job.accountUuid
    );
    if (!chat) continue;
    const seenIds = new Set<string>();
    const all = [
      ...chat.messages,
      ...(chat.archivedTopics?.flatMap((topic) => topic.messages) ?? []),
    ]
      .filter((m) => {
        if (seenIds.has(m.id)) return false;
        seenIds.add(m.id);
        return true;
      })
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
    const dispatchAtMs = job.lastDispatchAtMs ?? job.createdAtMs;
    const nextDispatchAtMs = jobs
      .filter(
        (other) =>
          other.id !== job.id &&
          other.accountUuid === job.accountUuid &&
          (other.lastDispatchAtMs ?? other.createdAtMs) > dispatchAtMs
      )
      .map((other) => other.lastDispatchAtMs ?? other.createdAtMs)
      .sort((a, b) => a - b)[0];
    const crossNext = nextDispatchAcrossStudios(job.accountUuid, dispatchAtMs, job.id);
    const boundedNextDispatchAtMs =
      crossNext !== undefined && (nextDispatchAtMs === undefined || crossNext < nextDispatchAtMs)
        ? crossNext
        : nextDispatchAtMs;
    const turn = collectJobMessages(
      all,
      job.assistantMsgId,
      dispatchAtMs,
      boundedNextDispatchAtMs
    );
    if (turn.length === 0) continue;
    const latest = turn[turn.length - 1];
    const approvalMsg = turn.find((m) => m.status === "waiting_approval");
    const capturedMedia = mergeMedia(
      job.baseMedia ?? [],
      turn.flatMap((m) => m.media ?? [])
    );
    // Media final Editor VPS tetap di depan, tidak tertimpa sinkronisasi.
    const finalName = job.cinematic?.finalName;
    const nextMedia = finalName
      ? mergeMedia(
          job.media.filter((m) => m.name === finalName),
          capturedMedia
        )
      : capturedMedia;
    const nextReply =
      [...turn].reverse().find((m) => (m.content ?? "").trim())?.content ?? "";
    const nextApproval = approvalMsg?.pendingApproval ?? null;
    if (job.kind === "lifestyle") {
      // Job foto: selesai dari foto yang tiba (bukan video), ditolak
      // hanya dari penolakan eksplisit, sebagian foto = belum
      // tertangkap. Media susulan tetap ditangkap jendela yang sama.
      const planned = Math.max(1, job.lifestyle?.plan.length ?? 1);
      const derived = deriveLifestyleStatus({
        plannedCount: planned,
        imageCount: nextMedia.filter((m) => effectiveMediaKind(m) === "image")
          .length,
        approvalPending: Boolean(approvalMsg),
        latestStatus: latest.status,
        replyText: nextReply,
        error: latest.error ?? null,
        settling: isVideoStillSettling({
          dispatchAtMs: job.lastDispatchAtMs ?? job.createdAtMs,
          latestAssistantAtMs: latest.createdAtMs,
          replyText: nextReply,
          error: latest.error ?? null,
        }),
      });
      const nextStatus: StudioJobStatus =
        derived === "ditolak" || derived === "gagal"
          ? "gagal"
          : derived === "belum_tertangkap"
            ? "belum_video"
            : derived;
      const nextRefused = derived === "ditolak";
      if (
        job.status !== nextStatus ||
        job.replyText !== nextReply ||
        job.error !== (latest.error ?? null) ||
        JSON.stringify(job.media) !== JSON.stringify(nextMedia) ||
        JSON.stringify(job.approval) !== JSON.stringify(nextApproval) ||
        job.stageLabel !== (latest.stageLabel ?? null) ||
        Boolean(job.lifestyle?.refused) !== nextRefused
      ) {
        job.status = nextStatus;
        job.stageLabel = latest.stageLabel ?? null;
        job.replyText = nextReply;
        job.error = latest.error ?? null;
        job.media = nextMedia;
        job.approval = nextApproval;
        job.approvalMsgId = approvalMsg?.id ?? null;
        if (job.lifestyle) job.lifestyle.refused = nextRefused;
        changed = true;
      }
      continue;
    }
    const nextStatus: StudioJobStatus = approvalMsg
      ? "menunggu_persetujuan"
      : hasVideoMedia(nextMedia)
        ? "selesai"
        : latest.status === "needs_auth"
          ? "perlu_login"
          : latest.status === "error"
            ? "gagal"
            : latest.status === "done"
              ? // Sama dengan Studio Utama: pesan "done" tanpa video
                // bisa berarti generate masih jalan di main chat.
                isVideoStillSettling({
                    dispatchAtMs: job.lastDispatchAtMs ?? job.createdAtMs,
                    latestAssistantAtMs: latest.createdAtMs,
                    replyText: nextReply,
                    error: latest.error ?? null,
                  })
                ? "berjalan"
                : "belum_video"
              : "berjalan";
    if (
      job.status !== nextStatus ||
      job.replyText !== nextReply ||
      job.error !== (latest.error ?? null) ||
      JSON.stringify(job.media) !== JSON.stringify(nextMedia) ||
      JSON.stringify(job.approval) !== JSON.stringify(nextApproval) ||
      job.stageLabel !== (latest.stageLabel ?? null)
    ) {
      job.status = nextStatus;
      job.stageLabel = latest.stageLabel ?? null;
      job.replyText = nextReply;
      job.error = latest.error ?? null;
      job.media = nextMedia;
      job.approval = nextApproval;
      job.approvalMsgId = approvalMsg?.id ?? null;
      changed = true;
    }
  }
  if (changed) saveJobs();
  ensureReadinessSeeded();
  for (const job of jobs) {
    // Job foto tidak mencemari kesiapan generate VIDEO akun.
    if (job.kind === "lifestyle") continue;
    observeJobOutcome({ ...job, hasVideo: hasVideoMedia(job.media) }, "affiliate");
  }
}

/**
 * Bagian Editor final pada kartu job sinematik: teks yang bisa diedit
 * sebelum render ulang (tanpa kuota), transisi, status/warning hasil
 * render VPS. Tanpa subtitle = tanpa headline/subheadline/CTA/teks
 * shot; disclosure affiliate + label konsep tetap tampil kecil bila
 * toggle-nya aktif, demi kejujuran.
 */
function cinematicJobHtml(job: AffiliateJob): string {
  const snap = job.cinematic;
  if (job.kind !== "cinematic" || !snap) return "";
  const visual = pickVideoMedia(job.media.filter((m) => m.name !== snap.finalName));
  const rendering = cinematicRenderingIds.has(job.id) || snap.renderStatus === "berjalan";
  const connected = vpsConnected();
  const noSubtitle = Boolean(job.noSubtitle);
  const textField = (
    field: "headline" | "subheadline" | "cta",
    label: string,
    value: string
  ) => `
        <label class="studio-label">${escapeHtml(label)}</label>
        <input class="studio-select" type="text" value="${escapeHtml(value)}" data-cinematic-job-field="${field}" data-job-id="${escapeHtml(job.id)}" ${noSubtitle || rendering ? "disabled" : ""} />`;
  return `
      <div class="vps-job cinematic-final">
        <div class="vps-job-head">${escapeHtml(t("Cinematic Ad — Final Editor"))}</div>
        <div class="faedah-badges">
          <span class="faedah-badge">${escapeHtml(snap.moodLabel)}</span>
          <span class="faedah-badge">${escapeHtml(t("{0} shots", snap.shots.length))}</span>
          ${snap.finalName ? `<span class="faedah-badge ok">${escapeHtml(t("Final video ready"))}</span>` : ""}
          ${noSubtitle ? `<span class="faedah-badge">${escapeHtml(t("No subtitles"))}</span>` : ""}
        </div>
        ${textField("headline", t("Headline"), snap.headline)}
        ${textField("subheadline", t("Subheadline"), snap.subheadline)}
        ${textField("cta", t("Call to action (CTA)"), snap.cta)}
        ${
          noSubtitle
            ? `<p class="studio-note">${escapeHtml(t("No subtitles is on: no headline, subheadline, CTA, or shot text is burned. The affiliate disclosure and concept label below still show small when their toggles are on."))}</p>`
            : ""
        }
        <div class="studio-row">
          <div class="studio-field">
            <label class="studio-label">${escapeHtml(t("Transition"))}</label>
            <select class="studio-select" data-cinematic-job-transition="${escapeHtml(job.id)}" ${rendering ? "disabled" : ""}>
              ${FAEDAH_TRANSITIONS.map((tr) => `<option value="${tr.id}" ${snap.transition === tr.id ? "selected" : ""}>${escapeHtml(t(tr.labelKey))}</option>`).join("")}
            </select>
          </div>
          <div class="studio-field">
            <label class="studio-label">${escapeHtml(t("Transition duration"))}</label>
            <select class="studio-select" data-cinematic-job-transition-duration="${escapeHtml(job.id)}" ${rendering ? "disabled" : ""}>
              ${[0.4, 0.7, 1].map((d) => `<option value="${d}" ${snap.transitionDurationSec === d ? "selected" : ""}>${d.toFixed(1).replace(".", ",")} ${escapeHtml(t("seconds"))}</option>`).join("")}
            </select>
          </div>
        </div>
        <p class="studio-note">${escapeHtml(t("Disclosure"))}: ${escapeHtml(snap.disclosureEnabled ? snap.disclosureText : t("off"))}<br />${escapeHtml(t("Concept label"))}: ${escapeHtml(snap.conceptEnabled ? snap.conceptText : t("off"))}</p>
        ${
          visual
            ? `<button class="mini-btn vps-send-btn cinematic-render-btn" data-cinematic-render="${escapeHtml(job.id)}" type="button" ${!connected || rendering ? "disabled" : ""}>${escapeHtml(rendering ? t("Rendering final video on the VPS…") : snap.finalName ? t("Render Final Again on VPS") : t("Render Final on VPS"))}</button>`
            : `<p class="studio-note">${escapeHtml(t("The final editor unlocks after the clean visual video arrives in Results."))}</p>`
        }
        ${visual && !connected ? `<p class="studio-note">${escapeHtml(t("Connect your InstaBox VPS in the VPS Workbench panel first, then this button becomes active."))}</p>` : ""}
        ${
          snap.finalName
            ? `<div class="vps-job-status vps-job-ok">${escapeHtml(t("Done: {0} ({1}, {2})", snap.finalName, formatVpsSize(snap.finalSizeBytes), `${snap.finalDurationSec.toFixed(1).replace(".", ",")} ${t("seconds")}`))}<br /><span class="vps-job-path">${escapeHtml(snap.finalPath)}</span></div>`
            : ""
        }
        ${snap.renderWarnings.length ? `<div class="studio-continue-note">${snap.renderWarnings.map((w) => escapeHtml(w)).join("<br />")}</div>` : ""}
        ${snap.renderError ? `<div class="studio-job-error">${escapeHtml(snap.renderError)}</div>` : ""}
        ${snap.renderLog ? `<details class="studio-job-details"><summary>${escapeHtml(t("Render log"))}</summary><p class="studio-job-prompt">${escapeHtml(snap.renderLog)}</p></details>` : ""}
        <p class="studio-note">${escapeHtml(t("Re-rendering after editing the text or transition uses no generate quota."))}</p>
      </div>`;
}

function lifestyleStatusLabel(job: AffiliateJob): string {
  const planned = Math.max(1, job.lifestyle?.plan.length ?? 1);
  const arrived = lifestyleImageCount(job);
  switch (job.status) {
    case "mengirim":
      return t("Sending…");
    case "berjalan":
      return t("Making photos… ({0}/{1} arrived)", arrived, planned);
    case "menunggu_persetujuan":
      return t("Waiting for your approval");
    case "belum_video":
      return arrived > 0
        ? t("Some photos not captured yet ({0}/{1})", arrived, planned)
        : t("Photos not captured yet");
    case "selesai":
      return t("Photos ready ({0}/{1})", arrived, planned);
    case "perlu_login":
      return t("Needs re-login");
    case "gagal":
      return job.lifestyle?.refused
        ? t("Refused by the account")
        : t("Failed");
  }
}

/**
 * Bagian rencana + ulangi per scene pada kartu job foto. Mengulangi
 * satu scene membuat job foto tunggal baru (kuota gambar akun yang
 * sama), tanpa mengulang seluruh set.
 */
function lifestyleJobHtml(job: AffiliateJob): string {
  const snap = job.lifestyle;
  if (job.kind !== "lifestyle" || !snap) return "";
  const arrived = lifestyleImageCount(job);
  const running =
    job.status === "mengirim" ||
    job.status === "berjalan" ||
    job.status === "menunggu_persetujuan";
  return `
      <div class="vps-job lifestyle-plan-job">
        <div class="vps-job-head">${escapeHtml(t("Lifestyle Product Photos"))}</div>
        <div class="faedah-badges">
          <span class="faedah-badge">${escapeHtml(snap.moodLabel)}</span>
          <span class="faedah-badge">${escapeHtml(snap.modelLabel)}</span>
          <span class="faedah-badge ${arrived >= snap.plan.length ? "ok" : ""}">${escapeHtml(t("{0}/{1} photos arrived", arrived, snap.plan.length))}</span>
        </div>
        <ol class="lifestyle-plan-list">
          ${snap.plan
            .map((item) => {
              const scene = lifestyleSceneById(item.sceneId);
              return `<li>
                <span><strong>${escapeHtml(t("Photo {0}", item.index))} · ${escapeHtml(t(scene.labelKey))}</strong> — ${escapeHtml(item.summary)}</span>
                <button class="mini-btn" data-lifestyle-redo="${escapeHtml(job.id)}" data-lifestyle-scene="${escapeHtml(item.sceneId)}" data-lifestyle-variant="${item.variant}" type="button" ${running || dispatching ? "disabled" : ""}>${escapeHtml(t("Redo this photo"))}</button>
              </li>`;
            })
            .join("")}
        </ol>
        <p class="studio-note">${escapeHtml(t("Check each photo closely: packaging logo/text spelling must match the reference photo and must not be mirrored. Redo only the scene that is wrong."))}</p>
        ${
          arrived > 0
            ? `<button class="mini-btn primary" data-lifestyle-download-all="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Download all arrived photos"))}</button>`
            : ""
        }
      </div>`;
}

function jobHtml(job: AffiliateJob): string {
  const when = new Date(job.createdAtMs).toLocaleString();
  const running =
    job.status === "mengirim" ||
    job.status === "berjalan" ||
    job.status === "menunggu_persetujuan";
  const approvalHtml =
    job.status === "menunggu_persetujuan" && job.approval
      ? `<div class="studio-approval">
          <div class="studio-approval-title">${escapeHtml(t("Approval needed"))}</div>
          <div class="studio-approval-summary">${escapeHtml(tBackend(job.approval.summary))}</div>
          <div class="studio-approval-actions">
            ${job.approval.options
              .map(
                (opt) =>
                  `<button class="btn mini-test-btn ${opt.destructive ? "danger-outline" : "primary"}" data-affiliate-approve="${escapeHtml(job.id)}" data-affiliate-decision="${escapeHtml(opt.decision)}" type="button">${escapeHtml(tBackend(opt.label))}</button>`
              )
              .join("")}
          </div>
          <p class="studio-note">${escapeHtml(t("This confirmation is never answered automatically. Decide it yourself here; generation then continues without sending the command again."))}</p>
        </div>`
      : "";
  const reply =
    job.replyText.trim() && job.status !== "berjalan" && job.status !== "mengirim"
      ? `<details class="studio-job-details"><summary>${escapeHtml(t("Account reply"))}</summary><div class="studio-job-reply">${escapeHtml(job.replyText.trim())}</div></details>`
      : "";
  const isLifestyle = job.kind === "lifestyle";
  const continueHtml =
    job.status === "belum_video"
      ? `<div class="studio-continue-note">${escapeHtml(isLifestyle ? t("Not all photos have been captured into Results yet. Fetch the result from the account first (no new generate); redo only the scene that is still missing or wrong.") : t("No video has arrived in the gallery yet. Check this account's main chat first — if it is still processing, wait; if it stopped at a still image, continue this job into a real video file."))}</div>`
      : "";
  const lifestyleResyncHtml =
    isLifestyle && job.assistantMsgId && job.status !== "mengirim" && job.status !== "selesai"
      ? `<div class="studio-resync-note">
      <span>${escapeHtml(t("Photos that are already finished in the target account can be fetched here without generating again."))}</span>
      <button class="mini-btn primary" data-affiliate-resync="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Fetch result from account"))}</button>
    </div>`
      : "";
  const errorHtml =
    (job.status === "gagal" || job.status === "perlu_login" || job.status === "belum_video") &&
    job.error
      ? `<div class="studio-job-error">${escapeHtml(tBackend(job.error))}</div>`
      : "";
  return `
    <article class="studio-job status-${job.status}">
      <header class="studio-job-head">
        <span class="studio-job-model">${isLifestyle ? escapeHtml(t("Muse Photo")) : "Muse Video 2.0"} — ${escapeHtml(job.accountName)}</span>
        <span class="studio-job-status">${escapeHtml(isLifestyle ? lifestyleStatusLabel(job) : statusLabel(job.status, job))}</span>
      </header>
      <div class="studio-job-meta">${isLifestyle ? `${escapeHtml(t("Lifestyle Product Photos"))} · ${escapeHtml(job.ratio)} · ${escapeHtml(job.lifestyle?.moodLabel ?? "")} · ${escapeHtml(job.lifestyle?.modelLabel ?? "")}` : `${job.kind === "cinematic" ? `${escapeHtml(t("Cinematic Product Ad"))} · ` : ""}${escapeHtml(job.ratio)} · ${escapeHtml(job.durationLabel)} · ${escapeHtml(t("Sound effect"))}: ${escapeHtml(job.sfxLabel)}${job.fontStyleName ? ` · ${escapeHtml(t("Font style"))}: ${escapeHtml(job.fontStyleName)}${job.fontPaletteName ? ` (${escapeHtml(job.fontPaletteName)})` : ""}` : ""}`} · ${escapeHtml(when)}</div>
      ${mediaHtml(job.media)}
      ${isLifestyle ? lifestyleResyncHtml : jobResyncHtml("data-affiliate-resync", job)}
      ${isLifestyle ? "" : jobProgressHtml(job)}
      <details class="studio-job-details"><summary>${escapeHtml(t("View job details"))}</summary><p class="studio-job-prompt">${escapeHtml(job.summary)}</p></details>
      ${continueHtml}
      ${approvalHtml}
      ${reply}
      ${errorHtml}
      ${isLifestyle ? lifestyleJobHtml(job) : job.kind === "cinematic" ? cinematicJobHtml(job) : vpsJobHtml("affiliate", job.id, job.media)}
      <div class="studio-job-ops">
        ${running && job.assistantMsgId ? `<button class="mini-link-btn" data-affiliate-cancel="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Stop"))}</button>` : ""}
        ${job.status === "belum_video" && !isLifestyle ? `<button class="mini-btn" data-affiliate-continue="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Continue into video"))}</button>` : ""}
        ${!running ? `<button class="mini-link-btn" data-affiliate-delete="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Remove from history"))}</button>` : ""}
      </div>
    </article>`;
}

function attachHtml(
  kind: "motion" | "product" | "character",
  attach: AttachState | null,
  pickerLabel: string,
  accept: string
): string {
  if (!attach) {
    return `<label class="studio-reference-picker affiliate-attach-picker">
        <input id="affiliate-${kind}-input" type="file" accept="${accept}" hidden />
        <span>${escapeHtml(pickerLabel)}</span>
      </label>`;
  }
  const preview =
    kind === "motion"
      ? `<video class="affiliate-attach-video" src="${escapeHtml(attach.previewUrl)}" controls preload="metadata"></video>`
      : `<img src="${escapeHtml(attach.previewUrl)}" alt="${escapeHtml(attach.file.name)}" />`;
  return `<div class="studio-reference-preview affiliate-attach-preview">
        ${preview}
        <span class="studio-reference-name">${escapeHtml(attach.file.name)} · ${escapeHtml(formatSize(attach.file.size))}</span>
        <button class="mini-link-btn" data-affiliate-remove="${kind}" type="button">${escapeHtml(t("Remove"))}</button>
      </div>`;
}

function sfxHtml(): string {
  const preset = sfxPreset();
  return `
          <label class="studio-label">${escapeHtml(t("Sound effect"))}</label>
          <div class="affiliate-sfx-grid" role="group" aria-label="${escapeHtml(t("Sound effect"))}">
            ${SFX_PRESETS.map((s) => {
              const active = s.id === sfxId;
              const playing = playingSfxId === s.id;
              return `<div class="affiliate-sfx-card ${active ? "active" : ""}">
                <button class="affiliate-sfx-pick" data-affiliate-sfx="${s.id}" type="button" aria-pressed="${active}">${escapeHtml(t(s.labelKey))}${active ? ` <span class="affiliate-sfx-check">${escapeHtml(t("Selected"))}</span>` : ""}</button>
                ${s.preview ? `<button class="affiliate-sfx-play ${playing ? "playing" : ""}" data-affiliate-sfx-play="${s.id}" type="button" aria-pressed="${playing}">${escapeHtml(playing ? t("■ Stop preview") : t("▶ Play preview"))}</button>` : ""}
              </div>`;
            }).join("")}
          </div>
          <div class="studio-model-status">${escapeHtml(t(preset.labelKey))}</div>
          <label class="studio-label" for="affiliate-sfx-custom">${escapeHtml(t("Extra sound effect note (optional)"))}</label>
          <input id="affiliate-sfx-custom" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. soft cash-register ding at the end"))}" value="${escapeHtml(sfxCustomDraft)}" />
          <p class="studio-note">${escapeHtml(t("No music feature: sound effects only. The preview is a local sample sound; the final video sound follows the selected Muse account."))}</p>`;
}

function affiliateModeToggleHtml(): string {
  const mode = cinematicPrefs.mode;
  return `
          <div class="studio-seg affiliate-mode-toggle" role="group" aria-label="${escapeHtml(t("Affiliate mode"))}">
            <button class="studio-seg-btn ${mode === "clone" ? "active" : ""}" data-affiliate-mode="clone" type="button" aria-pressed="${mode === "clone"}">${escapeHtml(t("Clone Motion"))}</button>
            <button class="studio-seg-btn ${mode === "cinematic" ? "active" : ""}" data-affiliate-mode="cinematic" type="button" aria-pressed="${mode === "cinematic"}">${escapeHtml(t("Cinematic Product Ad"))}</button>
            <button class="studio-seg-btn ${mode === "lifestyle" ? "active" : ""}" data-affiliate-mode="lifestyle" type="button" aria-pressed="${mode === "lifestyle"}">${escapeHtml(t("Lifestyle Product Photos"))}</button>
          </div>`;
}

function cinematicMoodGridHtml(): string {
  return `
          <div class="cinematic-mood-grid" role="group" aria-label="${escapeHtml(t("Cinematic mood"))}">
            ${CINEMATIC_MOODS.map((mood) => {
              const active = mood.id === cinematicPrefs.moodId;
              return `<button class="cinematic-mood-card ${active ? "active" : ""}" data-cinematic-mood="${mood.id}" type="button" aria-pressed="${active}">
                <span class="cinematic-mood-preview mood-${mood.id}" aria-hidden="true"><span class="cinematic-mood-product"></span></span>
                <span class="cinematic-mood-name">${escapeHtml(t(mood.labelKey))}${active ? ` <span class="affiliate-sfx-check">${escapeHtml(t("Selected"))}</span>` : ""}</span>
                <span class="cinematic-mood-desc">${escapeHtml(t(mood.descriptionKey))}</span>
              </button>`;
            }).join("")}
          </div>`;
}

function cinematicTransitionGridHtml(): string {
  return `
          <div class="faedah-transition-grid" role="group" aria-label="${escapeHtml(t("Transition"))}">
            ${FAEDAH_TRANSITIONS.map(
              (transition) => `
            <button class="faedah-transition-card ${transition.id === cinematicPrefs.transition ? "active" : ""}" data-cinematic-transition="${transition.id}" type="button" aria-pressed="${transition.id === cinematicPrefs.transition}">
              <span class="faedah-transition-preview faedah-trans-${transition.id}" aria-hidden="true"><span></span></span>
              <span>${escapeHtml(t(transition.labelKey))}</span>
              ${transition.id === cinematicPrefs.transition ? `<span class="studio-style-check">${escapeHtml(t("Selected"))}</span>` : ""}
            </button>`
            ).join("")}
          </div>`;
}

function cinematicApprovalHtml(): string {
  if (!cinematicPrefs.approval) return "";
  return `
          <div class="studio-approval">
            <div class="studio-approval-title">${escapeHtml(t("Approval needed"))}</div>
            <div class="studio-approval-summary">${escapeHtml(tBackend(cinematicPrefs.approval.summary))}</div>
            <div class="studio-approval-actions">
              ${cinematicPrefs.approval.options
                .map(
                  (opt) =>
                    `<button class="btn mini-test-btn ${opt.destructive ? "danger-outline" : "primary"}" data-cinematic-approve="${escapeHtml(opt.decision)}" type="button">${escapeHtml(tBackend(opt.label))}</button>`
                )
                .join("")}
            </div>
            <p class="studio-note">${escapeHtml(t("This confirmation is never answered automatically. After you decide, waiting for the storyboard continues without sending the command again."))}</p>
          </div>`;
}

function cinematicManualEditorHtml(): string {
  if (!cinematicManualRaw && !cinematicManualOpen) return "";
  const value =
    cinematicManualRaw ||
    JSON.stringify(
      {
        shots: cinematicPrefs.shots.length
          ? cinematicPrefs.shots
          : defaultCinematicShots(cinematicPromptInput()),
      },
      null,
      2
    );
  return `
          <div class="faedah-manual-editor">
            <label class="studio-label" for="cinematic-manual-json">${escapeHtml(t("Manual storyboard editor — fix the JSON, then read it again"))}</label>
            <textarea id="cinematic-manual-json" class="studio-prompt cinematic-manual-json" rows="9" spellcheck="false">${escapeHtml(value)}</textarea>
            <div class="faedah-card-ops">
              <button class="mini-btn" id="cinematic-manual-apply" type="button">${escapeHtml(t("Read again"))}</button>
              <button class="mini-btn" id="cinematic-manual-default" type="button">${escapeHtml(t("Use default storyboard"))}</button>
            </div>
          </div>`;
}

function cinematicFormHtml(
  accounts: ReturnType<typeof museAccounts>,
  selectedUuid: string
): string {
  const prefs = cinematicPrefs;
  const busy = dispatching || cinematicBusy !== "";
  const missingStoryboard = cinematicMissing(false);
  const missingGenerate = cinematicMissing(true);
  const approved = cinematicStoryboardApproved();
  const pendingResume = Boolean(prefs.pending) && !cinematicBusy && !prefs.approval;
  const storyboardLabel =
    cinematicBusy === "storyboard"
      ? t("Making ad storyboard…")
      : pendingResume
        ? t("Continue waiting for storyboard")
        : prefs.shots.length
          ? t("Make Ad Storyboard Again")
          : t("Make Ad Storyboard");
  const canStoryboard =
    accounts.length > 0 &&
    !busy &&
    !prefs.approval &&
    (pendingResume || missingStoryboard.length === 0);
  const canGenerateCinematic =
    accounts.length > 0 &&
    !busy &&
    !prefs.pending &&
    !prefs.approval &&
    missingGenerate.length === 0;
  const photoRestartNote =
    !productImage && prefs.productPhotoName
      ? `<p class="studio-note faedah-warn">${escapeHtml(t("Last product photo: {0}. Attach it again after restarting the app; the file itself is not stored.", prefs.productPhotoName))}</p>`
      : "";
  return `
          <h3 class="affiliate-section-title">${escapeHtml(t("1. Product (photo required)"))}</h3>
          ${attachHtml("product", productImage, t("Attach product photo (required)"), "image/*")}
          ${photoRestartNote}
          <label class="studio-label" for="cinematic-product-name">${escapeHtml(t("Product name (required)"))}</label>
          <input id="cinematic-product-name" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. herbal soap 100 g"))}" value="${escapeHtml(prefs.productName)}" />
          <label class="studio-label" for="cinematic-reference-link">${escapeHtml(t("Reference link (optional, style/rhythm only)"))}</label>
          <input id="cinematic-reference-link" class="studio-select" type="url" placeholder="${escapeHtml(t("Link of an ad whose rhythm you like…"))}" value="${escapeHtml(prefs.referenceLink)}" />
          ${attachHtml("motion", motionFile, t("Or attach a reference video file (optional)"), "video/*")}
          <p class="studio-note">${escapeHtml(t("Product lock: the product stays exactly like the photo — shape, color, material, and printed label unchanged. No invented logo or brand text; this is an unofficial affiliate concept, not a brand partnership."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("2. Mood & format"))}</h3>
          <label class="studio-label">${escapeHtml(t("Cinematic mood"))}</label>
          ${cinematicMoodGridHtml()}
          <div class="studio-row">
            <div class="studio-field">
              <label class="studio-label">${escapeHtml(t("Shot count"))}</label>
              <div class="studio-seg" role="group" aria-label="${escapeHtml(t("Shot count"))}">
                ${[6, 9].map((n) => `<button class="studio-seg-btn ${prefs.shotCount === n ? "active" : ""}" data-cinematic-shot-count="${n}" type="button" aria-pressed="${prefs.shotCount === n}">${escapeHtml(t("{0} shots", n))}</button>`).join("")}
              </div>
            </div>
            <div class="studio-field">
              <label class="studio-label" for="cinematic-duration-select">${escapeHtml(t("Target duration"))}</label>
              <select id="cinematic-duration-select" class="studio-select" aria-label="${escapeHtml(t("Target duration"))}">
                ${CINEMATIC_DURATIONS.map((d) => `<option value="${d}" ${prefs.durationSec === d ? "selected" : ""}>${escapeHtml(t("{0} seconds", d))}</option>`).join("")}
              </select>
            </div>
            <div class="studio-field">
              <label class="studio-label" for="cinematic-ratio-select">${escapeHtml(t("Aspect ratio"))}</label>
              <select id="cinematic-ratio-select" class="studio-select" aria-label="${escapeHtml(t("Aspect ratio"))}">
                ${RATIOS.map((r) => `<option value="${r}" ${prefs.ratio === r ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </div>
          </div>

          <h3 class="affiliate-section-title">${escapeHtml(t("3. Ad text (installed by the Editor)"))}</h3>
          <label class="studio-label" for="cinematic-headline">${escapeHtml(t("Headline"))}</label>
          <input id="cinematic-headline" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. Gentle care every day"))}" value="${escapeHtml(prefs.headline)}" />
          <label class="studio-label" for="cinematic-subheadline">${escapeHtml(t("Subheadline"))}</label>
          <input id="cinematic-subheadline" class="studio-select" type="text" placeholder="${escapeHtml(t("Short honest supporting line…"))}" value="${escapeHtml(prefs.subheadline)}" />
          <label class="studio-label" for="cinematic-cta">${escapeHtml(t("Call to action (CTA)"))}</label>
          <input id="cinematic-cta" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. Check the product link"))}" value="${escapeHtml(prefs.cta)}" />
          <div class="studio-model-status">${escapeHtml(affiliateNoSubtitleEnabled() ? `${t("Font style")}: ${t("No subtitles")}` : t("Font style: {0} ({1}) · Color: {2} · {3}", selectedFontPreset().name, selectedFontPreset().font, studioCustomAccent() ? t("Custom {0}", studioCustomAccent()) : selectedFontPalette().name, studioFontMode() === "rekomendasi" ? t("Muse recommendation") : t("Pick my own")))}</div>
          <p class="studio-note">${escapeHtml(t("The generated visual stays clean with no overlay typography. Headline, subheadline, CTA, and shot text are burned exactly by the VPS Editor using the Font Style panel. With No subtitles, none of that text is burned — only the disclosure and concept label still show small when enabled."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("4. Sound & transition"))}</h3>
          ${sfxHtml()}
          <label class="studio-label">${escapeHtml(t("Transition"))}</label>
          ${cinematicTransitionGridHtml()}
          <label class="studio-label" for="cinematic-transition-duration">${escapeHtml(t("Transition duration"))}</label>
          <select id="cinematic-transition-duration" class="studio-select">
            ${[0.4, 0.7, 1].map((d) => `<option value="${d}" ${prefs.transitionDurationSec === d ? "selected" : ""}>${d.toFixed(1).replace(".", ",")} ${escapeHtml(t("seconds"))}</option>`).join("")}
          </select>

          <h3 class="affiliate-section-title">${escapeHtml(t("5. Halal & brand guardrails"))}</h3>
          <label class="faedah-rights">
            <input id="cinematic-halal" type="checkbox" ${prefs.halalConfirmed ? "checked" : ""} />
            <span>${escapeHtml(t("This product is halal and safe to promote."))}</span>
          </label>
          <label class="faedah-rights">
            <input id="cinematic-honest" type="checkbox" ${prefs.honestConfirmed ? "checked" : ""} />
            <span>${escapeHtml(t("Claims are honest: no invented price, discount, guarantee, result, or fake personal use."))}</span>
          </label>
          <label class="faedah-rights">
            <input id="cinematic-disclosure-enabled" type="checkbox" ${prefs.disclosureEnabled ? "checked" : ""} />
            <span>${escapeHtml(t("Show affiliate disclosure"))}</span>
          </label>
          <input id="cinematic-disclosure-text" class="studio-select" type="text" value="${escapeHtml(prefs.disclosureText)}" ${prefs.disclosureEnabled ? "" : "disabled"} aria-label="${escapeHtml(t("Show affiliate disclosure"))}" />
          <label class="faedah-rights">
            <input id="cinematic-concept-enabled" type="checkbox" ${prefs.conceptEnabled ? "checked" : ""} />
            <span>${escapeHtml(t("Show unofficial concept label"))}</span>
          </label>
          <input id="cinematic-concept-text" class="studio-select" type="text" value="${escapeHtml(prefs.conceptText)}" ${prefs.conceptEnabled ? "" : "disabled"} aria-label="${escapeHtml(t("Show unofficial concept label"))}" />
          ${
            !prefs.disclosureEnabled && !prefs.conceptEnabled
              ? `<p class="studio-note faedah-warn">${escapeHtml(t("Both disclosure and concept label are off. The ad could look like an official brand ad or organic content — turning at least one back on is the honest choice."))}</p>`
              : ""
          }
          <p class="studio-note">${escapeHtml(t("Fixed guardrails: no music, product hero with no human model by default, no invented logo/brand text, and no claim of brand partnership."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("6. Storyboard & generate"))}</h3>
          ${cinematicApprovalHtml()}
          ${cinematicManualEditorHtml()}
          <div class="faedah-card-ops">
            <button id="cinematic-storyboard-btn" class="studio-preview-btn" type="button" ${canStoryboard ? "" : "disabled"}>${escapeHtml(storyboardLabel)}</button>
            <button class="mini-btn" id="cinematic-manual-toggle" type="button">${escapeHtml(t("Write storyboard manually"))}</button>
          </div>
          ${missingStoryboard.length && !pendingResume ? `<p class="studio-note faedah-warn">${escapeHtml(t("Still needed for the storyboard: {0}.", missingStoryboard.join(", ")))}</p>` : ""}
          <p class="studio-note">${escapeHtml(t("The storyboard uses the selected account's chat (with the product photo attached). You edit and approve it before any video generate."))}</p>
          ${formError ? `<div class="studio-form-error">${escapeHtml(formError)}</div>` : ""}
          ${readinessWarningHtml(accounts, selectedUuid)}
          <button id="cinematic-generate-btn" class="studio-generate-btn" type="button" ${canGenerateCinematic ? "" : "disabled"}>
            ${escapeHtml(dispatching ? t("Sending…") : t("Generate Clean Visual"))}
          </button>
          ${missingGenerate.length ? `<p class="studio-note faedah-warn">${escapeHtml(t("Still needed to generate: {0}.", missingGenerate.join(", ")))}</p>` : ""}
          ${prefs.pending || prefs.approval ? `<p class="studio-note faedah-warn">${escapeHtml(t("Finish the storyboard that is still running first, then generate."))}</p>` : ""}
          ${approved ? `<p class="studio-note faedah-ok">${escapeHtml(t("Storyboard approved — ready to generate."))}</p>` : ""}
          <p class="studio-note">${escapeHtml(t("One clean-visual generate per job: it uses 1x generate quota of the selected account. The storyboard also uses that account's chat. Ratio and duration are requests, not guaranteed specs."))}</p>`;
}

function cinematicStoryboardPanelHtml(): string {
  const prefs = cinematicPrefs;
  const approved = cinematicStoryboardApproved();
  const staleApproval =
    prefs.shots.length > 0 && prefs.approvedSignature !== "" && !approved;
  const total = cinematicShotTotalSec(prefs.shots);
  const cards = prefs.shots
    .map(
      (shot, index) => `
      <article class="studio-scene-card cinematic-shot-card">
        <div class="studio-scene-visual">
          <span class="cinematic-mood-preview mood-${prefs.moodId}" aria-hidden="true"><span class="cinematic-mood-product"></span></span>
          <span class="studio-scene-badge">${escapeHtml(t("Shot {0}", index + 1))} · ${shot.durationSec.toFixed(1).replace(".", ",")} ${escapeHtml(t("seconds"))}</span>
        </div>
        <div class="studio-scene-body">
          <label class="studio-label">${escapeHtml(t("Visual"))}</label>
          <textarea class="studio-prompt" rows="3" data-cinematic-shot-field="visual" data-index="${index}">${escapeHtml(shot.visual)}</textarea>
          <label class="studio-label">${escapeHtml(t("Camera movement"))}</label>
          <input class="studio-select" type="text" value="${escapeHtml(shot.camera)}" data-cinematic-shot-field="camera" data-index="${index}" />
          <label class="studio-label">${escapeHtml(t("Lighting"))}</label>
          <input class="studio-select" type="text" value="${escapeHtml(shot.lighting)}" data-cinematic-shot-field="lighting" data-index="${index}" />
          <label class="studio-label">${escapeHtml(t("Texture"))}</label>
          <input class="studio-select" type="text" value="${escapeHtml(shot.texture)}" data-cinematic-shot-field="texture" data-index="${index}" />
          <label class="studio-label">${escapeHtml(t("Environment / ambience"))}</label>
          <input class="studio-select" type="text" value="${escapeHtml(shot.environment)}" data-cinematic-shot-field="environment" data-index="${index}" />
          <label class="studio-label">${escapeHtml(t("Editor text for this shot"))}</label>
          <input class="studio-select" type="text" value="${escapeHtml(shot.text)}" data-cinematic-shot-field="text" data-index="${index}" />
          <label class="studio-label">${escapeHtml(t("Duration (seconds)"))}</label>
          <input class="studio-select" type="number" min="0.5" step="0.1" value="${shot.durationSec}" data-cinematic-shot-field="durationSec" data-index="${index}" />
        </div>
      </article>`
    )
    .join("");
  return `
      <section class="studio-panel cinematic-storyboard-panel">
        <h2 class="studio-title">${escapeHtml(t("Ad Storyboard"))}</h2>
        ${
          prefs.shots.length
            ? `<p class="studio-note">${escapeHtml(t("{0} shots · total {1} seconds (target {2} seconds). Editing a shot, the product, or the mood revokes approval.", prefs.shots.length, total.toFixed(1).replace(".", ","), prefs.durationSec))}</p>`
            : `<div class="studio-empty-note">${escapeHtml(t("No ad storyboard yet. Fill the product, pick a mood, then press Make Ad Storyboard — or write one manually without quota."))}</div>`
        }
        ${approved ? `<p class="studio-note faedah-ok">${escapeHtml(t("Storyboard approved — ready to generate."))}</p>` : ""}
        ${staleApproval ? `<p class="studio-note faedah-warn">${escapeHtml(t("Something changed after approval, so approval was revoked. Check the storyboard, then approve again."))}</p>` : ""}
        ${cards ? `<div class="studio-scene-grid">${cards}</div>` : ""}
        <div class="faedah-card-ops">
          <button id="cinematic-approve-storyboard" class="mini-btn" type="button" ${!prefs.shots.length || cinematicBusy || dispatching ? "disabled" : ""}>${escapeHtml(approved ? t("Storyboard Approved") : t("Approve Storyboard"))}</button>
          ${prefs.shots.length ? `<button class="mini-btn" id="cinematic-normalize-timing" type="button">${escapeHtml(t("Match total to target duration"))}</button>` : ""}
        </div>
      </section>`;
}

function lifestyleSceneGridHtml(): string {
  return `
          <div class="cinematic-mood-grid lifestyle-scene-grid" role="group" aria-label="${escapeHtml(t("Photo scenes (pick one or more)"))}">
            ${LIFESTYLE_SCENES.map((scene) => {
              const active = lifestylePrefs.sceneIds.includes(scene.id);
              return `<button class="cinematic-mood-card ${active ? "active" : ""}" data-lifestyle-scene="${scene.id}" type="button" aria-pressed="${active}">
                <span class="cinematic-mood-preview lifestyle-scene-preview scene-${scene.id}" aria-hidden="true"><span class="cinematic-mood-product"></span></span>
                <span class="cinematic-mood-name">${escapeHtml(t(scene.labelKey))}${active ? ` <span class="affiliate-sfx-check">${escapeHtml(t("Selected"))}</span>` : ""}</span>
                <span class="cinematic-mood-desc">${escapeHtml(t(scene.descriptionKey))}</span>
              </button>`;
            }).join("")}
          </div>`;
}

function lifestyleMoodGridHtml(): string {
  return `
          <div class="cinematic-mood-grid" role="group" aria-label="${escapeHtml(t("Photo mood"))}">
            ${LIFESTYLE_MOODS.map((mood) => {
              const active = mood.id === lifestylePrefs.moodId;
              return `<button class="cinematic-mood-card ${active ? "active" : ""}" data-lifestyle-mood="${mood.id}" type="button" aria-pressed="${active}">
                <span class="cinematic-mood-preview lifestyle-mood-preview mood-foto-${mood.id}" aria-hidden="true"><span class="cinematic-mood-product"></span><span class="lifestyle-accent-dot" style="background:${mood.accent}"></span></span>
                <span class="cinematic-mood-name">${escapeHtml(t(mood.labelKey))}${active ? ` <span class="affiliate-sfx-check">${escapeHtml(t("Selected"))}</span>` : ""}</span>
                <span class="cinematic-mood-desc">${escapeHtml(t(mood.descriptionKey))}</span>
              </button>`;
            }).join("")}
          </div>`;
}

function lifestyleFormHtml(accounts: ReturnType<typeof museAccounts>): string {
  const prefs = lifestylePrefs;
  const plan = lifestylePlan();
  const approved = lifestylePlanApproved();
  const staleApproval =
    plan.length > 0 && prefs.approvedSignature !== "" && !approved;
  const missing = lifestyleMissing();
  const busy = dispatching || cinematicBusy !== "";
  const canGenerate =
    accounts.length > 0 && !busy && !cinematicPrefs.pending && !cinematicPrefs.approval && missing.length === 0;
  const photoRestartNote =
    !productImage && prefs.productPhotoName
      ? `<p class="studio-note faedah-warn">${escapeHtml(t("Last product photo: {0}. Attach it again after restarting the app; the file itself is not stored.", prefs.productPhotoName))}</p>`
      : "";
  const accentValue = prefs.accentColor || lifestyleMoodById(prefs.moodId).accent;
  return `
          <h3 class="affiliate-section-title">${escapeHtml(t("1. Product (photo required)"))}</h3>
          ${attachHtml("product", productImage, t("Attach product photo (required)"), "image/*")}
          ${photoRestartNote}
          <label class="studio-label" for="lifestyle-product-name">${escapeHtml(t("Product name (required)"))}</label>
          <input id="lifestyle-product-name" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. herbal soap 100 g"))}" value="${escapeHtml(prefs.productName)}" />
          <label class="studio-label" for="lifestyle-product-note">${escapeHtml(t("Product note (optional)"))}</label>
          <input id="lifestyle-product-note" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. 100 g pack, front label must stay readable"))}" value="${escapeHtml(prefs.productNote)}" />
          <p class="studio-note">${escapeHtml(t("Product lock: the product stays exactly like the photo in every photo — shape, color, material, logo and packaging text spelling unchanged, never mirrored. No promotional text is painted into the image; add it later in the Editor."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("2. Scenes & photo count"))}</h3>
          <label class="studio-label">${escapeHtml(t("Photo scenes (pick one or more)"))}</label>
          ${lifestyleSceneGridHtml()}
          <div class="studio-row">
            <div class="studio-field">
              <label class="studio-label">${escapeHtml(t("Photo count"))}</label>
              <div class="studio-seg" role="group" aria-label="${escapeHtml(t("Photo count"))}">
                ${LIFESTYLE_COUNTS.map((n) => `<button class="studio-seg-btn ${prefs.count === n ? "active" : ""}" data-lifestyle-count="${n}" type="button" aria-pressed="${prefs.count === n}">${escapeHtml(t("{0} photos", n))}</button>`).join("")}
              </div>
            </div>
            <div class="studio-field">
              <label class="studio-label" for="lifestyle-ratio-select">${escapeHtml(t("Aspect ratio"))}</label>
              <select id="lifestyle-ratio-select" class="studio-select" aria-label="${escapeHtml(t("Aspect ratio"))}">
                ${LIFESTYLE_RATIOS.map((r) => `<option value="${r}" ${prefs.ratio === r ? "selected" : ""}>${r}${r === "4:5" ? ` · ${escapeHtml(t("feed"))}` : ""}</option>`).join("")}
              </select>
            </div>
          </div>
          <p class="studio-note">${escapeHtml(t("Photos are spread across the selected scenes in turn; a scene that gets more than one photo varies its angle and composition."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("3. Model"))}</h3>
          <div class="cinematic-mood-grid lifestyle-model-grid" role="group" aria-label="${escapeHtml(t("Model"))}">
            ${LIFESTYLE_MODELS.map((model) => {
              const active = model.id === prefs.modelId;
              return `<button class="cinematic-mood-card ${active ? "active" : ""}" data-lifestyle-model="${model.id}" type="button" aria-pressed="${active}">
                <span class="cinematic-mood-preview lifestyle-model-preview model-${model.id}" aria-hidden="true"><span class="cinematic-mood-product"></span></span>
                <span class="cinematic-mood-name">${escapeHtml(t(model.labelKey))}${active ? ` <span class="affiliate-sfx-check">${escapeHtml(t("Selected"))}</span>` : ""}</span>
                <span class="cinematic-mood-desc">${escapeHtml(t(model.descriptionKey))}</span>
              </button>`;
            }).join("")}
          </div>
          <p class="studio-note">${escapeHtml(t("Fixed guardrail: any person in the photo wears modest, closed clothing — no swimwear, no revealing or tight outfits, no suggestive poses."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("4. Photo mood"))}</h3>
          <label class="studio-label">${escapeHtml(t("Photo mood"))}</label>
          ${lifestyleMoodGridHtml()}
          <label class="studio-label" for="lifestyle-accent">${escapeHtml(t("Background accent color (optional)"))}</label>
          <div class="lifestyle-accent-row">
            <input id="lifestyle-accent" type="color" value="${escapeHtml(accentValue)}" aria-label="${escapeHtml(t("Background accent color (optional)"))}" />
            <span class="lifestyle-accent-swatch" style="background:${escapeHtml(accentValue)}" aria-hidden="true"></span>
            <span class="studio-model-status">${prefs.accentColor ? escapeHtml(prefs.accentColor) : escapeHtml(t("Following the mood"))}</span>
            ${prefs.accentColor ? `<button class="mini-link-btn" id="lifestyle-accent-clear" type="button">${escapeHtml(t("Clear"))}</button>` : ""}
          </div>

          <h3 class="affiliate-section-title">${escapeHtml(t("5. Halal & honest claims"))}</h3>
          <label class="faedah-rights">
            <input id="lifestyle-halal" type="checkbox" ${prefs.halalConfirmed ? "checked" : ""} />
            <span>${escapeHtml(t("This product is halal and safe to promote."))}</span>
          </label>
          <label class="faedah-rights">
            <input id="lifestyle-honest" type="checkbox" ${prefs.honestConfirmed ? "checked" : ""} />
            <span>${escapeHtml(t("Claims are honest: no invented price, discount, guarantee, result, or fake personal use."))}</span>
          </label>

          <h3 class="affiliate-section-title">${escapeHtml(t("6. Photo plan & generate"))}</h3>
          ${
            plan.length
              ? `<ol class="lifestyle-plan-list">
            ${plan
              .map((item) => {
                const scene = lifestyleSceneById(item.sceneId);
                return `<li><span><strong>${escapeHtml(t("Photo {0}", item.index))} · ${escapeHtml(t(scene.labelKey))}</strong> — ${escapeHtml(item.summary)}</span></li>`;
              })
              .join("")}
          </ol>`
              : `<div class="studio-empty-note">${escapeHtml(t("Pick at least one scene to see the photo plan."))}</div>`
          }
          ${approved ? `<p class="studio-note faedah-ok">${escapeHtml(t("Photo plan approved — ready to generate."))}</p>` : ""}
          ${staleApproval ? `<p class="studio-note faedah-warn">${escapeHtml(t("Something changed after approval, so approval was revoked. Check the plan, then approve again."))}</p>` : ""}
          <div class="faedah-card-ops">
            <button id="lifestyle-approve-plan" class="mini-btn" type="button" ${!plan.length || busy ? "disabled" : ""}>${escapeHtml(approved ? t("Photo Plan Approved") : t("Approve Photo Plan"))}</button>
          </div>
          ${formError ? `<div class="studio-form-error">${escapeHtml(formError)}</div>` : ""}
          ${cinematicPrefs.pending || cinematicPrefs.approval ? `<p class="studio-note faedah-warn">${escapeHtml(t("Finish the storyboard that is still running first, then generate."))}</p>` : ""}
          <button id="lifestyle-generate-btn" class="studio-generate-btn" type="button" ${canGenerate ? "" : "disabled"}>
            ${escapeHtml(dispatching ? t("Sending…") : t("Generate {0} Photos", prefs.count))}
          </button>
          ${missing.length ? `<p class="studio-note faedah-warn">${escapeHtml(t("Still needed to generate: {0}.", missing.join(", ")))}</p>` : ""}
          <p class="studio-note">${escapeHtml(t("One dispatch for the whole set: it uses the selected account's image generation (not MV 2.0 video quota). Ratio is a request, not a guaranteed spec. Start with 4 photos to save quota."))}</p>`;
}

export function renderAffiliateStage(state: ManagerSnapshot): string {
  ensureFontPreviewLoaded();
  syncAffiliateJobs(state);
  const accounts = museAccounts(state);
  const selectedUuid = selectedAccountUuid(state);
  const selected = accounts.find((a) => a.uuid === selectedUuid);

  const isLifestyleMode = cinematicPrefs.mode === "lifestyle";
  const modelField = modelFieldHtml(
    accounts,
    selectedUuid,
    "affiliate-model-select",
    isLifestyleMode ? "photo" : "video"
  );
  const visibleJobs = jobs.filter((j) =>
    isLifestyleMode ? j.kind === "lifestyle" : j.kind !== "lifestyle"
  );

  const stats: { label: string; value: string; sub: string }[] = [
    {
      label: t("Muse account"),
      value: selected ? accountDisplayName(selected) : t("None yet"),
      sub: selected
        ? [
            selected.authState === "authenticated" && !isLifestyleMode
              ? readinessFor(selected.uuid).shortLabel
              : "",
            accountStatusText(selected),
          ]
            .filter(Boolean)
            .join(" · ")
        : t("Add an account in the sidebar"),
    },
    {
      label: t("Clone Motion Video"),
      value: motionFile
        ? t("Motion video file attached")
        : referenceLinkDraft.trim()
          ? t("Reference link filled")
          : t("Not filled yet"),
      sub: t("Motion, timing, and camera follow the reference"),
    },
    {
      label: t("Product"),
      value: productNameDraft.trim() || (productImage ? productImage.file.name : t("Not filled yet")),
      sub: productLinkDraft.trim()
        ? t("Product link filled")
        : productImage
          ? t("Product photo attached")
          : t("Attach a product photo or paste a product link"),
    },
    {
      label: t("Font style"),
      value: affiliateNoSubtitleEnabled()
        ? t("No subtitles")
        : selectedFontPreset().name,
      sub: affiliateNoSubtitleEnabled()
        ? t("No on-screen text in the video")
        : `${selectedFontPreset().font} · ${studioCustomAccent() ? t("Custom {0}", studioCustomAccent()) : selectedFontPalette().name}`,
    },
  ];

  if (isLifestyleMode) {
    stats[1] = {
      label: t("Lifestyle Product Photos"),
      value: lifestylePrefs.productName.trim() || t("Not filled yet"),
      sub: productImage
        ? t("Product photo attached")
        : t("Attach a product photo (required)"),
    };
    stats[2] = {
      label: t("Photo plan"),
      value: t("{0} photos", lifestylePrefs.count),
      sub: `${t(lifestyleMoodById(lifestylePrefs.moodId).labelKey)} · ${t(lifestyleModelById(lifestylePrefs.modelId).labelKey)} · ${lifestylePrefs.ratio}`,
    };
    stats[3] = {
      label: t("Photo scenes"),
      value: t("{0} scenes selected", lifestylePrefs.sceneIds.length),
      sub: lifestylePrefs.sceneIds
        .map((id) => t(lifestyleSceneById(id).labelKey))
        .join(" · "),
    };
  }
  if (cinematicPrefs.mode === "cinematic") {
    stats[1] = {
      label: t("Cinematic Product Ad"),
      value: cinematicPrefs.productName.trim() || t("Not filled yet"),
      sub: productImage
        ? t("Product photo attached")
        : t("Attach a product photo (required)"),
    };
    stats[2] = {
      label: t("Cinematic mood"),
      value: t(cinematicMoodById(cinematicPrefs.moodId).labelKey),
      sub: `${t("{0} shots", cinematicPrefs.shotCount)} · ${t("{0} seconds", cinematicPrefs.durationSec)} · ${cinematicPrefs.ratio}`,
    };
  }

  const canGenerate =
    accounts.length > 0 &&
    !dispatching &&
    !cinematicBusy &&
    !cinematicPrefs.pending &&
    !cinematicPrefs.approval;
  return `
    <main class="wx-stage studio-stage affiliate-stage studio-theme-${studioThemeMode()}" style="${themeStyleAttr()}">
      <div class="studio-hero-wrap">
        <header class="studio-hero">
          <div class="studio-hero-top">
            <div class="studio-hero-heading">
              <h1 class="studio-hero-title">${escapeHtml(t("Studio Affiliate"))}</h1>
              <p class="studio-hero-sub">${escapeHtml(isLifestyleMode ? t("One product in many lifestyle scenes: approve the photo plan, then generate a photo set with strict product lock.") : cinematicPrefs.mode === "cinematic" ? t("Cinematic product-hero ad: approved storyboard, one clean visual, final text installed by the VPS Editor.") : t("Clone the motion of a reference video; a human demonstrates your exact product."))}</p>
            </div>
          </div>
          <div class="studio-hero-stats">
            ${stats
              .map(
                (st) => `
          <div class="studio-hero-stat">
            <span class="studio-hero-stat-label">${escapeHtml(st.label)}</span>
            <span class="studio-hero-stat-value">${escapeHtml(st.value)}</span>
            <span class="studio-hero-stat-sub">${escapeHtml(st.sub)}</span>
          </div>`
              )
              .join("")}
          </div>
        </header>
      </div>
      <div class="affiliate-layout">
        <section class="studio-panel">
          <h2 class="studio-title">${escapeHtml(isLifestyleMode ? t("Create Lifestyle Product Photos") : t("Create Affiliate Video"))}</h2>
          ${affiliateModeToggleHtml()}
          <label class="studio-label" for="affiliate-model-select">${escapeHtml(t("Model"))}</label>
          ${modelField}
          ${isLifestyleMode ? lifestyleFormHtml(accounts) : cinematicPrefs.mode === "cinematic" ? cinematicFormHtml(accounts, selectedUuid) : `
          <h3 class="affiliate-section-title">${escapeHtml(t("1. Clone Motion Video"))}</h3>
          <label class="studio-label" for="affiliate-reference-link">${escapeHtml(t("Paste the link of the video to clone"))}</label>
          <input id="affiliate-reference-link" class="studio-select" type="url" placeholder="${escapeHtml(t("TikTok / YouTube / direct video link…"))}" value="${escapeHtml(referenceLinkDraft)}" />
          ${attachHtml("motion", motionFile, t("Or attach a motion video file"), "video/*")}
          <p class="studio-note">${escapeHtml(t("The reference video defines the motion, timing, camera movement, and framing. Fill at least one: link or file."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("2. Product"))}</h3>
          ${attachHtml("product", productImage, t("Attach product image file"), "image/*")}
          <label class="studio-label" for="affiliate-product-link">${escapeHtml(t("Or paste a product link"))}</label>
          <input id="affiliate-product-link" class="studio-select" type="url" placeholder="${escapeHtml(t("e.g. Shopee product link…"))}" value="${escapeHtml(productLinkDraft)}" />
          <label class="studio-label" for="affiliate-product-name">${escapeHtml(t("Product name (optional)"))}</label>
          <input id="affiliate-product-name" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. boxy jacket"))}" value="${escapeHtml(productNameDraft)}" />
          <p class="studio-note">${escapeHtml(t("The product stays exactly the same as the photo: shape, color, material, logo, and label text unchanged. Fill at least one: image file or product link."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("3. Character / model (optional)"))}</h3>
          ${attachHtml("character", characterImage, t("Attach a human character / model photo (optional)"), "image/*")}
          <p class="studio-note">${escapeHtml(t("Without a character photo, the account creates a suitable human model to demonstrate the product."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("4. Format & sound"))}</h3>
          <div class="studio-row">
            <div class="studio-field">
              <label class="studio-label" for="affiliate-ratio-select">${escapeHtml(t("Aspect ratio"))}</label>
              <select id="affiliate-ratio-select" class="studio-select" aria-label="${escapeHtml(t("Aspect ratio"))}">
                ${RATIOS.map((r) => `<option value="${r}" ${ratio === r ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </div>
            <div class="studio-field">
              <label class="studio-label" for="affiliate-duration-select">${escapeHtml(t("Duration"))}</label>
              <select id="affiliate-duration-select" class="studio-select" aria-label="${escapeHtml(t("Duration"))}">
                <option value="reference" ${durationSec === null ? "selected" : ""}>${escapeHtml(t("Match reference video"))}</option>
                ${DURATIONS.map((d) => `<option value="${d}" ${durationSec === d ? "selected" : ""}>${escapeHtml(t("{0} seconds", d))}</option>`).join("")}
              </select>
            </div>
          </div>
          ${sfxHtml()}

          <label class="studio-label" for="affiliate-extra-note">${escapeHtml(t("Extra prompt note (optional)"))}</label>
          <textarea id="affiliate-extra-note" class="studio-prompt affiliate-note-input" rows="3" placeholder="${escapeHtml(t("e.g. bright bedroom, mirror selfie style, cheerful expression…"))}">${escapeHtml(extraNoteDraft)}</textarea>

          <div class="studio-model-status">${escapeHtml(affiliateNoSubtitleEnabled() ? `${t("Font style")}: ${t("No subtitles")}` : t("Font style: {0} ({1}) · Color: {2} · {3}", selectedFontPreset().name, selectedFontPreset().font, studioCustomAccent() ? t("Custom {0}", studioCustomAccent()) : selectedFontPalette().name, studioFontMode() === "rekomendasi" ? t("Muse recommendation") : t("Pick my own")))}</div>
          ${formError ? `<div class="studio-form-error">${escapeHtml(formError)}</div>` : ""}
          ${readinessWarningHtml(accounts, selectedUuid)}
          ${cinematicPrefs.pending || cinematicPrefs.approval ? `<p class="studio-note faedah-warn">${escapeHtml(t("Finish the storyboard that is still running first, then generate."))}</p>` : ""}
          <button id="affiliate-generate-btn" class="studio-generate-btn" type="button" ${canGenerate ? "" : "disabled"}>
            ${escapeHtml(dispatching ? t("Sending…") : t("Generate"))}
          </button>
          <p class="studio-note">${escapeHtml(t("The result follows the capability of the selected Muse account; ratio and duration are requests, not guaranteed specs."))}</p>`}
        </section>
        <section class="studio-gallery">
          <div class="studio-gallery-head">
            <h2 class="studio-title">${escapeHtml(t("Results"))}</h2>
            ${visibleJobs.some((j) => j.status === "selesai" || j.status === "gagal" || j.status === "belum_video") ? `<button class="mini-link-btn" id="affiliate-clear-finished" type="button">${escapeHtml(t("Clear finished"))}</button>` : ""}
          </div>
          ${
            visibleJobs.length === 0
              ? `<div class="studio-empty-note">${escapeHtml(isLifestyleMode ? t("No lifestyle photos yet. Attach the product photo, pick scenes, approve the photo plan, then generate the set.") : cinematicPrefs.mode === "cinematic" ? t("No affiliate generations yet. Attach the product photo, make and approve the ad storyboard, then generate the clean visual.") : t("No affiliate generations yet. Paste a reference video link, attach the product, and press Generate."))}</div>`
              : visibleJobs.map(jobHtml).join("")
          }
        </section>
        <div class="affiliate-side">${fontPanelHtml("affiliate")}${vpsPanelHtml("affiliate")}</div>
      </div>
      ${cinematicPrefs.mode === "cinematic" ? `<div class="cinematic-storyboard-wrap">${cinematicStoryboardPanelHtml()}</div>` : ""}
    </main>`;
}

/**
 * Baris teks layar untuk perintah affiliate. Mode "Tanpa subtitle":
 * larangan tegas teks overlay apa pun (tanpa instruksi font/palet);
 * tulisan yang memang tercetak di produk/kemasan boleh tetap karena itu
 * bagian dari produk (product lock), bukan teks overlay baru.
 */
function affiliateTextLines(job: AffiliateJob): string[] {
  if (job.noSubtitle) {
    return [
      "- TANPA SUBTITLE / TANPA TEKS LAYAR: jangan menambahkan subtitle, title/judul, lower-third, upper/source/credit, caption teks, nama produk, harga, ajakan membeli, watermark, atau tulisan overlay apa pun di video. Video harus bersih dari teks tambahan dari awal sampai akhir.",
      "- Satu-satunya tulisan yang boleh terlihat adalah teks/logo yang memang sudah tercetak pada produk atau kemasannya sesuai foto/link produk (product lock) — itu bagian dari produk, bukan teks overlay. Jangan menambah, mengubah, memperbesar, atau menyorot tulisan tersebut dengan elemen teks baru.",
    ];
  }
  return [
    ...typographyLines(job),
    "- Teks layar (bila ada) berbahasa Indonesia, singkat, dan hanya seputar produk (nama produk, keunggulan singkat, ajakan membeli); jangan menutupi produk dan jangan mengarang harga/diskon yang tidak saya sebutkan.",
  ];
}

/**
 * Perintah Clone Motion Video + product lock untuk akun Muse terpilih.
 * Pola motion-control: video referensi menentukan gerakan/timing/kamera,
 * foto produk menentukan identitas produk yang tidak boleh berubah.
 */
export function buildAffiliateCommand(job: AffiliateJob): string {
  const preset = SFX_PRESETS.find((s) => s.id === job.sfxId) ?? SFX_PRESETS[0];
  const lines = [
    "Buatkan VIDEO AFFILIATE REALISTIS untuk saya memakai kemampuan generate video kamu, dengan metode Clone Motion Video berikut:",
    "",
    "SUMBER GERAKAN (clone motion):",
    ...(job.hasMotionFile
      ? [
          `- File video gerakan terlampir${job.motionFileName ? ` (${job.motionFileName})` : ""} adalah video referensi yang gerakannya harus di-clone.`,
        ]
      : []),
    ...(job.referenceLink
      ? [
          `- Link video referensi yang gerakannya harus di-clone: ${job.referenceLink}`,
          "- Buka/tonton link itu lebih dulu untuk mempelajari gerakannya. Bila link tidak bisa kamu akses, jangan berhenti: buat video demonstrasi produk yang natural mengikuti pola umum video affiliate sejenis (manusia menunjukkan, memakai, dan memperagakan produk ke kamera) dan sebutkan di balasan bahwa link referensi tidak terakses.",
        ]
      : []),
    "- Clone persis: urutan gerakan tubuh dan tangan, timing/ritme tiap gerakan, gerakan kamera, framing, dan sudut pengambilan gambar dari video referensi. Pertahankan performa dan timing-nya; yang diganti hanya orang dan produknya.",
    "- Hindari: identity drift (wajah/rambut/pakaian berubah di tengah), anggota tubuh ekstra, tangan rusak/meleleh, produk berubah bentuk (warping), dan teks tambahan yang tidak diminta.",
    "",
    "PRODUK (product lock — WAJIB persis sama):",
    ...(job.hasProductImage
      ? [
          "- Foto produk terlampir adalah produk yang harus tampil dan diperagakan. Produk di video WAJIB persis sama dengan foto: bentuk, proporsi, warna, material, logo, dan teks label tidak berubah.",
        ]
      : []),
    ...(job.productLink
      ? [
          `- Link produk: ${job.productLink}`,
          "- Buka link itu untuk melihat foto dan detail produknya; produk di video WAJIB persis sama dengan produk di link itu: bentuk, proporsi, warna, material, logo, dan teks label tidak berubah. Bila link tidak bisa kamu akses dan tidak ada foto produk terlampir, jangan berhenti: buat produk generik sesuai nama/catatan di bawah dan sebutkan di balasan bahwa link produk tidak terakses.",
        ]
      : []),
    ...(job.productName ? [`- Nama produk: ${job.productName}`] : []),
    "- Dilarang: redesign produk, mengganti warna, mengganti nama/merek, menambah aksesori, mengubah jumlah produk, atau menampilkan varian lain. Satu produk yang sama dari awal sampai akhir.",
    "",
    "KARAKTER / MODEL MANUSIA:",
    ...(job.hasCharacterImage
      ? [
          "- Foto karakter terlampir adalah manusia yang memperagakan produk: pertahankan wajah, rambut, warna kulit, dan pakaiannya konsisten di seluruh video.",
        ]
      : [
          "- Buat satu model manusia realistis yang cocok dengan produk dan target pembelinya, konsisten wajah/rambut/pakaiannya di seluruh video, memperagakan produk dengan ekspresi natural seperti kreator affiliate sungguhan.",
        ]),
    "- Manusia harus benar-benar memegang/memakai/mendemonstrasikan produknya (bukan produk melayang sendiri), dengan tangan dan jari yang wajar.",
    "",
    "FORMAT:",
    `- Rasio aspek: ${job.ratio}`,
    ...(job.durationSec === null
      ? [
          "- Durasi: MENYESUAIKAN VIDEO REFERENSI. Ikuti durasi dan ritme video referensi; jangan memadatkan, mempercepat, atau memotong gerakan demi durasi tertentu.",
          "- Bila durasi referensi melebihi kemampuanmu dalam satu klip, buat segmen-segmen berurutan mengikuti urutan gerakan referensi lalu gabungkan semuanya menjadi SATU file video akhir sebelum dikirim; jangan kirim segmen terpisah sebagai hasil akhir.",
        ]
      : [
          `- Durasi yang diminta: sekitar ${job.durationSec} detik, dengan gerakan clone yang tetap utuh dan natural (sesuaikan dengan kemampuanmu bila tidak bisa persis).`,
          ...(job.durationSec > 10
            ? [
                `- Durasi sekitar ${job.durationSec} detik dalam SATU file video akhir. Bila kemampuanmu per klip terbatas, buat beberapa segmen berurutan lalu gabungkan menjadi satu file video akhir sebelum dikirim.`,
              ]
            : []),
        ]),
    "- Gaya visual: realistis seperti video affiliate sungguhan (bukan animasi, bukan kartun), pencahayaan natural, produk terlihat jelas dan menjadi fokus.",
    "",
    "SUARA:",
    `- Sound effect: ${preset.direction}`,
    ...(job.sfxCustom ? [`- Catatan sound effect tambahan: ${job.sfxCustom}`] : []),
    "- TANPA musik latar. Bila ada dialog/narasi, gunakan Bahasa Indonesia yang natural.",
    "",
    "TEKS LAYAR:",
    ...affiliateTextLines(job),
    ...(job.extraNote ? ["", `CATATAN TAMBAHAN DARI SAYA: ${job.extraNote}`] : []),
    "",
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini.",
    "Gambar diam (termasuk .webp/.png/.jpg) BUKAN hasil akhir. Kalau kamu membuat gambar sebagai langkah antara (mis. frame awal), lanjutkan sendiri dalam tugas yang sama sampai gambar itu menjadi video dan file videonya terkirim.",
    "Jangan berhenti di tengah dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai. Persetujuan sistem yang memang muncul dari aplikasi tetap akan saya putuskan sendiri.",
  ];
  return lines.join("\n");
}

export function buildAffiliateContinueCommand(job: AffiliateJob): string {
  if (job.kind === "cinematic" && job.cinematic) {
    const snap = job.cinematic;
    return buildCinematicContinueCommand(
      {
        productName: job.productName,
        moodId: snap.moodId,
        shotCount: snap.shotCount,
        durationSec: job.durationSec ?? cinematicShotTotalSec(snap.shots),
        ratio: job.ratio,
        referenceLink: job.referenceLink,
        headline: snap.headline,
        subheadline: snap.subheadline,
        cta: snap.cta,
        hasProductPhoto: job.hasProductImage,
        hasReferenceVideo: false,
        sfxDirection:
          (SFX_PRESETS.find((s) => s.id === job.sfxId) ?? SFX_PRESETS[0]).direction,
        sfxCustom: job.sfxCustom,
      },
      snap.shots
    );
  }
  return [
    "Lanjutkan tugas video affiliate sebelumnya sampai tuntas.",
    `Bahan awal: ${job.summary}`,
    ...(job.referenceLink ? [`- Link video referensi (clone gerakannya): ${job.referenceLink}`] : []),
    ...(job.productLink ? [`- Link produk (product lock, produk persis sama): ${job.productLink}`] : []),
    ...(job.productName ? [`- Nama produk: ${job.productName}`] : []),
    `- Rasio aspek: ${job.ratio}`,
    ...(job.durationSec === null
      ? [
          "- Durasi: MENYESUAIKAN VIDEO REFERENSI; jangan memadatkan, mempercepat, atau memotong gerakan.",
          "- Bila melebihi kemampuan satu klip, buat segmen berurutan lalu gabungkan menjadi SATU file video akhir sebelum dikirim.",
        ]
      : [`- Durasi yang diminta: sekitar ${job.durationSec} detik (sesuaikan dengan kemampuanmu bila tidak bisa persis).`]),
    "- Clone gerakan, timing, dan gerakan kamera dari video referensi; manusia memperagakan produk yang persis sama dengan foto/link produk (bentuk, warna, material, logo, teks label tidak berubah; tanpa redesign/recolor/rename). Hindari identity drift, anggota tubuh ekstra, dan tangan rusak.",
    `- Sound effect: ${(SFX_PRESETS.find((s) => s.id === job.sfxId) ?? SFX_PRESETS[0]).direction}${job.sfxCustom ? ` Catatan tambahan: ${job.sfxCustom}` : ""} Tanpa musik latar.`,
    ...affiliateTextLines(job),
    "Hasil sebelumnya baru berupa gambar diam, itu belum hasil akhir. Animasikan hasil/gambar tersebut memakai kemampuan generate video kamu menjadi video sungguhan dengan ketentuan di atas.",
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini. Jangan kirim gambar diam lagi sebagai hasil akhir, jangan berhenti di tengah, dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai.",
  ].join("\n");
}

async function fileToAttachment(file: File): Promise<{
  name: string;
  mimeType: string;
  dataBase64: string;
  size: number;
}> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return {
    name: file.name,
    mimeType: file.type || "application/octet-stream",
    dataBase64: btoa(binary),
    size: file.size,
  };
}

function setAttach(
  kind: "motion" | "product" | "character",
  file: File | null,
  host: StudioHost
): void {
  const current =
    kind === "motion" ? motionFile : kind === "product" ? productImage : characterImage;
  if (current) URL.revokeObjectURL(current.previewUrl);
  let next: AttachState | null = null;
  if (file) {
    if (file.size > MAX_ATTACH_BYTES) {
      formError = t("File is larger than 50 MB. Pick a smaller file.");
      next = null;
    } else {
      formError = "";
      next = { file, previewUrl: URL.createObjectURL(file) };
    }
  }
  if (kind === "motion") motionFile = next;
  else if (kind === "product") {
    productImage = next;
    // Catat foto terakhir untuk mode sinematik; melepas/mengganti foto
    // mengubah tanda tangan storyboard sehingga persetujuan gugur.
    cinematicPrefs.productPhotoName = next?.file.name ?? "";
    cinematicPrefs.productPhotoSize = next?.file.size ?? 0;
    saveCinematicPrefs();
    lifestylePrefs.productPhotoName = next?.file.name ?? "";
    lifestylePrefs.productPhotoSize = next?.file.size ?? 0;
    saveLifestylePrefs();
  } else characterImage = next;
  host.rerender();
}

/** Preview bunyi SFX lokal (WebAudio, tanpa file aset). */
let audioCtx: AudioContext | null = null;
function playSfxPreview(preset: SfxPreset, host: StudioHost): void {
  if (!preset.preview) return;
  if (playingSfxId === preset.id) {
    playingSfxId = null;
    host.rerender();
    return;
  }
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    void ctx.resume();
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    const noiseBuffer = (seconds: number) => {
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = preset.preview === "ruangan" ? last * 3.5 : white;
      }
      return buffer;
    };
    let duration = 0.6;
    if (preset.preview === "pop") {
      duration = 0.35;
      for (const at of [0, 0.16]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(720, now + at);
        osc.frequency.exponentialRampToValueAtTime(180, now + at + 0.09);
        gain.gain.setValueAtTime(0.9, now + at);
        gain.gain.exponentialRampToValueAtTime(0.001, now + at + 0.11);
        osc.connect(gain).connect(master);
        osc.start(now + at);
        osc.stop(now + at + 0.12);
      }
    } else if (preset.preview === "whoosh") {
      duration = 0.8;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(0.8);
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(400, now);
      filter.frequency.exponentialRampToValueAtTime(3200, now + 0.35);
      filter.frequency.exponentialRampToValueAtTime(500, now + 0.75);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.8, now + 0.3);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
      src.connect(filter).connect(gain).connect(master);
      src.start(now);
      src.stop(now + 0.8);
    } else if (preset.preview === "ketuk") {
      duration = 0.7;
      for (const at of [0, 0.22, 0.44]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(190, now + at);
        osc.frequency.exponentialRampToValueAtTime(90, now + at + 0.07);
        gain.gain.setValueAtTime(1, now + at);
        gain.gain.exponentialRampToValueAtTime(0.001, now + at + 0.09);
        osc.connect(gain).connect(master);
        osc.start(now + at);
        osc.stop(now + at + 0.1);
      }
    } else {
      duration = 1.4;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(1.4);
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 500;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.5, now + 0.25);
      gain.gain.setValueAtTime(0.5, now + 1.0);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.38);
      src.connect(filter).connect(gain).connect(master);
      src.start(now);
      src.stop(now + 1.4);
    }
    playingSfxId = preset.id;
    host.rerender();
    window.setTimeout(() => {
      if (playingSfxId === preset.id) {
        playingSfxId = null;
        host.rerender();
      }
    }, duration * 1000 + 60);
  } catch {
    playingSfxId = null;
    formError = t("Sound preview is not available in this app window.");
    host.rerender();
  }
}

export function bindAffiliateEvents(state: ManagerSnapshot, host: StudioHost): void {
  const root = document.querySelector<HTMLElement>(".affiliate-stage");
  if (!root) return;

  root
    .querySelector<HTMLSelectElement>("#affiliate-model-select")
    ?.addEventListener("change", (ev) => {
      setSelectedAccountUuid((ev.currentTarget as HTMLSelectElement).value);
      formError = "";
      host.rerender();
    });
  const bindText = (selector: string, set: (v: string) => void) => {
    root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.addEventListener(
      "input",
      (ev) => set((ev.currentTarget as HTMLInputElement).value)
    );
  };
  bindText("#affiliate-reference-link", (v) => (referenceLinkDraft = v));
  bindText("#affiliate-product-link", (v) => (productLinkDraft = v));
  bindText("#affiliate-product-name", (v) => (productNameDraft = v));
  bindText("#affiliate-extra-note", (v) => (extraNoteDraft = v));
  bindText("#affiliate-sfx-custom", (v) => {
    sfxCustomDraft = v;
    if (cinematicPrefs.mode === "cinematic") {
      cinematicPrefs.sfxCustom = v;
      saveCinematicPrefs();
    } else {
      cloneSfxCustomDraft = v;
    }
  });

  root
    .querySelector<HTMLSelectElement>("#affiliate-ratio-select")
    ?.addEventListener("change", (ev) => {
      ratio = (ev.currentTarget as HTMLSelectElement).value;
      host.rerender();
    });
  root
    .querySelector<HTMLSelectElement>("#affiliate-duration-select")
    ?.addEventListener("change", (ev) => {
      const v = (ev.currentTarget as HTMLSelectElement).value;
      durationSec = v === "reference" ? null : Number(v) || durationSec;
      host.rerender();
    });

  const bindFile = (kind: "motion" | "product" | "character") => {
    root
      .querySelector<HTMLInputElement>(`#affiliate-${kind}-input`)
      ?.addEventListener("change", (ev) => {
        const file = (ev.currentTarget as HTMLInputElement).files?.[0];
        if (file) setAttach(kind, file, host);
      });
  };
  bindFile("motion");
  bindFile("product");
  bindFile("character");

  // --- Mode Iklan Produk Sinematik ---
  const bindCinematicText = (
    selector: string,
    set: (v: string) => void,
    rerenderOnChange = false
  ) => {
    const input = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (!input) return;
    input.addEventListener("input", (ev) => {
      set((ev.currentTarget as HTMLInputElement).value);
      saveCinematicPrefs();
    });
    if (rerenderOnChange) {
      input.addEventListener("change", () => host.rerender());
    }
  };
  bindCinematicText("#cinematic-product-name", (v) => (cinematicPrefs.productName = v), true);
  bindCinematicText("#cinematic-reference-link", (v) => (cinematicPrefs.referenceLink = v), true);
  bindCinematicText("#cinematic-headline", (v) => (cinematicPrefs.headline = v));
  bindCinematicText("#cinematic-subheadline", (v) => (cinematicPrefs.subheadline = v));
  bindCinematicText("#cinematic-cta", (v) => (cinematicPrefs.cta = v));
  bindCinematicText("#cinematic-disclosure-text", (v) => (cinematicPrefs.disclosureText = v));
  bindCinematicText("#cinematic-concept-text", (v) => (cinematicPrefs.conceptText = v));
  root
    .querySelector<HTMLTextAreaElement>("#cinematic-manual-json")
    ?.addEventListener("input", (ev) => {
      cinematicManualRaw = (ev.currentTarget as HTMLTextAreaElement).value;
    });

  const bindCinematicSelect = (selector: string, set: (v: string) => void) => {
    root.querySelector<HTMLSelectElement>(selector)?.addEventListener("change", (ev) => {
      set((ev.currentTarget as HTMLSelectElement).value);
      saveCinematicPrefs();
      host.rerender();
    });
  };
  bindCinematicSelect("#cinematic-duration-select", (v) => {
    cinematicPrefs.durationSec = Number(v) || cinematicPrefs.durationSec;
  });
  bindCinematicSelect("#cinematic-ratio-select", (v) => {
    cinematicPrefs.ratio = v;
  });
  bindCinematicSelect("#cinematic-transition-duration", (v) => {
    cinematicPrefs.transitionDurationSec = Number(v) || 0.7;
  });

  const bindCinematicCheck = (selector: string, set: (v: boolean) => void) => {
    root.querySelector<HTMLInputElement>(selector)?.addEventListener("change", (ev) => {
      set((ev.currentTarget as HTMLInputElement).checked);
      saveCinematicPrefs();
      host.rerender();
    });
  };
  bindCinematicCheck("#cinematic-halal", (v) => (cinematicPrefs.halalConfirmed = v));
  bindCinematicCheck("#cinematic-honest", (v) => (cinematicPrefs.honestConfirmed = v));
  bindCinematicCheck("#cinematic-disclosure-enabled", (v) => (cinematicPrefs.disclosureEnabled = v));
  bindCinematicCheck("#cinematic-concept-enabled", (v) => (cinematicPrefs.conceptEnabled = v));

  // --- Mode Foto Produk Lifestyle ---
  const bindLifestyleText = (selector: string, set: (v: string) => void) => {
    const input = root.querySelector<HTMLInputElement>(selector);
    if (!input) return;
    input.addEventListener("input", (ev) => {
      set((ev.currentTarget as HTMLInputElement).value);
      saveLifestylePrefs();
    });
    input.addEventListener("change", () => host.rerender());
  };
  bindLifestyleText("#lifestyle-product-name", (v) => (lifestylePrefs.productName = v));
  bindLifestyleText("#lifestyle-product-note", (v) => (lifestylePrefs.productNote = v));
  root
    .querySelector<HTMLSelectElement>("#lifestyle-ratio-select")
    ?.addEventListener("change", (ev) => {
      lifestylePrefs.ratio = (ev.currentTarget as HTMLSelectElement).value;
      saveLifestylePrefs();
      host.rerender();
    });
  root
    .querySelector<HTMLInputElement>("#lifestyle-accent")
    ?.addEventListener("input", (ev) => {
      lifestylePrefs.accentColor = (ev.currentTarget as HTMLInputElement).value;
      saveLifestylePrefs();
    });
  root
    .querySelector<HTMLInputElement>("#lifestyle-accent")
    ?.addEventListener("change", () => host.rerender());
  const bindLifestyleCheck = (selector: string, set: (v: boolean) => void) => {
    root.querySelector<HTMLInputElement>(selector)?.addEventListener("change", (ev) => {
      set((ev.currentTarget as HTMLInputElement).checked);
      saveLifestylePrefs();
      host.rerender();
    });
  };
  bindLifestyleCheck("#lifestyle-halal", (v) => (lifestylePrefs.halalConfirmed = v));
  bindLifestyleCheck("#lifestyle-honest", (v) => (lifestylePrefs.honestConfirmed = v));

  // Edit shot: tanda tangan berubah sehingga persetujuan otomatis gugur.
  root
    .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-cinematic-shot-field]")
    .forEach((input) => {
      input.addEventListener("change", () => {
        const shot = cinematicPrefs.shots[Number(input.dataset.index)];
        if (!shot) return;
        const field = input.dataset.cinematicShotField;
        if (field === "durationSec") {
          const parsed = Number(input.value.replace(",", "."));
          shot.durationSec =
            Number.isFinite(parsed) && parsed >= 0.5 ? Math.round(parsed * 10) / 10 : shot.durationSec;
        } else if (
          field === "visual" ||
          field === "camera" ||
          field === "lighting" ||
          field === "texture" ||
          field === "environment" ||
          field === "text"
        ) {
          shot[field] = input.value;
        }
        saveCinematicPrefs();
        host.rerender();
      });
    });

  // Teks Editor final pada kartu job: disimpan ke snapshot job agar
  // render ulang memakai teks terbaru tanpa kuota.
  root.querySelectorAll<HTMLInputElement>("[data-cinematic-job-field]").forEach((input) => {
    input.addEventListener("input", () => {
      const job = jobs.find((j) => j.id === input.dataset.jobId);
      const field = input.dataset.cinematicJobField;
      if (!job?.cinematic) return;
      if (field === "headline" || field === "subheadline" || field === "cta") {
        job.cinematic[field] = input.value;
        saveJobs();
      }
    });
  });
  root
    .querySelectorAll<HTMLSelectElement>("[data-cinematic-job-transition]")
    .forEach((select) => {
      select.addEventListener("change", () => {
        const job = jobs.find((j) => j.id === select.dataset.cinematicJobTransition);
        if (!job?.cinematic) return;
        if (FAEDAH_TRANSITIONS.some((x) => x.id === select.value)) {
          job.cinematic.transition = select.value as FaedahTransitionId;
          saveJobs();
        }
        host.rerender();
      });
    });
  root
    .querySelectorAll<HTMLSelectElement>("[data-cinematic-job-transition-duration]")
    .forEach((select) => {
      select.addEventListener("change", () => {
        const job = jobs.find(
          (j) => j.id === select.dataset.cinematicJobTransitionDuration
        );
        if (!job?.cinematic) return;
        job.cinematic.transitionDurationSec = Number(select.value) || 0.7;
        saveJobs();
        host.rerender();
      });
    });

  root.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const removeBtn = target.closest<HTMLButtonElement>("[data-affiliate-remove]");
    if (removeBtn) {
      const kind = removeBtn.dataset.affiliateRemove as
        | "motion"
        | "product"
        | "character";
      setAttach(kind, null, host);
      return;
    }
    const sfxPlay = target.closest<HTMLButtonElement>("[data-affiliate-sfx-play]");
    if (sfxPlay) {
      const preset = SFX_PRESETS.find((s) => s.id === sfxPlay.dataset.affiliateSfxPlay);
      if (preset) playSfxPreview(preset, host);
      return;
    }
    const sfxBtn = target.closest<HTMLButtonElement>("[data-affiliate-sfx]");
    if (sfxBtn) {
      sfxId = sfxBtn.dataset.affiliateSfx ?? sfxId;
      if (cinematicPrefs.mode === "cinematic") {
        cinematicPrefs.sfxId = sfxId;
        saveCinematicPrefs();
      } else {
        cloneSfxId = sfxId;
      }
      host.rerender();
      return;
    }
    const modeBtn = target.closest<HTMLButtonElement>("[data-affiliate-mode]");
    if (modeBtn) {
      const rawMode = modeBtn.dataset.affiliateMode;
      const nextMode =
        rawMode === "cinematic" || rawMode === "lifestyle" ? rawMode : "clone";
      if (nextMode !== cinematicPrefs.mode) {
        // Simpan SFX mode video yang ditinggalkan; mode foto tidak
        // memakai SFX sehingga tidak menimpa pilihan kedua mode video.
        if (cinematicPrefs.mode === "clone") {
          cloneSfxId = sfxId;
          cloneSfxCustomDraft = sfxCustomDraft;
        } else if (cinematicPrefs.mode === "cinematic") {
          cinematicPrefs.sfxId = sfxId;
          cinematicPrefs.sfxCustom = sfxCustomDraft;
        }
        if (nextMode === "clone") {
          sfxId = cloneSfxId;
          sfxCustomDraft = cloneSfxCustomDraft;
        } else if (nextMode === "cinematic") {
          sfxId = cinematicPrefs.sfxId;
          sfxCustomDraft = cinematicPrefs.sfxCustom;
        }
        cinematicPrefs.mode = nextMode;
        formError = "";
        saveCinematicPrefs();
        host.rerender();
      }
      return;
    }
    const lifestyleSceneBtn = target.closest<HTMLButtonElement>("[data-lifestyle-scene]");
    if (lifestyleSceneBtn) {
      const id = lifestyleSceneBtn.dataset.lifestyleScene ?? "";
      if (LIFESTYLE_SCENES.some((x) => x.id === id)) {
        lifestylePrefs.sceneIds = lifestylePrefs.sceneIds.includes(id)
          ? lifestylePrefs.sceneIds.filter((x) => x !== id)
          : [...lifestylePrefs.sceneIds, id];
        saveLifestylePrefs();
        host.rerender();
      }
      return;
    }
    const lifestyleMoodBtn = target.closest<HTMLButtonElement>("[data-lifestyle-mood]");
    if (lifestyleMoodBtn) {
      lifestylePrefs.moodId = lifestyleMoodById(
        lifestyleMoodBtn.dataset.lifestyleMood ?? ""
      ).id;
      saveLifestylePrefs();
      host.rerender();
      return;
    }
    const lifestyleModelBtn = target.closest<HTMLButtonElement>("[data-lifestyle-model]");
    if (lifestyleModelBtn) {
      lifestylePrefs.modelId = lifestyleModelById(
        lifestyleModelBtn.dataset.lifestyleModel ?? ""
      ).id;
      saveLifestylePrefs();
      host.rerender();
      return;
    }
    const lifestyleCountBtn = target.closest<HTMLButtonElement>("[data-lifestyle-count]");
    if (lifestyleCountBtn) {
      const n = Number(lifestyleCountBtn.dataset.lifestyleCount);
      if ((LIFESTYLE_COUNTS as readonly number[]).includes(n)) {
        lifestylePrefs.count = n;
        saveLifestylePrefs();
        host.rerender();
      }
      return;
    }
    if (target.closest("#lifestyle-accent-clear")) {
      lifestylePrefs.accentColor = "";
      saveLifestylePrefs();
      host.rerender();
      return;
    }
    const moodBtn = target.closest<HTMLButtonElement>("[data-cinematic-mood]");
    if (moodBtn) {
      cinematicPrefs.moodId = cinematicMoodById(moodBtn.dataset.cinematicMood ?? "").id;
      saveCinematicPrefs();
      host.rerender();
      return;
    }
    const shotCountBtn = target.closest<HTMLButtonElement>("[data-cinematic-shot-count]");
    if (shotCountBtn) {
      cinematicPrefs.shotCount = shotCountBtn.dataset.cinematicShotCount === "9" ? 9 : 6;
      saveCinematicPrefs();
      host.rerender();
      return;
    }
    const transitionBtn = target.closest<HTMLButtonElement>("[data-cinematic-transition]");
    if (transitionBtn) {
      const id = transitionBtn.dataset.cinematicTransition ?? "";
      if (FAEDAH_TRANSITIONS.some((x) => x.id === id)) {
        cinematicPrefs.transition = id as FaedahTransitionId;
        saveCinematicPrefs();
        host.rerender();
      }
    }
  });

  root
    .querySelector<HTMLButtonElement>("#affiliate-generate-btn")
    ?.addEventListener("click", () => {
      void generate(state, host);
    });

  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-approve]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.affiliateApprove);
      const decision = btn.dataset.affiliateDecision ?? "";
      if (!job?.assistantMsgId || !decision) return;
      void invoke<ManagerSnapshot>("resolve_direct_approval", {
        providerId: "muse",
        uuid: job.accountUuid,
        msgId: job.approvalMsgId || job.assistantMsgId,
        decision,
      })
        .then((next) => {
          host.applySnapshot(next);
          syncAffiliateJobs(next);
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.affiliateCancel);
      if (!job?.assistantMsgId) return;
      void invoke<ManagerSnapshot>("cancel_direct_message", {
        providerId: "muse",
        uuid: job.accountUuid,
        msgId: job.assistantMsgId,
      })
        .then((next) => {
          host.applySnapshot(next);
          syncAffiliateJobs(next);
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-continue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.affiliateContinue);
      if (job) void continueJob(job, state, host);
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-resync]").forEach((btn) => {
    btn.addEventListener("click", () => {
      btn.disabled = true;
      void invoke<ManagerSnapshot>("get_manager_state")
        .then((next) => {
          host.applySnapshot(next);
          syncAffiliateJobs(next);
          const job = jobs.find((j) => j.id === btn.dataset.affiliateResync);
          formError =
            job?.kind === "lifestyle"
              ? lifestyleImageCount(job) >= Math.max(1, job.lifestyle?.plan.length ?? 1)
                ? ""
                : t("Some photos are still not in the target account messages captured by the app. Wait a moment, then fetch again — no need to generate again.")
              : job && hasVideoMedia(job.media)
                ? ""
                : t("The video file is still not in the target account messages captured by the app. Wait a moment, then fetch again — no need to generate again.");
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      jobs = jobs.filter((j) => j.id !== btn.dataset.affiliateDelete);
      saveJobs();
      host.rerender();
    });
  });
  root
    .querySelector<HTMLButtonElement>("#affiliate-clear-finished")
    ?.addEventListener("click", () => {
      const lifestyleMode = cinematicPrefs.mode === "lifestyle";
      jobs = jobs.filter(
        (j) =>
          (lifestyleMode ? j.kind !== "lifestyle" : j.kind === "lifestyle") ||
          (j.status !== "selesai" && j.status !== "gagal" && j.status !== "belum_video")
      );
      saveJobs();
      host.rerender();
    });
  root
    .querySelector<HTMLButtonElement>("#cinematic-storyboard-btn")
    ?.addEventListener("click", () => {
      void makeCinematicStoryboard(state, host);
    });
  root
    .querySelector<HTMLButtonElement>("#cinematic-manual-toggle")
    ?.addEventListener("click", () => {
      cinematicManualOpen = !cinematicManualOpen;
      host.rerender();
    });
  root
    .querySelector<HTMLButtonElement>("#cinematic-manual-apply")
    ?.addEventListener("click", () => {
      const raw =
        root.querySelector<HTMLTextAreaElement>("#cinematic-manual-json")?.value ??
        cinematicManualRaw;
      const shots = parseCinematicStoryboard(raw, cinematicPrefs.durationSec);
      if (!shots) {
        cinematicManualRaw = raw;
        formError = t("That text still cannot be read as structured data. Check the JSON shape.");
        host.rerender();
        return;
      }
      cinematicPrefs.shots = shots;
      cinematicPrefs.approvedSignature = "";
      cinematicManualRaw = "";
      cinematicManualOpen = false;
      formError = "";
      saveCinematicPrefs();
      host.rerender();
    });
  root
    .querySelector<HTMLButtonElement>("#cinematic-manual-default")
    ?.addEventListener("click", () => {
      if (!cinematicPrefs.productName.trim()) {
        formError = t("Fill the product name first, then use the default storyboard.");
        host.rerender();
        return;
      }
      cinematicPrefs.shots = defaultCinematicShots(cinematicPromptInput());
      cinematicPrefs.approvedSignature = "";
      cinematicManualRaw = "";
      cinematicManualOpen = false;
      formError = "";
      saveCinematicPrefs();
      host.rerender();
    });
  root
    .querySelector<HTMLButtonElement>("#cinematic-approve-storyboard")
    ?.addEventListener("click", () => {
      if (!cinematicPrefs.shots.length || cinematicBusy || dispatching) return;
      cinematicPrefs.approvedSignature = cinematicCurrentSignature();
      formError = "";
      saveCinematicPrefs();
      host.rerender();
    });
  root
    .querySelector<HTMLButtonElement>("#cinematic-normalize-timing")
    ?.addEventListener("click", () => {
      cinematicPrefs.shots = normalizeShotTiming(
        cinematicPrefs.shots,
        cinematicPrefs.durationSec
      );
      saveCinematicPrefs();
      host.rerender();
    });
  root
    .querySelector<HTMLButtonElement>("#lifestyle-approve-plan")
    ?.addEventListener("click", () => {
      if (!lifestylePlan().length || dispatching) return;
      lifestylePrefs.approvedSignature = lifestyleCurrentSignature();
      formError = "";
      saveLifestylePrefs();
      host.rerender();
    });
  root
    .querySelector<HTMLButtonElement>("#lifestyle-generate-btn")
    ?.addEventListener("click", () => {
      void generateLifestyle(state, host);
    });
  root.querySelectorAll<HTMLButtonElement>("[data-lifestyle-redo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.lifestyleRedo);
      if (job) {
        void redoLifestylePhoto(
          job,
          btn.dataset.lifestyleScene ?? "",
          Number(btn.dataset.lifestyleVariant ?? 0),
          state,
          host
        );
      }
    });
  });
  root
    .querySelectorAll<HTMLButtonElement>("[data-lifestyle-download-all]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const job = jobs.find((j) => j.id === btn.dataset.lifestyleDownloadAll);
        if (job) void downloadAllLifestylePhotos(job, host);
      });
    });
  root
    .querySelector<HTMLButtonElement>("#cinematic-generate-btn")
    ?.addEventListener("click", () => {
      void generateCinematic(state, host);
    });
  root.querySelectorAll<HTMLButtonElement>("[data-cinematic-approve]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const decision = btn.dataset.cinematicApprove ?? "";
      if (!decision || !cinematicPrefs.approvalMsgId || !cinematicPrefs.approvalAccountUuid) {
        return;
      }
      btn.disabled = true;
      void invoke<ManagerSnapshot>("resolve_direct_approval", {
        providerId: "muse",
        uuid: cinematicPrefs.approvalAccountUuid,
        msgId: cinematicPrefs.approvalMsgId,
        decision,
      })
        .then((next) => {
          host.applySnapshot(next);
          cinematicPrefs.approval = null;
          cinematicPrefs.approvalMsgId = "";
          cinematicPrefs.approvalAccountUuid = "";
          formError = "";
          saveCinematicPrefs();
          host.rerender();
          // Lanjut menunggu balasan yang sama; perintah tidak dikirim ulang.
          void resumeCinematicStoryboard(host);
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-cinematic-render]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.cinematicRender);
      if (job) void renderCinematicFinal(job, host);
    });
  });
  bindVpsEvents(root, "affiliate", host, (jobId) => jobs.find((j) => j.id === jobId)?.media);
}

async function generate(state: ManagerSnapshot, host: StudioHost): Promise<void> {
  if (dispatching || cinematicBusy || cinematicPrefs.pending || cinematicPrefs.approval) {
    return;
  }
  const account = museAccounts(state).find((a) => a.uuid === selectedAccountUuid(state));
  if (!account) {
    formError = t("Add and log in to a Muse account first.");
    host.rerender();
    return;
  }
  if (!referenceLinkDraft.trim() && !motionFile) {
    formError = t("Paste the reference video link or attach a motion video file first.");
    host.rerender();
    return;
  }
  if (!productLinkDraft.trim() && !productImage) {
    formError = t("Attach a product image file or paste a product link first.");
    host.rerender();
    return;
  }
  if (account.authState !== "authenticated") {
    formError = t("This Muse account is not logged in yet. Log in from the sidebar, then try again.");
    host.rerender();
    return;
  }

  const preset = sfxPreset();
  const summaryParts = [
    productNameDraft.trim() || t("Affiliate product"),
    motionFile
      ? `${t("Motion video file")}: ${motionFile.file.name}`
      : `${t("Reference link")}: ${referenceLinkDraft.trim()}`,
    productImage
      ? `${t("Product photo")}: ${productImage.file.name}`
      : `${t("Product link")}: ${productLinkDraft.trim()}`,
    ...(characterImage ? [`${t("Character photo")}: ${characterImage.file.name}`] : []),
    ...(extraNoteDraft.trim() ? [extraNoteDraft.trim()] : []),
  ];
  const job: AffiliateJob = {
    id: `affiliate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    accountUuid: account.uuid,
    accountName: accountDisplayName(account),
    summary: summaryParts.join(" · "),
    productName: productNameDraft.trim(),
    referenceLink: referenceLinkDraft.trim(),
    productLink: productLinkDraft.trim(),
    extraNote: extraNoteDraft.trim(),
    hasMotionFile: Boolean(motionFile),
    motionFileName: motionFile?.file.name,
    hasProductImage: Boolean(productImage),
    hasCharacterImage: Boolean(characterImage),
    ratio,
    durationSec,
    durationLabel: durationLabel(durationSec),
    sfxId: preset.id,
    sfxLabel: t(preset.labelKey),
    sfxCustom: sfxCustomDraft.trim(),
    noSubtitle: affiliateNoSubtitleEnabled(),
    // Mode tanpa subtitle tidak menyimpan paket font: riwayat menampilkan
    // "Tanpa subtitle" dan perintah lanjutannya mengikuti flag job ini,
    // bukan pilihan panel saat itu.
    fontStyleName: affiliateNoSubtitleEnabled()
      ? t("No subtitles")
      : selectedFontPreset().name,
    fontFamily: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPreset().font,
    fontSupportFamily: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPreset().supportFont,
    fontCharacter: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPreset().character,
    fontPaletteName: affiliateNoSubtitleEnabled()
      ? undefined
      : studioCustomAccent()
        ? `${selectedFontPalette().name} (aksen custom)`
        : selectedFontPalette().name,
    fontAccent: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPalette().accent,
    fontTextColor: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPalette().text,
    createdAtMs: Date.now(),
    lastDispatchAtMs: Date.now(),
    status: "mengirim",
    assistantMsgId: null,
    replyText: "",
    error: null,
    media: [],
    approval: null,
  };
  const knownMsgIds = new Set(
    (state.cueDirectChats ?? [])
      .find((c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid)
      ?.messages.map((m) => m.id) ?? []
  );
  jobs = [job, ...jobs].slice(0, MAX_JOBS);
  saveJobs();
  dispatching = true;
  formError = "";
  host.rerender();

  try {
    const attachments = await Promise.all(
      [motionFile, productImage, characterImage]
        .filter((a): a is AttachState => Boolean(a))
        .map((a) => fileToAttachment(a.file))
    );
    const next = await invoke<ManagerSnapshot>("send_direct_message", {
      providerId: "muse",
      uuid: account.uuid,
      content: buildAffiliateCommand(job),
      attachments: attachments.length ? attachments : undefined,
    });
    const chat = (next.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid
    );
    const assistantMsg = [...(chat?.messages ?? [])]
      .reverse()
      .find((m) => m.role === "assistant" && !knownMsgIds.has(m.id));
    if (assistantMsg) {
      job.assistantMsgId = assistantMsg.id;
      job.status = "berjalan";
    } else {
      job.status = "gagal";
      job.error = t("The command was sent but its reply could not be tracked. Check the account chat.");
    }
    saveJobs();
    host.applySnapshot(next);
    syncAffiliateJobs(next);
  } catch (err) {
    job.status = "gagal";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}

async function continueJob(
  job: AffiliateJob,
  state: ManagerSnapshot,
  host: StudioHost
): Promise<void> {
  syncAffiliateJobs(state);
  if (dispatching || job.status !== "belum_video" || hasVideoMedia(job.media)) {
    host.rerender();
    return;
  }
  const account = museAccounts(state).find((a) => a.uuid === job.accountUuid);
  if (!account || account.authState !== "authenticated") {
    formError = t("This Muse account is not logged in yet. Log in from the sidebar, then try again.");
    host.rerender();
    return;
  }
  const knownMsgIds = new Set(
    (state.cueDirectChats ?? [])
      .find((c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid)
      ?.messages.map((m) => m.id) ?? []
  );
  job.baseMedia = job.media;
  job.continueCount = (job.continueCount ?? 0) + 1;
  job.lastDispatchAtMs = Date.now();
  job.status = "mengirim";
  job.error = null;
  job.approval = null;
  dispatching = true;
  formError = "";
  saveJobs();
  host.rerender();
  try {
    const next = await invoke<ManagerSnapshot>("send_direct_message", {
      providerId: "muse",
      uuid: account.uuid,
      content: buildAffiliateContinueCommand(job),
    });
    const chat = (next.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid
    );
    const assistantMsg = [...(chat?.messages ?? [])]
      .reverse()
      .find((m) => m.role === "assistant" && !knownMsgIds.has(m.id));
    if (assistantMsg) {
      job.assistantMsgId = assistantMsg.id;
      job.status = "berjalan";
    } else {
      job.status = "belum_video";
      job.error = t("The command was sent but its reply could not be tracked. Check the account chat.");
    }
    saveJobs();
    host.applySnapshot(next);
    syncAffiliateJobs(next);
  } catch (err) {
    job.status = "belum_video";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}

// ---------------------------------------------------------------------------
// Mode Iklan Produk Sinematik: storyboard terstruktur, generate visual
// bersih, dan Editor final VPS. Persetujuan sistem tidak pernah dijawab
// otomatis; sesudah Andro memutuskan, polling balasan yang sama
// dilanjutkan tanpa mengirim perintah lagi.
// ---------------------------------------------------------------------------

function cinematicChatMessages(state: ManagerSnapshot, accountUuid: string) {
  const chat = (state.cueDirectChats ?? []).find(
    (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === accountUuid
  );
  const seen = new Set<string>();
  return [
    ...(chat?.messages ?? []),
    ...(chat?.archivedTopics?.flatMap((x) => x.messages) ?? []),
  ]
    .filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
}

async function dispatchCinematicCommand(
  state: ManagerSnapshot,
  host: StudioHost,
  accountUuid: string,
  content: string,
  attachments?: Array<{
    name: string;
    mimeType: string;
    dataBase64: string;
    size: number;
  }>
): Promise<string> {
  const known = new Set(cinematicChatMessages(state, accountUuid).map((m) => m.id));
  const next = await invoke<ManagerSnapshot>("send_direct_message", {
    providerId: "muse",
    uuid: accountUuid,
    content,
    attachments: attachments?.length ? attachments : undefined,
  });
  host.applySnapshot(next);
  const assistant = [...cinematicChatMessages(next, accountUuid)]
    .reverse()
    .find((m) => m.role === "assistant" && !known.has(m.id));
  if (!assistant) {
    throw new Error(
      t("The command was sent but its reply could not be tracked. Check the account chat.")
    );
  }
  return assistant.id;
}

async function waitCinematicReply(
  host: StudioHost,
  pending: CinematicPending
): Promise<string> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const state = await invoke<ManagerSnapshot>("get_manager_state");
    host.applySnapshot(state);
    const turn = collectJobMessages(
      cinematicChatMessages(state, pending.accountUuid),
      pending.assistantMsgId,
      pending.dispatchedAtMs
    );
    const approvalMsg = turn.find((m) => m.status === "waiting_approval");
    if (approvalMsg?.pendingApproval) {
      cinematicPrefs.approval = approvalMsg.pendingApproval;
      cinematicPrefs.approvalMsgId = approvalMsg.id;
      cinematicPrefs.approvalAccountUuid = pending.accountUuid;
      saveCinematicPrefs();
      host.rerender();
      throw new Error(t("Waiting for your approval in this panel."));
    }
    const latest = turn[turn.length - 1];
    if (latest) {
      if (latest.status === "done") {
        const text =
          [...turn].reverse().find((m) => (m.content ?? "").trim())?.content ?? "";
        if (text.trim()) return text;
      }
      if (latest.status === "error") {
        throw new Error(latest.error || t("The target account stopped with an error."));
      }
      if (latest.status === "needs_auth") {
        throw new Error(t("The target account needs to log in again."));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error(
    t("The target account is taking too long. Check its main chat, then try again.")
  );
}

function applyCinematicShots(shots: CinematicShot[]): void {
  cinematicPrefs.shots = shots;
  cinematicPrefs.approvedSignature = "";
  cinematicPrefs.pending = null;
  cinematicPrefs.approval = null;
  cinematicPrefs.approvalMsgId = "";
  cinematicPrefs.approvalAccountUuid = "";
  cinematicManualRaw = "";
  cinematicManualOpen = false;
  formError = "";
  saveCinematicPrefs();
}

/**
 * Tunggu + urai storyboard yang sedang pending. Parse gagal pada tahap
 * storyboard memicu SATU retry perbaikan format ke akun yang sama;
 * gagal lagi membuka editor manual dengan balasan mentahnya.
 */
async function finishCinematicStoryboard(host: StudioHost): Promise<void> {
  const pending = cinematicPrefs.pending;
  if (!pending) return;
  const reply = await waitCinematicReply(host, pending);
  const shots = parseCinematicStoryboard(reply, cinematicPrefs.durationSec);
  if (shots) {
    applyCinematicShots(shots);
    return;
  }
  if (pending.stage === "repair") {
    cinematicPrefs.pending = null;
    cinematicManualRaw = reply;
    cinematicManualOpen = true;
    formError = t(
      "The account reply could not be read as structured data. Fix it in the manual editor below, then press Read again."
    );
    saveCinematicPrefs();
    return;
  }
  const repair = [
    "Balasanmu sebelumnya belum sesuai format JSON yang diminta.",
    'Perbaiki dan kirim ulang HANYA JSON valid dengan skema: {"shots":[{"visual":"","camera":"","lighting":"","texture":"","environment":"","text":"","durationSec":0}]}',
    "Jangan menambah penjelasan di luar JSON. Isi datanya pertahankan dari balasan sebelumnya; jangan mengarang data baru.",
    "",
    "BALASAN SEBELUMNYA:",
    reply.slice(0, 12000),
  ].join("\n");
  const state = await invoke<ManagerSnapshot>("get_manager_state");
  host.applySnapshot(state);
  const repairMsgId = await dispatchCinematicCommand(
    state,
    host,
    pending.accountUuid,
    repair
  );
  cinematicPrefs.pending = {
    accountUuid: pending.accountUuid,
    assistantMsgId: repairMsgId,
    dispatchedAtMs: Date.now(),
    stage: "repair",
  };
  saveCinematicPrefs();
  host.rerender();
  await finishCinematicStoryboard(host);
}

async function resumeCinematicStoryboard(host: StudioHost): Promise<void> {
  if (cinematicBusy || dispatching || !cinematicPrefs.pending || cinematicPrefs.approval) {
    return;
  }
  cinematicBusy = "storyboard";
  formError = "";
  host.rerender();
  try {
    await finishCinematicStoryboard(host);
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
  } finally {
    cinematicBusy = "";
    saveCinematicPrefs();
    host.rerender();
  }
}

async function makeCinematicStoryboard(
  state: ManagerSnapshot,
  host: StudioHost
): Promise<void> {
  if (cinematicBusy || dispatching) return;
  if (cinematicPrefs.approval) {
    formError = t("Waiting for your approval in this panel.");
    host.rerender();
    return;
  }
  // Balasan lama masih pending (mis. sesudah persetujuan/restart):
  // lanjut menunggu, jangan kirim perintah storyboard kedua.
  if (cinematicPrefs.pending && !cinematicPrefs.approval) {
    await resumeCinematicStoryboard(host);
    return;
  }
  const missing = cinematicMissing(false);
  if (missing.length) {
    formError = t("Still needed for the storyboard: {0}.", missing.join(", "));
    host.rerender();
    return;
  }
  const account = museAccounts(state).find(
    (a) => a.uuid === selectedAccountUuid(state)
  );
  if (!account) {
    formError = t("Add and log in to a Muse account first.");
    host.rerender();
    return;
  }
  if (account.authState !== "authenticated") {
    formError = t(
      "This Muse account is not logged in yet. Log in from the sidebar, then try again."
    );
    host.rerender();
    return;
  }
  cinematicBusy = "storyboard";
  formError = "";
  cinematicManualRaw = "";
  cinematicManualOpen = false;
  cinematicPrefs.approval = null;
  cinematicPrefs.approvalMsgId = "";
  cinematicPrefs.approvalAccountUuid = "";
  host.rerender();
  try {
    const attachments = await Promise.all(
      [productImage, motionFile]
        .filter((a): a is AttachState => Boolean(a))
        .map((a) => fileToAttachment(a.file))
    );
    const msgId = await dispatchCinematicCommand(
      state,
      host,
      account.uuid,
      buildCinematicStoryboardCommand(cinematicPromptInput()),
      attachments
    );
    cinematicPrefs.pending = {
      accountUuid: account.uuid,
      assistantMsgId: msgId,
      dispatchedAtMs: Date.now(),
      stage: "storyboard",
    };
    saveCinematicPrefs();
    host.rerender();
    await finishCinematicStoryboard(host);
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
  } finally {
    cinematicBusy = "";
    saveCinematicPrefs();
    host.rerender();
  }
}

async function generateCinematic(
  state: ManagerSnapshot,
  host: StudioHost
): Promise<void> {
  if (dispatching || cinematicBusy) return;
  if (cinematicPrefs.pending || cinematicPrefs.approval) {
    formError = t("Finish the storyboard that is still running first, then generate.");
    host.rerender();
    return;
  }
  const missing = cinematicMissing(true);
  if (missing.length) {
    formError = t("Still needed to generate: {0}.", missing.join(", "));
    host.rerender();
    return;
  }
  const account = museAccounts(state).find(
    (a) => a.uuid === selectedAccountUuid(state)
  );
  if (!account) {
    formError = t("Add and log in to a Muse account first.");
    host.rerender();
    return;
  }
  if (account.authState !== "authenticated") {
    formError = t(
      "This Muse account is not logged in yet. Log in from the sidebar, then try again."
    );
    host.rerender();
    return;
  }
  const signature = cinematicCurrentSignature();
  const alreadyRunning = jobs.some(
    (j) =>
      j.kind === "cinematic" &&
      j.cinematic?.approvedSignature === signature &&
      (j.status === "mengirim" ||
        j.status === "berjalan" ||
        j.status === "menunggu_persetujuan")
  );
  if (alreadyRunning) {
    formError = t(
      "This approved storyboard is already generating. Wait for it in Results instead of spending quota twice."
    );
    host.rerender();
    return;
  }

  const prefs = cinematicPrefs;
  const preset = sfxPreset();
  const mood = cinematicMoodById(prefs.moodId);
  const shots = prefs.shots.map((s) => ({ ...s }));
  const totalSec = cinematicShotTotalSec(shots);
  const noSubtitle = affiliateNoSubtitleEnabled();
  const job: AffiliateJob = {
    id: `affiliate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: "cinematic",
    cinematic: {
      moodId: mood.id,
      moodLabel: t(mood.labelKey),
      shotCount: prefs.shotCount,
      shots,
      headline: prefs.headline.trim() || prefs.productName.trim(),
      subheadline: prefs.subheadline.trim(),
      cta: prefs.cta.trim(),
      disclosureEnabled: prefs.disclosureEnabled,
      disclosureText: prefs.disclosureText.trim(),
      conceptEnabled: prefs.conceptEnabled,
      conceptText: prefs.conceptText.trim(),
      transition: prefs.transition,
      transitionDurationSec: prefs.transitionDurationSec,
      productPhotoName: productImage?.file.name ?? prefs.productPhotoName,
      productPhotoSize: productImage?.file.size ?? prefs.productPhotoSize,
      referenceVideoName: motionFile?.file.name,
      approvedSignature: signature,
      renderStatus: "belum",
      renderError: "",
      finalPath: "",
      finalName: "",
      finalSizeBytes: 0,
      finalDurationSec: 0,
      renderLog: "",
      renderWarnings: [],
    },
    accountUuid: account.uuid,
    accountName: accountDisplayName(account),
    summary: [
      `${t("Cinematic Product Ad")}: ${prefs.productName.trim()}`,
      `${t("Cinematic mood")}: ${t(mood.labelKey)}`,
      `${t("Product photo")}: ${productImage?.file.name ?? prefs.productPhotoName}`,
      ...(prefs.referenceLink.trim()
        ? [`${t("Reference link")}: ${prefs.referenceLink.trim()}`]
        : []),
      ...(motionFile ? [`${t("Reference video")}: ${motionFile.file.name}`] : []),
    ].join(" · "),
    productName: prefs.productName.trim(),
    referenceLink: prefs.referenceLink.trim(),
    productLink: "",
    extraNote: "",
    hasMotionFile: Boolean(motionFile),
    motionFileName: motionFile?.file.name,
    hasProductImage: Boolean(productImage),
    hasCharacterImage: false,
    ratio: prefs.ratio,
    durationSec: totalSec,
    durationLabel: t("{0} seconds", totalSec),
    sfxId: preset.id,
    sfxLabel: t(preset.labelKey),
    sfxCustom: sfxCustomDraft.trim(),
    noSubtitle,
    fontStyleName: noSubtitle ? t("No subtitles") : selectedFontPreset().name,
    // Paket font tetap dipotret walau Tanpa subtitle: disclosure/label
    // konsep kecil tetap dibakar Editor dengan font ini.
    fontFamily: selectedFontPreset().font,
    fontSupportFamily: selectedFontPreset().supportFont,
    fontCharacter: selectedFontPreset().character,
    fontPaletteName: studioCustomAccent()
      ? `${selectedFontPalette().name} (aksen custom)`
      : selectedFontPalette().name,
    fontAccent: selectedFontPalette().accent,
    fontTextColor: selectedFontPalette().text,
    createdAtMs: Date.now(),
    lastDispatchAtMs: Date.now(),
    status: "mengirim",
    assistantMsgId: null,
    replyText: "",
    error: null,
    media: [],
    approval: null,
  };
  const knownMsgIds = new Set(
    cinematicChatMessages(state, account.uuid).map((m) => m.id)
  );
  jobs = [job, ...jobs].slice(0, MAX_JOBS);
  saveJobs();
  dispatching = true;
  formError = "";
  host.rerender();
  try {
    const attachments = productImage
      ? [await fileToAttachment(productImage.file)]
      : [];
    const next = await invoke<ManagerSnapshot>("send_direct_message", {
      providerId: "muse",
      uuid: account.uuid,
      content: buildCinematicGenerateCommand(cinematicPromptInput(), shots),
      attachments: attachments.length ? attachments : undefined,
    });
    const assistantMsg = [...cinematicChatMessages(next, account.uuid)]
      .reverse()
      .find((m) => m.role === "assistant" && !knownMsgIds.has(m.id));
    if (assistantMsg) {
      job.assistantMsgId = assistantMsg.id;
      job.status = "berjalan";
    } else {
      job.status = "gagal";
      job.error = t(
        "The command was sent but its reply could not be tracked. Check the account chat."
      );
    }
    saveJobs();
    host.applySnapshot(next);
    syncAffiliateJobs(next);
  } catch (err) {
    job.status = "gagal";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}

interface CinematicRenderResult {
  outputPath: string;
  outputName: string;
  sizeBytes: number;
  elapsedMs: number;
  log: string;
  finalDurationSec: number;
  warnings: string[];
}

async function renderCinematicFinal(
  job: AffiliateJob,
  host: StudioHost
): Promise<void> {
  const snap = job.cinematic;
  if (!snap || cinematicRenderingIds.has(job.id)) return;
  const visual = pickVideoMedia(job.media.filter((m) => m.name !== snap.finalName));
  if (!visual) {
    formError = t("The final editor unlocks after the clean visual video arrives in Results.");
    host.rerender();
    return;
  }
  if (!vpsConnected()) {
    formError = t(
      "Connect your InstaBox VPS in the VPS Workbench panel first, then this button becomes active."
    );
    host.rerender();
    return;
  }
  const noSubtitle = Boolean(job.noSubtitle);
  cinematicRenderingIds.add(job.id);
  snap.renderStatus = "berjalan";
  snap.renderError = "";
  formError = "";
  saveJobs();
  host.rerender();
  try {
    const conn = vpsConnection();
    const result = await invoke<CinematicRenderResult>("cinematic_render_final", {
      request: {
        apiKey: conn.apiKey,
        machineId: conn.machineId,
        visualUrl: visual.url || null,
        visualPath: visual.localPath || null,
        visualName: visual.name || null,
        shots: snap.shots.map((shot) => ({
          durationSec: shot.durationSec,
          text: noSubtitle ? "" : shot.text,
        })),
        headline: noSubtitle ? "" : snap.headline,
        subheadline: noSubtitle ? "" : snap.subheadline,
        cta: noSubtitle ? "" : snap.cta,
        disclosure: snap.disclosureEnabled ? snap.disclosureText : "",
        conceptLabel: snap.conceptEnabled ? snap.conceptText : "",
        ratio: job.ratio,
        fontFamily: job.fontFamily ?? selectedFontPreset().font,
        supportFontFamily: job.fontSupportFamily ?? selectedFontPreset().supportFont,
        accentColor: job.fontAccent ?? selectedFontPalette().accent,
        textColor: job.fontTextColor ?? selectedFontPalette().text,
        transition: snap.transition,
        transitionDurationSec: snap.transitionDurationSec,
        // "ruangan" tidak punya padanan sintesis Editor; "none"
        // mempertahankan suara asli visual (termasuk ambience-nya).
        sfxPreset: job.sfxId === "ruangan" ? "none" : job.sfxId,
      },
    });
    snap.renderStatus = "selesai";
    snap.finalPath = result.outputPath;
    snap.finalName = result.outputName;
    snap.finalSizeBytes = result.sizeBytes;
    snap.finalDurationSec = result.finalDurationSec;
    snap.renderLog = result.log;
    snap.renderWarnings = result.warnings ?? [];
    const finalMedia: GroupMediaAttachment = {
      kind: "video",
      url: "",
      mimeType: "video/mp4",
      name: result.outputName,
      localPath: result.outputPath,
      sizeBytes: result.sizeBytes,
    };
    job.media = [
      finalMedia,
      ...job.media.filter((m) => m.localPath !== result.outputPath),
    ];
  } catch (err) {
    snap.renderStatus = "gagal";
    snap.renderError = String(err instanceof Error ? err.message : err);
    formError = snap.renderError;
  } finally {
    cinematicRenderingIds.delete(job.id);
    saveJobs();
    host.rerender();
  }
}

// ---------------------------------------------------------------------------
// Mode Foto Produk Lifestyle: satu dispatch per set foto yang disetujui,
// ulangi per scene sebagai job tunggal, unduh semua foto yang tertangkap
// lokal. Tanpa command backend baru: dispatch memakai
// `send_direct_message`, unduh memakai `save_cached_media_to_downloads`
// yang sudah ada di ACL.
// ---------------------------------------------------------------------------

function lifestyleJobSnapshot(
  plan: LifestylePlanItem[],
  signature: string
): LifestyleJobSnapshot {
  const mood = lifestyleMoodById(lifestylePrefs.moodId);
  const model = lifestyleModelById(lifestylePrefs.modelId);
  return {
    plan,
    moodId: mood.id,
    moodLabel: t(mood.labelKey),
    modelId: model.id,
    modelLabel: t(model.labelKey),
    accentColor: lifestylePrefs.accentColor,
    productNote: lifestylePrefs.productNote.trim(),
    productPhotoName: productImage?.file.name ?? lifestylePrefs.productPhotoName,
    productPhotoSize: productImage?.file.size ?? lifestylePrefs.productPhotoSize,
    approvedSignature: signature,
    refused: false,
  };
}

async function dispatchLifestyleJob(
  job: AffiliateJob,
  state: ManagerSnapshot,
  host: StudioHost,
  content: string
): Promise<void> {
  const knownMsgIds = new Set(
    cinematicChatMessages(state, job.accountUuid).map((m) => m.id)
  );
  jobs = [job, ...jobs].slice(0, MAX_JOBS);
  saveJobs();
  dispatching = true;
  formError = "";
  host.rerender();
  try {
    const attachments = productImage
      ? [await fileToAttachment(productImage.file)]
      : [];
    const next = await invoke<ManagerSnapshot>("send_direct_message", {
      providerId: "muse",
      uuid: job.accountUuid,
      content,
      attachments: attachments.length ? attachments : undefined,
    });
    const assistantMsg = [...cinematicChatMessages(next, job.accountUuid)]
      .reverse()
      .find((m) => m.role === "assistant" && !knownMsgIds.has(m.id));
    if (assistantMsg) {
      job.assistantMsgId = assistantMsg.id;
      job.status = "berjalan";
    } else {
      job.status = "gagal";
      job.error = t(
        "The command was sent but its reply could not be tracked. Check the account chat."
      );
    }
    saveJobs();
    host.applySnapshot(next);
    syncAffiliateJobs(next);
  } catch (err) {
    job.status = "gagal";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}

function newLifestyleJob(
  account: ReturnType<typeof museAccounts>[number],
  plan: LifestylePlanItem[],
  signature: string,
  summary: string
): AffiliateJob {
  return {
    id: `affiliate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: "lifestyle",
    lifestyle: lifestyleJobSnapshot(plan, signature),
    accountUuid: account.uuid,
    accountName: accountDisplayName(account),
    summary,
    productName: lifestylePrefs.productName.trim(),
    referenceLink: "",
    productLink: "",
    extraNote: lifestylePrefs.productNote.trim(),
    hasMotionFile: false,
    hasProductImage: Boolean(productImage),
    hasCharacterImage: false,
    ratio: lifestylePrefs.ratio,
    durationSec: null,
    durationLabel: t("{0} photos", plan.length),
    sfxId: "tanpa",
    sfxLabel: t("No sound effect"),
    sfxCustom: "",
    createdAtMs: Date.now(),
    lastDispatchAtMs: Date.now(),
    status: "mengirim",
    assistantMsgId: null,
    replyText: "",
    error: null,
    media: [],
    approval: null,
  };
}

async function generateLifestyle(
  state: ManagerSnapshot,
  host: StudioHost
): Promise<void> {
  if (dispatching || cinematicBusy) return;
  if (cinematicPrefs.pending || cinematicPrefs.approval) {
    formError = t("Finish the storyboard that is still running first, then generate.");
    host.rerender();
    return;
  }
  const missing = lifestyleMissing();
  if (missing.length) {
    formError = t("Still needed to generate: {0}.", missing.join(", "));
    host.rerender();
    return;
  }
  const account = museAccounts(state).find(
    (a) => a.uuid === selectedAccountUuid(state)
  );
  if (!account) {
    formError = t("Add and log in to a Muse account first.");
    host.rerender();
    return;
  }
  if (account.authState !== "authenticated") {
    formError = t(
      "This Muse account is not logged in yet. Log in from the sidebar, then try again."
    );
    host.rerender();
    return;
  }
  const signature = lifestyleCurrentSignature();
  const alreadyRunning = jobs.some(
    (j) =>
      j.kind === "lifestyle" &&
      j.lifestyle?.approvedSignature === signature &&
      j.lifestyle.plan.length > 1 &&
      (j.status === "mengirim" ||
        j.status === "berjalan" ||
        j.status === "menunggu_persetujuan")
  );
  if (alreadyRunning) {
    formError = t(
      "This approved photo plan is already generating. Wait for it in Results instead of spending quota twice."
    );
    host.rerender();
    return;
  }
  const plan = lifestylePlan();
  const job = newLifestyleJob(
    account,
    plan,
    signature,
    [
      `${t("Lifestyle Product Photos")}: ${lifestylePrefs.productName.trim()}`,
      t("{0} photos", plan.length),
      plan.map((item) => t(lifestyleSceneById(item.sceneId).labelKey)).join(" · "),
      `${t("Product photo")}: ${productImage?.file.name ?? lifestylePrefs.productPhotoName}`,
    ].join(" · ")
  );
  await dispatchLifestyleJob(
    job,
    state,
    host,
    buildLifestyleSetCommand(lifestylePromptInput(), plan)
  );
}

/**
 * Ulangi satu scene sebagai job foto tunggal. Memakai pilihan mode
 * saat ini (produk/mood/model/rasio) dan foto produk yang sedang
 * terlampir; tanpa foto terlampir product lock tidak bisa dijaga,
 * jadi diminta lampirkan lagi secara jujur.
 */
async function redoLifestylePhoto(
  sourceJob: AffiliateJob,
  sceneId: string,
  variant: number,
  state: ManagerSnapshot,
  host: StudioHost
): Promise<void> {
  if (dispatching || cinematicBusy) return;
  if (!productImage) {
    formError = t(
      "Attach the same product photo again first, so the redo keeps the product lock."
    );
    host.rerender();
    return;
  }
  if (!lifestylePrefs.productName.trim()) {
    formError = t("Fill the product name first, then redo the photo.");
    host.rerender();
    return;
  }
  if (!lifestylePrefs.halalConfirmed || !lifestylePrefs.honestConfirmed) {
    formError = t(
      "Confirm the halal product and honest claims first, then redo the photo."
    );
    host.rerender();
    return;
  }
  const account = museAccounts(state).find((a) => a.uuid === sourceJob.accountUuid);
  if (!account || account.authState !== "authenticated") {
    formError = t(
      "This Muse account is not logged in yet. Log in from the sidebar, then try again."
    );
    host.rerender();
    return;
  }
  const scene = lifestyleSceneById(sceneId);
  const item: LifestylePlanItem = {
    index: 1,
    sceneId: scene.id,
    variant,
    summary:
      sourceJob.lifestyle?.plan.find(
        (p) => p.sceneId === scene.id && p.variant === variant
      )?.summary ??
      distributeLifestylePlan([scene.id], variant + 1)[variant]?.summary ??
      scene.direction,
  };
  const signature = `${lifestyleCurrentSignature()}-redo-${scene.id}-${variant}`;
  const alreadyRunning = jobs.some(
    (j) =>
      j.kind === "lifestyle" &&
      j.lifestyle?.approvedSignature === signature &&
      (j.status === "mengirim" ||
        j.status === "berjalan" ||
        j.status === "menunggu_persetujuan")
  );
  if (alreadyRunning) {
    formError = t(
      "This photo redo is already generating. Wait for it in Results instead of spending quota twice."
    );
    host.rerender();
    return;
  }
  const job = newLifestyleJob(
    account,
    [item],
    signature,
    [
      `${t("Lifestyle Product Photos")}: ${lifestylePrefs.productName.trim()}`,
      `${t("Redo this photo")}: ${t(scene.labelKey)}`,
      `${t("Product photo")}: ${productImage.file.name}`,
    ].join(" · ")
  );
  await dispatchLifestyleJob(
    job,
    state,
    host,
    buildLifestyleSingleCommand(lifestylePromptInput(), item)
  );
}

/**
 * Unduh semua foto yang sudah tertangkap sebagai file lokal ke folder
 * Downloads, berurutan memakai command yang sudah ada. Foto yang hanya
 * berupa URL (belum tertangkap lokal) dilaporkan jujur, tidak diam-diam
 * dilewati.
 */
async function downloadAllLifestylePhotos(
  job: AffiliateJob,
  host: StudioHost
): Promise<void> {
  const images = job.media.filter((m) => effectiveMediaKind(m) === "image");
  const local = images.filter((m) => m.localPath);
  const urlOnly = images.length - local.length;
  if (!local.length) {
    formError = t(
      "No photo is captured as a local file yet. Fetch the result from the account first, then download."
    );
    host.rerender();
    return;
  }
  let saved = 0;
  try {
    for (const media of local) {
      await invoke<string>("save_cached_media_to_downloads", {
        cacheFile: media.localPath,
        suggestedName: media.name || null,
      });
      saved++;
    }
    formError =
      urlOnly > 0
        ? t(
            "Saved {0} photos to Downloads. {1} photos are still URL-only; download those one by one from their cards.",
            saved,
            urlOnly
          )
        : "";
    if (!formError) {
      formError = t("Saved {0} photos to Downloads.", saved);
    }
  } catch (err) {
    formError = String(err);
  }
  host.rerender();
}
