// Sinkronisasi job Studio dengan pesan akun Muse target + perkiraan progres.
//
// Backend tidak memberi persen generate resmi. Persen di sini perkiraan
// dari status/tahap/waktu agar panel Hasil ringkas; label UI menyebutnya
// perkiraan, bukan angka resmi Muse.
import type { GroupChatMessage } from "./types";

export type JobProgressStatus =
  | "mengirim"
  | "berjalan"
  | "menunggu_persetujuan"
  | "belum_video"
  | "selesai"
  | "gagal"
  | "perlu_login";

const LATE_MEDIA_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Pesan asisten milik satu job.
 *
 * Utamakan kaitan tugas backend (`task.userMsgId`) bila ada. Untuk job
 * lama tanpa kaitan itu, ambil giliran awal seperti sebelumnya, lalu tetap
 * terima pesan susulan berisi media sampai 24 jam setelah dispatch dan
 * sebelum dispatch job Studio berikutnya di akun yang sama. Ini menangkap
 * video latar belakang yang tiba setelah user sempat mengirim pesan lain,
 * tanpa mengklaim hasil generate berikutnya.
 */
export function collectJobMessages(
  all: GroupChatMessage[],
  assistantMsgId: string,
  dispatchAtMs: number,
  nextDispatchAtMs?: number
): GroupChatMessage[] {
  const sorted = [...all].sort((a, b) => a.createdAtMs - b.createdAtMs);
  const picked = new Map<string, GroupChatMessage>();
  const start = sorted.find((m) => m.id === assistantMsgId);
  const taskUserMsgId = start?.task?.userMsgId;
  // 1) Pesan yang terikat tugas backend yang sama.
  if (taskUserMsgId) {
    for (const m of sorted) {
      if (m.role === "assistant" && m.task?.userMsgId === taskUserMsgId) {
        picked.set(m.id, m);
      }
    }
  }
  // 2) Giliran awal sejak pesan tercatat sampai pesan user berikutnya.
  if (start) {
    const startIdx = sorted.findIndex((m) => m.id === assistantMsgId);
    for (const message of sorted.slice(startIdx)) {
      if (message.role === "user") break;
      if (message.createdAtMs > dispatchAtMs + LATE_MEDIA_WINDOW_MS) break;
      if (nextDispatchAtMs && message.createdAtMs >= nextDispatchAtMs && message.id !== assistantMsgId) break;
      if (message.role === "assistant") picked.set(message.id, message);
    }
  }
  // 3) Media susulan latar belakang: video sering tiba sebagai pesan
  // asisten baru TANPA kaitan task yang sama (atau sesudah user mengirim
  // pesan lain). Dulu jalur taskUserMsgId mengembalikan hanya pesan
  // se-task sehingga video susulan itu tidak pernah masuk Hasil.
  // Terima pesan asisten berisi media dalam jendela 24 jam sesudah
  // dispatch dan sebelum dispatch Studio berikutnya di akun yang sama,
  // agar hasil generate berikutnya tidak ikut terklaim.
  for (const message of sorted) {
    if (message.role !== "assistant") continue;
    if ((message.media?.length ?? 0) === 0) continue;
    const afterDispatch = message.createdAtMs >= dispatchAtMs - 60 * 1000;
    const withinWindow =
      message.createdAtMs <= dispatchAtMs + LATE_MEDIA_WINDOW_MS &&
      (!nextDispatchAtMs || message.createdAtMs < nextDispatchAtMs);
    if (afterDispatch && withinWindow) picked.set(message.id, message);
  }
  return [...picked.values()].sort((a, b) => a.createdAtMs - b.createdAtMs);
}

/**
 * Dispatch Studio berikutnya di akun yang sama, lintas ketiga studio.
 * Batas ini mencegah job lama mengklaim media hasil job studio lain
 * yang memakai akun target yang sama.
 */
export function nextDispatchAcrossStudios(
  accountUuid: string,
  dispatchAtMs: number,
  ownJobId: string
): number | undefined {
  const keys = [
    "studio_kita_jobs_v1",
    "studio_affiliate_jobs_v1",
    "studio_faedah_jobs_v1",
  ];
  let best: number | undefined;
  for (const key of keys) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) ?? "[]") as Array<{
        id?: string;
        accountUuid?: string;
        createdAtMs?: number;
        lastDispatchAtMs?: number;
      }>;
      if (!Array.isArray(parsed)) continue;
      for (const job of parsed) {
        if (!job || job.id === ownJobId || job.accountUuid !== accountUuid) continue;
        const at = job.lastDispatchAtMs ?? job.createdAtMs;
        if (typeof at === "number" && at > dispatchAtMs && (best === undefined || at < best)) {
          best = at;
        }
      }
    } catch {
      // Riwayat studio lain tidak terbaca: abaikan, batas studio sendiri tetap dipakai pemanggil.
    }
  }
  return best;
}

export interface JobProgress {
  percent: number;
  /** Kunci t() keterangan kecil. */
  noteKey: string;
}

export function estimateJobProgress(input: {
  status: JobProgressStatus;
  dispatchAtMs: number;
  nowMs?: number;
  hasImage?: boolean;
  hasVideo?: boolean;
  stageLabel?: string | null;
}): JobProgress {
  if (input.hasVideo || input.status === "selesai") {
    return { percent: 100, noteKey: "Video ready in this panel." };
  }
  switch (input.status) {
    case "mengirim":
      return { percent: 5, noteKey: "Sending the command to the target Muse account…" };
    case "menunggu_persetujuan":
      return { percent: 50, noteKey: "Waiting for your approval in this panel." };
    case "belum_video":
      return {
        percent: 100,
        noteKey: input.hasImage
          ? "Only an image arrived; no video yet."
          : "The target account finished replying, but no video arrived here.",
      };
    case "perlu_login":
      return { percent: 100, noteKey: "The target account needs to log in again." };
    case "gagal":
      return { percent: 100, noteKey: "Generation stopped with an error." };
    case "berjalan": {
      if (input.hasImage) {
        return { percent: 75, noteKey: "Image arrived; waiting for the video file…" };
      }
      const elapsed = Math.max(
        0,
        (input.nowMs ?? Date.now()) - input.dispatchAtMs
      );
      const percent = Math.min(
        90,
        10 + Math.floor((elapsed / (10 * 60 * 1000)) * 80)
      );
      return {
        percent,
        noteKey: input.stageLabel?.trim()
          ? "Synced with the target Muse account."
          : "Generating on the target Muse account…",
      };
    }
  }
}
