// Logika murni mode Iklan Produk Sinematik (Studio Affiliate): preset
// mood, kontrak JSON storyboard, normalisasi timing shot, storyboard
// bawaan, dan pembangkit perintah untuk akun Muse terpilih. Tanpa
// DOM/Tauri agar dapat diuji dengan harness sementara di luar aplikasi.
//
// Prinsip mode ini: SATU generate visual bersih per job (produk hero
// faceless, tanpa teks overlay, tanpa logo karangan, tanpa musik);
// headline/subheadline/CTA/disclosure dipasang deterministik oleh
// Editor final di VPS, bukan dilukis model generate.

export interface CinematicShot {
  visual: string;
  camera: string;
  lighting: string;
  texture: string;
  environment: string;
  /** Teks layar shot ini; dipasang Editor VPS, bukan digambar generate. */
  text: string;
  durationSec: number;
}

export interface CinematicMood {
  id: string;
  labelKey: string;
  descriptionKey: string;
  /** Arah visual untuk perintah ke akun (Bahasa Indonesia). */
  direction: string;
}

export const CINEMATIC_MOODS: CinematicMood[] = [
  {
    id: "mewah-bunga",
    labelKey: "Luxury Flowers",
    descriptionKey: "Soft petals, warm gold light, elegant product hero",
    direction:
      "Mewah Bunga: kelopak bunga lembut beterbangan pelan, cahaya keemasan hangat, permukaan satin/marmer terang, nuansa elegan dan premium seperti iklan parfum; produk menjadi hero di tengah frame.",
  },
  {
    id: "minimal-bersih",
    labelKey: "Clean Minimal",
    descriptionKey: "Bright studio, lots of empty space, crisp shadows",
    direction:
      "Minimal Bersih: studio terang polos, banyak ruang kosong, bayangan tegas dan rapi, warna netral; produk menjadi satu-satunya fokus tanpa properti ramai.",
  },
  {
    id: "gelap-premium",
    labelKey: "Dark Premium",
    descriptionKey: "Dark backdrop, rim light, slow dramatic reveal",
    direction:
      "Gelap Premium: latar gelap elegan, rim light menonjolkan siluet produk, asap/kabut tipis dan pantulan permukaan hitam mengkilap, reveal dramatis yang pelan dan mewah.",
  },
  {
    id: "segar-alam",
    labelKey: "Fresh Nature",
    descriptionKey: "Morning light, leaves and water drops, fresh air",
    direction:
      "Segar Alam: cahaya pagi alami, daun hijau dan tetesan air segar, udara bersih dan cerah; produk terasa alami, sehat, dan menyegarkan.",
  },
  {
    id: "teknologi",
    labelKey: "Technology",
    descriptionKey: "Sleek surfaces, cool light lines, precise motion",
    direction:
      "Teknologi: permukaan sleek modern, garis cahaya sejuk (biru/cyan), gerakan presisi dan futuristis yang bersih; produk tampil canggih tanpa elemen sci-fi berlebihan.",
  },
];

export function cinematicMoodById(id: string): CinematicMood {
  return CINEMATIC_MOODS.find((m) => m.id === id) ?? CINEMATIC_MOODS[0];
}

export const DEFAULT_DISCLOSURE_TEXT =
  "Konten affiliate — saya bisa mendapat komisi dari pembelian lewat tautan.";
export const DEFAULT_CONCEPT_LABEL_TEXT =
  "Konsep tidak resmi — bukan kemitraan merek.";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function num(value: unknown, fallback = NaN): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").replace(/[^0-9.]/g, ""));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

/**
 * Ambil nilai JSON pertama yang valid dari balasan akun. Balasan boleh
 * dibungkus ```json atau didahului/diakhiri prosa; potongan kurung yang
 * rusak dilewati dan pencarian lanjut ke kandidat berikutnya. Prosa
 * tanpa JSON valid mengembalikan null agar pemanggil menjalankan retry
 * perbaikan lalu editor manual.
 */
