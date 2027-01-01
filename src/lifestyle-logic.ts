// Logika murni mode Foto Produk Lifestyle (Studio Affiliate): preset
// scene/mood/model, distribusi jumlah foto ke scene terpilih, rencana
// set foto, pembangkit perintah generate GAMBAR (bukan video) untuk
// akun Muse terpilih, tanda tangan persetujuan, dan deteksi penolakan
// generate gambar yang eksplisit. Tanpa DOM/Tauri agar dapat diuji
// dengan harness di luar aplikasi.
//
// Prinsip mode ini: satu dispatch per set foto (atribusi media susulan
// ke job tetap andal), product lock ketat dari foto referensi, tanpa
// teks promosi yang dilukis model (teks ditempel belakangan di Editor),
// model manusia hanya bila dipilih dan selalu berpakaian sopan.

export interface LifestyleScene {
  id: string;
  labelKey: string;
  descriptionKey: string;
  /** Arahan adegan untuk perintah ke akun (Bahasa Indonesia). */
  direction: string;
}

export const LIFESTYLE_SCENES: LifestyleScene[] = [
  {
    id: "keranjang-supermarket",
    labelKey: "Supermarket Cart",
    descriptionKey: "In a shopping cart, bright store aisle",
    direction:
      "di dalam keranjang belanja supermarket, lorong toko terang di latar yang melembut, produk tegak dan paling jelas di antara belanjaan lain yang tidak bermerek",
  },
  {
    id: "tas-bekal",
    labelKey: "Lunch Bag",
    descriptionKey: "Inside an open lunch bag on a desk",
    direction:
      "di dalam tas bekal yang terbuka di atas meja, ditemani botol minum polos dan alat tulis sederhana, cahaya siang dari jendela",
  },
  {
    id: "meja-makan-dapur",
    labelKey: "Dining Table / Kitchen",
    descriptionKey: "On a home dining table or kitchen counter",
    direction:
      "di atas meja makan/dapur rumah yang rapi, peralatan dapur polos di latar, cahaya hangat rumahan, produk menjadi fokus utama",
  },
  {
    id: "dituang-disajikan",
    labelKey: "Poured & Served",
    descriptionKey: "Contents poured or served next to the pack",
    direction:
      "produk di samping sajian isinya yang dituang/disajikan di mangkuk atau piring polos (hanya bila isi produk memang masuk akal disajikan; bila tidak, tampilkan produk siap dipakai sesuai fungsinya tanpa mengarang isi)",
  },
  {
    id: "outdoor-segar",
    labelKey: "Fresh Outdoor",
    descriptionKey: "Outdoors with greenery and daylight",
    direction:
      "di luar ruang dengan tanaman hijau dan cahaya matahari segar, latar alam melembut, produk tajam dan cerah",
  },
  {
    id: "meja-kerja",
    labelKey: "Work Desk",
    descriptionKey: "On a tidy work desk with a laptop",
    direction:
      "di atas meja kerja rapi di samping laptop tertutup/terbuka tanpa logo dan buku catatan polos, cahaya jendela lembut",
  },
  {
    id: "piknik",
    labelKey: "Picnic",
    descriptionKey: "On a picnic blanket in a park",
    direction:
      "di atas tikar piknik di taman, keranjang piknik dan buah segar sebagai pendamping, cahaya sore yang hangat",
  },
  {
    id: "flat-lay-studio",
    labelKey: "Studio Flat Lay",
    descriptionKey: "Top-down flat lay on a clean backdrop",
    direction:
      "flat lay dari atas di latar studio bersih satu warna, properti pendukung minimal yang relevan tersusun rapi mengelilingi produk tanpa menutupinya",
  },
];

export function lifestyleSceneById(id: string): LifestyleScene {
  return LIFESTYLE_SCENES.find((s) => s.id === id) ?? LIFESTYLE_SCENES[0];
}