export function extractJsonValue(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1] ?? "", text];
  for (const candidate of candidates) {
    for (let start = 0; start < candidate.length; start++) {
      const open = candidate[start];
      if (open !== "{" && open !== "[") continue;
      const close = open === "{" ? "}" : "]";
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let i = start; i < candidate.length; i++) {
        const ch = candidate[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') inString = true;
        else if (ch === open) depth++;
        else if (ch === close) {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(candidate.slice(start, i + 1)) as unknown;
            } catch {
              break;
            }
          }
        }
      }
    }
  }
  return null;
}

const MIN_SHOT_SEC = 0.5;
const MAX_SHOT_SEC = 60;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Samakan total durasi shot ke target secara proporsional. Durasi tiap
 * shot dibulatkan 0,1 detik dan selisih pembulatan ditaruh di shot
 * terakhir (atau shot terpanjang bila shot terakhir jadi terlalu
 * pendek), jadi totalnya persis target.
 */
export function normalizeShotTiming(
  shots: CinematicShot[],
  targetSec: number
): CinematicShot[] {
  if (!shots.length) return shots;
  const target = Math.min(90, Math.max(MIN_SHOT_SEC * shots.length, targetSec || 15));
  const raw = shots.map((s) =>
    Math.min(MAX_SHOT_SEC, Math.max(MIN_SHOT_SEC, Number.isFinite(s.durationSec) ? s.durationSec : 2))
  );
  const total = raw.reduce((sum, v) => sum + v, 0) || shots.length;
  const scaled = raw.map((v) => Math.max(MIN_SHOT_SEC, round1((v / total) * target)));
  const diff = round1(target - scaled.reduce((sum, v) => sum + v, 0));
  if (diff !== 0) {
    let index = scaled.length - 1;
    if (scaled[index] + diff < MIN_SHOT_SEC) {
      index = scaled.indexOf(Math.max(...scaled));
    }
    scaled[index] = Math.max(MIN_SHOT_SEC, round1(scaled[index] + diff));
  }
  return shots.map((shot, i) => ({ ...shot, durationSec: scaled[i] }));
}

export function cinematicShotTotalSec(shots: CinematicShot[]): number {
  return round1(shots.reduce((sum, s) => sum + (s.durationSec || 0), 0));
}

/**
 * Urai storyboard dari balasan akun: {"shots":[...]} atau array shot
 * langsung. Shot tanpa visual dibuang; hasil akhir timing-nya
 * dinormalisasi ke durasi target. Null bila tidak ada shot valid.
 */
export function parseCinematicStoryboard(
  text: string,
  targetSec: number
): CinematicShot[] | null {
  const root = extractJsonValue(text);
  const record = asRecord(root);
  const list = Array.isArray(root) ? root : record?.shots ?? record?.scenes;
  if (!Array.isArray(list)) return null;
  const shots: CinematicShot[] = [];
  for (const item of list) {
    const r = asRecord(item);
    if (!r) continue;
    const visual = str(r.visual);
    if (!visual) continue;
    shots.push({
      visual,
      camera: str(r.camera),
      lighting: str(r.lighting),
      texture: str(r.texture),
      environment: str(r.environment),
      text: str(r.text ?? r.screenText),
      durationSec: num(r.durationSec ?? r.duration, 2),
    });
  }
  if (shots.length < 3) return null;
  return normalizeShotTiming(shots.slice(0, 12), targetSec);
}

export interface CinematicPromptInput {
  productName: string;
  moodId: string;
  shotCount: number;
  durationSec: number;
  ratio: string;
  referenceLink: string;
  headline: string;
  subheadline: string;
  cta: string;
  hasProductPhoto: boolean;
  hasReferenceVideo: boolean;
  sfxDirection: string;
  sfxCustom: string;
}

/**
 * Storyboard bawaan (tanpa kuota): pola iklan produk hero faceless yang
 * aman untuk diedit manual. Teks shot memakai headline/subheadline/CTA
 * pilihan user apa adanya — tidak mengarang klaim, harga, atau diskon.
 */