export interface LifestyleMood {
  id: string;
  labelKey: string;
  descriptionKey: string;
  direction: string;
  /** Warna aksen latar yang disarankan mood ini (hex). */
  accent: string;
}

export const LIFESTYLE_MOODS: LifestyleMood[] = [
  {
    id: "cerah-komersial",
    labelKey: "Bright Commercial",
    descriptionKey: "Bright, clean, punchy product colors",
    direction:
      "Cerah Komersial: cahaya terang merata, warna produk menonjol dan bersih, bayangan lembut, rasa foto iklan katalog yang segar.",
    accent: "#f59e0b",
  },
  {
    id: "hangat-rumahan",
    labelKey: "Warm Homey",
    descriptionKey: "Warm window light, cozy home feel",
    direction:
      "Hangat Rumahan: cahaya jendela keemasan, nuansa kayu dan kain, suasana rumah yang akrab dan nyaman.",
    accent: "#b45309",
  },
  {
    id: "segar-alam",
    labelKey: "Fresh Nature",
    descriptionKey: "Morning light, leaves, fresh air",
    direction:
      "Segar Alam: cahaya pagi alami, hijau daun dan tetesan air, udara bersih dan menyegarkan.",
    accent: "#16a34a",
  },
  {
    id: "minimal-bersih",
    labelKey: "Clean Minimal",
    descriptionKey: "Plain backdrop, lots of empty space",
    direction:
      "Minimal Bersih: latar polos terang, banyak ruang kosong, bayangan tegas dan rapi, produk satu-satunya fokus.",
    accent: "#64748b",
  },
  {
    id: "premium-gelap",
    labelKey: "Dark Premium",
    descriptionKey: "Dark backdrop, rim light, elegant",
    direction:
      "Premium Gelap: latar gelap elegan, rim light menonjolkan produk, pantulan permukaan mengkilap, rasa mewah dan tenang.",
    accent: "#7c3aed",
  },
];

export function lifestyleMoodById(id: string): LifestyleMood {
  return LIFESTYLE_MOODS.find((m) => m.id === id) ?? LIFESTYLE_MOODS[0];
}

export type LifestyleModelId = "tanpa-model" | "tangan-saja" | "model-sopan";

export interface LifestyleModelOption {
  id: LifestyleModelId;
  labelKey: string;
  descriptionKey: string;
  direction: string;
}

export const LIFESTYLE_MODELS: LifestyleModelOption[] = [
  {
    id: "tanpa-model",
    labelKey: "No Model",
    descriptionKey: "Product only, no people",
    direction:
      "TANPA manusia sama sekali: tidak ada orang, wajah, tangan, atau bagian tubuh di foto. Produk dan properti pendukung saja.",
  },
  {
    id: "tangan-saja",
    labelKey: "Hands Only",
    descriptionKey: "Hands holding or using the product",
    direction:
      "Hanya tangan (dan lengan bawah berpakaian sopan) yang memegang/menyajikan produk secara natural; tanpa wajah dan tanpa tubuh. Jari tangan WAJIB wajar: lima jari, tidak menyatu, tidak ekstra, tidak meleleh.",
  },
  {
    id: "model-sopan",
    labelKey: "Modest Model",
    descriptionKey: "A person in modest clothing with the product",
    direction:
      "Satu model manusia berpakaian SOPAN dan tertutup (lengan panjang, tidak ketat, tidak terbuka, tidak seksi, tanpa belahan) yang memegang/menunjukkan produk dengan ekspresi natural. Dilarang pakaian renang, pakaian terbuka, atau pose menggoda. Tangan dan jari wajar: lima jari, tidak menyatu, tidak ekstra.",
  },
];

export function lifestyleModelById(id: string): LifestyleModelOption {
  return LIFESTYLE_MODELS.find((m) => m.id === id) ?? LIFESTYLE_MODELS[0];
}

export const LIFESTYLE_COUNTS = [4, 6, 9] as const;
export const LIFESTYLE_RATIOS = ["4:5", "1:1", "9:16", "16:9"] as const;

/** Variasi komposisi bila satu scene kebagian lebih dari satu foto. */
const VARIANT_DIRECTIONS = [
  "komposisi utama: produk besar di tengah, sudut mata normal",
  "sudut lebih dekat (close-up) pada produk, latar lebih melembut",
  "sudut lebih lebar: suasana scene lebih terlihat, produk tetap fokus",
  "sudut dari atas/samping yang berbeda dari foto sebelumnya di scene ini",
];

export interface LifestylePlanItem {
  /** Nomor foto dalam set, mulai 1. */
  index: number;
  sceneId: string;
  /** Urutan kemunculan scene ini dalam set, mulai 0. */
  variant: number;
  /** Ringkasan prompt satu baris untuk gerbang persetujuan. */
  summary: string;
}

/**
 * Distribusikan jumlah foto ke scene terpilih secara round-robin
 * mengikuti urutan scene di katalog (bukan urutan klik), agar rencana
 * stabil dan mudah diperiksa. Scene kosong -> rencana kosong.
 */
export function distributeLifestylePlan(
  sceneIds: string[],
  count: number
): LifestylePlanItem[] {
  const ordered = LIFESTYLE_SCENES.filter((s) => sceneIds.includes(s.id));
  if (!ordered.length || count < 1) return [];
  const seen = new Map<string, number>();
  const plan: LifestylePlanItem[] = [];
  for (let i = 0; i < count; i++) {
    const scene = ordered[i % ordered.length];
    const variant = seen.get(scene.id) ?? 0;
    seen.set(scene.id, variant + 1);
    plan.push({
      index: i + 1,
      sceneId: scene.id,
      variant,
      summary: `${scene.direction}; ${VARIANT_DIRECTIONS[Math.min(variant, VARIANT_DIRECTIONS.length - 1)]}`,
    });
  }
  return plan;
}

export interface LifestylePromptInput {
  productName: string;
  productNote: string;
  moodId: string;
  modelId: string;
  ratio: string;
  accentColor: string;
  hasProductPhoto: boolean;
}

function productLockLines(input: LifestylePromptInput): string[] {
  return [
    "PRODUCT LOCK (WAJIB persis sama di SEMUA foto):",
    ...(input.hasProductPhoto
      ? [
          "- Foto produk terlampir adalah satu-satunya acuan produk. Produk di setiap foto WAJIB persis sama dengan foto: bentuk, proporsi, warna, material, jumlah, dan label/kemasan yang memang tercetak tidak berubah.",
        ]
      : []),
    `- Nama produk: ${input.productName.trim()}`,
    ...(input.productNote.trim()
      ? [`- Catatan produk dari saya: ${input.productNote.trim()}`]
      : []),
    "- Dilarang: redesign produk, mengganti warna, mengganti/menambah nama merek, mengubah ejaan logo/teks kemasan, menambah aksesori, atau menampilkan varian lain. Logo dan teks kemasan harus terbaca sama seperti foto referensi, tidak terbalik/cermin, tidak miring rusak.",
    "- JANGAN menambah teks promosi apa pun di gambar: tanpa headline, harga, diskon, ajakan membeli, watermark, dan tipografi overlay. Satu-satunya tulisan yang boleh terlihat adalah yang memang tercetak pada produk/kemasannya. Teks promosi akan ditempel sendiri oleh editor sesudahnya.",
    "- Kejujuran: jangan mengarang harga, diskon, garansi, hasil, keunggulan, atau testimoni. Jangan berpura-pura produk sudah dipakai/dibuktikan. Ini konsep foto affiliate tidak resmi, bukan kemitraan merek dan bukan foto resmi merek.",
    "- Properti pendukung harus polos/tanpa merek lain yang terbaca.",
  ];
}