export function defaultCinematicShots(input: CinematicPromptInput): CinematicShot[] {
  const mood = cinematicMoodById(input.moodId);
  const name = input.productName.trim() || "produk";
  const base = {
    lighting: "Pencahayaan mengikuti mood, produk terang dan jelas",
    texture: "Tekstur permukaan produk terlihat nyata dan tajam",
    environment: mood.direction,
  };
  const roles: Array<Partial<CinematicShot> & { visual: string }> = [
    {
      visual: `Pembuka hero: ${name} muncul perlahan dari latar mood, menjadi fokus utama frame, tanpa manusia.`,
      camera: "Dolly-in pelan mendekati produk",
      text: input.headline.trim(),
    },
    {
      visual: `Detail dekat ${name}: kamera menyapu permukaan dan bentuk produk persis seperti foto.`,
      camera: "Macro pan menyamping pelan",
      text: input.subheadline.trim(),
    },
    {
      visual: `${name} berputar perlahan di tempat, memperlihatkan sisi-sisinya tanpa berubah bentuk atau warna.`,
      camera: "Orbit 180 derajat pelan mengelilingi produk",
      text: "",
    },
    {
      visual: `Elemen mood bergerak mengelilingi ${name} (kelopak/cahaya/daun/garis cahaya sesuai mood), produk tetap diam dan jelas.`,
      camera: "Statis dengan gerakan elemen latar",
      text: "",
    },
    {
      visual: `Sudut rendah hero ${name} dengan latar mood yang lebih dramatis, kesan premium dan percaya diri.`,
      camera: "Low angle, tilt-up pelan",
      text: input.subheadline.trim(),
    },
    {
      visual: `Penutup hero: ${name} di tengah frame, komposisi bersih dengan ruang kosong untuk teks ajakan.`,
      camera: "Dolly-out pelan lalu diam",
      text: input.cta.trim(),
    },
  ];
  if (input.shotCount > 6) {
    roles.splice(
      3,
      0,
      {
        visual: `Pantulan cahaya menyapu ${name}, menonjolkan detail label dan kemasan persis seperti foto.`,
        camera: "Push-in sangat pelan",
        text: "",
      },
      {
        visual: `${name} tampil dalam konteks suasana mood yang lebih luas, tetap tanpa manusia dan tanpa properti yang menutupi produk.`,
        camera: "Tracking menyamping pelan",
        text: "",
      },
      {
        visual: `Detail akhir ${name} dari sudut berbeda, fokus tajam, latar mood melembut.`,
        camera: "Rack focus dari latar ke produk",
        text: "",
      }
    );
  }
  const shots = roles.slice(0, Math.max(3, input.shotCount)).map((role) => ({
    visual: role.visual,
    camera: role.camera ?? "",
    lighting: base.lighting,
    texture: base.texture,
    environment: base.environment,
    text: role.text ?? "",
    durationSec: 2,
  }));
  return normalizeShotTiming(shots, input.durationSec);
}

/** Aturan product-lock + kejujuran yang sama di semua perintah. */
function productLockLines(input: CinematicPromptInput): string[] {
  return [
    "PRODUCT LOCK (WAJIB persis sama):",
    ...(input.hasProductPhoto
      ? [
          "- Foto produk terlampir adalah satu-satunya acuan produk. Produk di video WAJIB persis sama dengan foto: bentuk, proporsi, warna, material, dan label/kemasan yang memang tercetak tidak berubah.",
        ]
      : []),
    `- Nama produk: ${input.productName.trim()}`,
    "- Dilarang: redesign produk, mengganti warna, mengganti/menambah nama merek, menambah aksesori, mengubah jumlah produk, atau menampilkan varian lain. Satu produk yang sama dari awal sampai akhir.",
    "- JANGAN mengarang logo, nama merek, atau tulisan merek baru di visual. Satu-satunya tulisan yang boleh terlihat adalah yang memang sudah tercetak pada produk/kemasannya sesuai foto; jangan menambah, memperbesar, atau menyorotnya dengan elemen teks baru.",
    "- Ini konsep iklan affiliate tidak resmi, BUKAN iklan resmi merek dan bukan kemitraan merek: jangan meniru persis iklan resmi merek mana pun dan jangan memberi kesan didukung/dibuat oleh pemilik merek.",
    "- Klaim harus jujur: jangan mengarang harga, diskon, garansi, hasil, atau keunggulan yang tidak saya sebutkan. Jangan berpura-pura sudah memakai produk.",
  ];
}