function photoLines(
  input: LifestylePromptInput,
  plan: LifestylePlanItem[]
): string[] {
  const mood = lifestyleMoodById(input.moodId);
  const model = lifestyleModelById(input.modelId);
  return [
    `Mood/gaya foto WAJIB konsisten di semua foto: ${mood.direction}`,
    ...(input.accentColor.trim()
      ? [
          `Warna aksen latar/properti pendukung mengikuti ${input.accentColor.trim()} secara halus, tanpa mengubah warna produk.`,
        ]
      : []),
    `Model: ${model.direction}`,
    `Rasio aspek setiap foto: ${input.ratio}.`,
    "Gaya: foto produk lifestyle realistis seperti fotografi komersial sungguhan, produk tajam dan menjadi fokus, pencahayaan natural sesuai mood.",
    "",
    "DAFTAR FOTO YANG DIBUAT:",
    ...plan.map((item) => `Foto ${item.index}: produk ${item.summary}.`),
  ];
}

/**
 * Perintah SATU set foto lifestyle (satu dispatch). Akun diminta
 * melampirkan tepat N file gambar terpisah dalam tugas yang sama.
 */
export function buildLifestyleSetCommand(
  input: LifestylePromptInput,
  plan: LifestylePlanItem[]
): string {
  return [
    `Buatkan SET FOTO PRODUK LIFESTYLE untuk saya memakai kemampuan generate GAMBAR kamu: tepat ${plan.length} foto terpisah dari produk yang sama, mengikuti rencana yang sudah saya setujui berikut. Ini foto diam, BUKAN video.`,
    "",
    ...productLockLines(input),
    "",
    ...photoLines(input, plan),
    "",
    `Hasil akhir WAJIB berupa ${plan.length} file gambar terpisah (jpg/png/webp) yang dilampirkan di percakapan ini, berurutan sesuai daftar Foto 1 sampai Foto ${plan.length}.`,
    `Bila kemampuanmu sekali jalan terbatas, lanjutkan sendiri dalam tugas yang sama sampai genap ${plan.length} foto terkirim; jangan berhenti di sebagian dan jangan minta konfirmasi/pilihan dariku. Persetujuan sistem yang memang muncul dari aplikasi tetap akan saya putuskan sendiri.`,
    "Sebelum mengirim tiap foto, periksa sendiri: produk persis seperti foto referensi (logo/teks kemasan tidak berubah ejaan dan tidak terbalik), jari tangan wajar bila ada tangan/model, pakaian model sopan bila ada model, dan tidak ada teks promosi tambahan. Foto yang gagal pemeriksaan itu buat ulang sebelum dikirim.",
  ].join("\n");
}

/** Perintah ulangi SATU foto scene tertentu (job tunggal). */
export function buildLifestyleSingleCommand(
  input: LifestylePromptInput,
  item: LifestylePlanItem
): string {
  return [
    "Buatkan SATU FOTO PRODUK LIFESTYLE pengganti untuk saya memakai kemampuan generate GAMBAR kamu, mengikuti rencana yang sudah saya setujui berikut. Ini foto diam, BUKAN video.",
    "",
    ...productLockLines(input),
    "",
    ...photoLines(input, [item]),
    "",
    "Hasil akhir WAJIB berupa SATU file gambar (jpg/png/webp) yang dilampirkan di percakapan ini.",
    "Jangan berhenti di tengah dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file gambar selesai. Persetujuan sistem yang memang muncul dari aplikasi tetap akan saya putuskan sendiri.",
    "Sebelum mengirim, periksa sendiri: produk persis seperti foto referensi (logo/teks kemasan tidak berubah ejaan dan tidak terbalik), jari tangan wajar bila ada tangan/model, pakaian model sopan bila ada model, dan tidak ada teks promosi tambahan.",
  ].join("\n");
}

/**
 * Tanda tangan persetujuan rencana: berubah bila produk (nama/foto/
 * catatan), scene, jumlah, rasio, mood, model, atau warna aksen
 * berubah, sehingga persetujuan lama otomatis gugur.
 */
export function lifestyleApprovalSignature(input: {
  productName: string;
  productNote: string;
  productPhotoName: string;
  productPhotoSize: number;
  sceneIds: string[];
  count: number;
  ratio: string;
  moodId: string;
  modelId: string;
  accentColor: string;
}): string {
  const payload = JSON.stringify({
    productName: input.productName.trim(),
    productNote: input.productNote.trim(),
    productPhotoName: input.productPhotoName,
    productPhotoSize: input.productPhotoSize,
    sceneIds: LIFESTYLE_SCENES.filter((s) => input.sceneIds.includes(s.id)).map(
      (s) => s.id
    ),
    count: input.count,
    ratio: input.ratio,
    moodId: input.moodId,
    modelId: input.modelId,
    accentColor: input.accentColor.trim().toLowerCase(),
  });
  // FNV-1a 32-bit: cukup untuk gerbang UI lokal, bukan keamanan.
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `lifestyle-${(hash >>> 0).toString(16)}-${payload.length}`;
}

/**
 * Pola penolakan generate gambar yang eksplisit (Inggris + Indonesia).
 * Sengaja sempit seperti pola video: "belum ada foto" saja bukan
 * penolakan, dan kata tunggal yang bisa muncul di isi konten tidak
 * dipakai.
 */
const IMAGE_REFUSAL_PATTERNS: RegExp[] = [
  /(can't|cannot|can not|unable to) generate (an? |the )?(image|photo|picture)/,
  /image generation (is )?(not available|unavailable)/,
  /(weekly|generation|image) limit (reached|exceeded)/,
  /\blimit reached\b/,
  /quota[^.\n]{0,40}(reached|exceeded|used up|depleted)/,
  /allowance[^.\n]{0,40}(used up|exceeded|reached)/,
  /\brate limit(ed)?\b/,
  /too many requests/,
  /tidak (bisa|dapat|mampu) (membuat|menghasilkan|generate) (gambar|foto)/,
  /generate (gambar|foto) tidak tersedia/,
  /(kuota|jatah)[^.\n]{0,40}(habis|tercapai|terlampaui)/,
  /(batas mingguan|batas generate)[^.\n]{0,40}(tercapai|terlampaui|habis)/,
];

export function looksLikeImageRefusal(text: string): boolean {
  const lower = (text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (!lower.trim()) return false;
  return IMAGE_REFUSAL_PATTERNS.some((pattern) => pattern.test(lower));
}

export type LifestyleDerivedStatus =
  | "berjalan"
  | "menunggu_persetujuan"
  | "selesai"
  | "belum_tertangkap"
  | "ditolak"
  | "perlu_login"
  | "gagal";

/**
 * Turunkan status jujur job foto dari keadaan balasan akun. Foto yang
 * tiba sebagian dan balasan sudah selesai + masa tunggu lewat =
 * "belum_tertangkap" (sebagian), bukan selesai dan bukan ditolak.
 * "ditolak" hanya dari penolakan eksplisit tanpa foto yang tiba.
 */
export function deriveLifestyleStatus(input: {
  plannedCount: number;
  imageCount: number;
  approvalPending: boolean;
  latestStatus: string;
  replyText: string;
  error: string | null;
  settling: boolean;
}): LifestyleDerivedStatus {
  if (input.approvalPending) return "menunggu_persetujuan";
  if (input.imageCount >= Math.max(1, input.plannedCount)) return "selesai";
  if (input.latestStatus === "needs_auth") return "perlu_login";
  const refused = looksLikeImageRefusal(
    `${input.replyText}\n${input.error ?? ""}`
  );
  if (refused && input.imageCount === 0 && input.latestStatus !== "running") {
    return "ditolak";
  }
  if (input.latestStatus === "error") {
    return input.imageCount > 0 ? "belum_tertangkap" : "gagal";
  }
  if (input.latestStatus === "done") {
    return input.settling ? "berjalan" : "belum_tertangkap";
  }
  return "berjalan";
}