function cleanVisualLines(): string[] {
  return [
    "VISUAL BERSIH (clean visual):",
    "- TANPA teks overlay apa pun di visual: tanpa headline, subtitle, caption, harga, ajakan membeli, watermark, dan tipografi layar. Teks akan dipasang sendiri oleh editor sesudahnya, jadi sisakan ruang komposisi yang bersih untuk teks.",
    "- Product hero faceless: produk adalah bintangnya, TANPA model manusia, tanpa wajah, tanpa tangan yang memegang produk, kecuali storyboard menyebut lain secara eksplisit.",
    "- TANPA musik latar. Sound effect saja sesuai ketentuan suara.",
  ];
}

/** Perintah storyboard terstruktur (JSON) ke akun MV 2.0 terpilih. */
export function buildCinematicStoryboardCommand(input: CinematicPromptInput): string {
  const mood = cinematicMoodById(input.moodId);
  return [
    "Buatkan STORYBOARD IKLAN PRODUK SINEMATIK untuk saya. Balas HANYA JSON valid sesuai skema di bawah, tanpa penjelasan di luar JSON, dan JANGAN generate gambar/video pada tahap ini.",
    "",
    `Produk: ${input.productName.trim()}`,
    `Mood visual: ${mood.direction}`,
    `Jumlah shot: tepat ${input.shotCount} shot. Total durasi: sekitar ${input.durationSec} detik (jumlah durationSec semua shot = ${input.durationSec}). Rasio aspek: ${input.ratio}.`,
    ...(input.hasReferenceVideo
      ? ["- File video referensi terlampir hanya acuan ritme/gerakan kamera iklan sejenis; jangan menyalin produk, merek, teks, atau adegan persis dari referensi itu."]
      : []),
    ...(input.referenceLink.trim()
      ? [
          `- Link referensi gaya/ritme: ${input.referenceLink.trim()}`,
          "- Bila link tidak bisa kamu akses, jangan berhenti: lanjutkan dari mood dan foto produk saja.",
        ]
      : []),
    ...(input.headline.trim() ? [`Headline pilihan saya: "${input.headline.trim()}"`] : []),
    ...(input.subheadline.trim() ? [`Subheadline pilihan saya: "${input.subheadline.trim()}"`] : []),
    ...(input.cta.trim() ? [`Ajakan (CTA) pilihan saya: "${input.cta.trim()}"`] : []),
    "",
    ...productLockLines(input),
    "",
    ...cleanVisualLines(),
    "",
    "ATURAN SHOT:",
    "- Alur iklan: hook hero di shot pertama, detail/tekstur produk, gerakan sinematik mengelilingi produk, momen mood paling indah, lalu penutup hero dengan ruang untuk CTA.",
    "- Setiap shot: visual (apa yang terlihat), camera (gerakan kamera), lighting (pencahayaan), texture (tekstur), environment (lingkungan/ambience), text (teks layar singkat untuk shot itu, boleh kosong), durationSec (detik).",
    "- Field text adalah teks yang nanti dipasang editor, BUKAN untuk digambar di visual. Isi text hanya dari headline/subheadline/CTA pilihan saya atau frasa jujur yang sangat singkat; jangan mengarang harga/diskon/klaim.",
    "- Adegan sopan dan halal: tanpa manusia, tanpa unsur yang tidak pantas, tanpa musik.",
    "",
    "Balas HANYA JSON valid persis skema ini:",
    '{"shots":[{"visual":"","camera":"","lighting":"","texture":"","environment":"","text":"","durationSec":0}]}',
  ].join("\n");
}

function shotLines(shots: CinematicShot[]): string[] {
  let cursor = 0;
  return shots.map((shot, index) => {
    const start = cursor;
    cursor = round1(cursor + shot.durationSec);
    const parts = [
      `Shot ${index + 1} (${start.toFixed(1)}-${cursor.toFixed(1)} dtk): ${shot.visual}`,
      shot.camera ? `Kamera: ${shot.camera}.` : "",
      shot.lighting ? `Pencahayaan: ${shot.lighting}.` : "",
      shot.texture ? `Tekstur: ${shot.texture}.` : "",
      shot.environment ? `Lingkungan/ambience: ${shot.environment}.` : "",
      shot.text
        ? `Teks editor untuk shot ini (JANGAN digambar di visual): "${shot.text}".`
        : "",
    ].filter(Boolean);
    return parts.join(" ");
  });
}

/** Perintah SATU generate visual bersih dari storyboard yang disetujui. */
export function buildCinematicGenerateCommand(
  input: CinematicPromptInput,
  shots: CinematicShot[]
): string {
  const mood = cinematicMoodById(input.moodId);
  const total = cinematicShotTotalSec(shots);
  return [
    "Buatkan SATU VIDEO IKLAN PRODUK SINEMATIK (visual bersih) untuk saya memakai kemampuan generate video kamu, mengikuti storyboard yang sudah saya setujui berikut:",
    "",
    ...shotLines(shots),
    "",
    ...productLockLines(input),
    "",
    ...cleanVisualLines(),
    "",
    "FORMAT & MOOD:",
    `- Mood visual WAJIB konsisten di semua shot: ${mood.direction}`,
    `- Rasio aspek: ${input.ratio}. Durasi total menyesuaikan storyboard sekitar ${total} detik; jangan memadatkan, mempercepat, atau memotong shot. Potongan antar-shot bersih (clean cut); transisi akhir dipasang editor.`,
    "- Bila durasi melebihi kemampuanmu dalam satu klip, buat segmen-segmen berurutan mengikuti urutan shot lalu gabungkan semuanya menjadi SATU file video akhir sebelum dikirim; jangan kirim segmen terpisah sebagai hasil akhir.",
    "- Gaya visual: iklan produk sinematik realistis, produk tajam dan menjadi fokus, gerakan kamera halus.",
    "",
    "SUARA:",
    `- Sound effect: ${input.sfxDirection}`,
    ...(input.sfxCustom.trim() ? [`- Catatan sound effect tambahan: ${input.sfxCustom.trim()}`] : []),
    "- TANPA musik latar dan tanpa narasi/dialog buatan.",
    "",
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini.",
    "Gambar diam (termasuk .webp/.png/.jpg) BUKAN hasil akhir. Kalau kamu membuat gambar sebagai langkah antara, lanjutkan sendiri dalam tugas yang sama sampai gambar itu menjadi video dan file videonya terkirim.",
    "Jangan berhenti di tengah dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai. Persetujuan sistem yang memang muncul dari aplikasi tetap akan saya putuskan sendiri.",
  ].join("\n");
}

/** Perintah lanjutan bila hasil generate baru berupa gambar diam. */
export function buildCinematicContinueCommand(
  input: CinematicPromptInput,
  shots: CinematicShot[]
): string {
  return [
    "Lanjutkan tugas video iklan produk sinematik sebelumnya sampai tuntas.",
    "Hasil sebelumnya baru berupa gambar diam, itu belum hasil akhir. Animasikan hasil/gambar tersebut memakai kemampuan generate video kamu menjadi video sungguhan dengan storyboard dan ketentuan berikut:",
    "",
    buildCinematicGenerateCommand(input, shots),
  ].join("\n");
}

/**
 * Tanda tangan persetujuan storyboard: berubah bila shot, produk
 * (nama/foto), mood, jumlah shot, durasi, rasio, atau referensi berubah,
 * sehingga persetujuan lama otomatis gugur. Headline/CTA/disclosure/
 * font/transisi/SFX adalah tahap editor dan tidak menggugurkan.
 */
export function cinematicApprovalSignature(input: {
  productName: string;
  productPhotoName: string;
  productPhotoSize: number;
  moodId: string;
  shotCount: number;
  durationSec: number;
  ratio: string;
  referenceLink: string;
  shots: CinematicShot[];
}): string {
  const payload = JSON.stringify({
    productName: input.productName.trim(),
    productPhotoName: input.productPhotoName,
    productPhotoSize: input.productPhotoSize,
    moodId: input.moodId,
    shotCount: input.shotCount,
    durationSec: input.durationSec,
    ratio: input.ratio,
    referenceLink: input.referenceLink.trim(),
    shots: input.shots.map((s) => [
      s.visual.trim(),
      s.camera.trim(),
      s.lighting.trim(),
      s.texture.trim(),
      s.environment.trim(),
      s.text.trim(),
      round1(s.durationSec),
    ]),
  });
  // FNV-1a 32-bit: cukup untuk gerbang UI lokal, bukan keamanan.
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `cinematic-${(hash >>> 0).toString(16)}-${payload.length}`;
}
