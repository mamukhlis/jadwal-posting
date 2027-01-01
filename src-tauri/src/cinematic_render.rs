// Iklan Produk Sinematik — Editor final di Meja Kerja VPS.
//
// Akun Muse tetap mesin generate visual bersih; modul ini hanya
// menjalankan pipeline deterministik di VPS milik user (InstaBox): satu
// visual bersih dibagi menjadi segmen per shot sebanding durasi shot,
// dinormalisasi ke rasio terpilih dengan latar buram, digabung dengan
// transisi antar-shot, tipografi ASS deterministik (teks per shot,
// headline, subheadline, CTA, disclosure, label konsep) memakai font
// Style Font, SFX preset hasil sintesis (tanpa musik), loudnorm, MP4
// H.264/AAC faststart ke Downloads/Studio Kita. Render tidak memakan
// kuota generate.
//
// Keamanan: semua teks user dikirim sebagai file JSON yang diunggah ke
// folder kerja backend; skrip Python statis (cinematic_script.py) membaca
// JSON itu dan menjalankan perintah eksternal sebagai daftar argumen,
// tidak pernah menginterpolasi input user ke shell. Nama file kerja
// dibuat backend sendiri. API key hanya diterima per panggilan, tidak
// disimpan.

use crate::vps_workbench::{
    clean_api_key, download_file, ensure_running, exec, http_client, load_source_bytes,
    source_extension, tail, upload_file, validate_machine_id, FONT_FILE, WORK_ROOT,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const CINEMATIC_SCRIPT: &str = include_str!("cinematic_script.py");
const TRANSITIONS: &[&str] = &[
    "none",
    "fade",
    "blur",
    "zoom",
    "reveal",
    "freeze",
    "slide",
    "dip-black",
    "dip-white",
    "light-sweep",
    "scale-pop",
];
const SFX_PRESETS: &[&str] = &["none", "whoosh", "pop", "click", "shimmer"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CinematicShot {
    pub duration_sec: f64,
    #[serde(default)]
    pub text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CinematicRenderRequest {
    pub api_key: String,
    pub machine_id: String,
    #[serde(default)]
    pub visual_url: Option<String>,
    #[serde(default)]
    pub visual_path: Option<String>,
    #[serde(default)]
    pub visual_name: Option<String>,
    pub shots: Vec<CinematicShot>,
    #[serde(default)]
    pub headline: String,
    #[serde(default)]
    pub subheadline: String,
    #[serde(default)]
    pub cta: String,
    #[serde(default)]
    pub disclosure: String,
    #[serde(default)]
    pub concept_label: String,
    pub ratio: String,
    #[serde(default)]
    pub font_family: String,
    #[serde(default)]
    pub support_font_family: String,
    #[serde(default)]
    pub accent_color: String,
    #[serde(default)]
    pub text_color: String,
    #[serde(default)]
    pub transition: String,
    #[serde(default)]
    pub transition_duration_sec: f64,
    #[serde(default)]
    pub sfx_preset: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CinematicRenderResult {
    pub output_path: String,
    pub output_name: String,
    pub size_bytes: u64,
    pub elapsed_ms: u64,
    pub log: String,
    pub final_duration_sec: f64,
    pub warnings: Vec<String>,
}

fn ratio_dimensions(ratio: &str) -> Result<(u32, u32), String> {
    match ratio.trim() {
        "9:16" => Ok((1080, 1920)),
        "16:9" => Ok((1920, 1080)),
        "1:1" => Ok((1080, 1080)),
        "4:5" => Ok((1080, 1350)),
        "5:4" => Ok((1350, 1080)),
        "3:4" => Ok((1080, 1440)),
        "4:3" => Ok((1440, 1080)),
        "2:3" => Ok((1080, 1620)),
        "3:2" => Ok((1620, 1080)),
        "21:9" => Ok((1920, 824)),
        "9:21" => Ok((824, 1920)),
        _ => Err(
            "Rasio video tidak dikenal. Pilih rasio dari daftar Iklan Produk Sinematik."
                .to_string(),
        ),
    }
}

fn validate_transition(id: &str) -> Result<String, String> {
    let id = id.trim();
    if id.is_empty() {
        return Ok("fade".to_string());
    }
    if TRANSITIONS.contains(&id) {
        Ok(id.to_string())
    } else {
        Err("Transisi tidak dikenal. Pilih transisi dari panel Iklan Produk Sinematik.".to_string())
    }
}

fn validate_sfx_preset(id: &str) -> Result<String, String> {
    let id = id.trim();
    // Alias id SFX lama Studio Affiliate dipetakan ke preset sintesis
    // terdekat ("asli" = suara asli visual dipertahankan, tanpa sintesis).
    let id = match id {
        "" | "tanpa" | "asli" => "none",
        "produk" => "pop",
        "ketuk" => "click",
        other => other,
    };
    if SFX_PRESETS.contains(&id) {
        Ok(id.to_string())
    } else {
        Err("Preset SFX tidak dikenal. Pilih SFX dari panel Iklan Produk Sinematik.".to_string())
    }
}

fn validate_hex_color(value: &str, fallback: &str) -> Result<String, String> {
    let v = value.trim();
    if v.is_empty() {
        return Ok(fallback.to_string());
    }
    let valid = v.len() == 7
        && v.starts_with('#')
        && v[1..].chars().all(|c| c.is_ascii_hexdigit());
    if valid {
        Ok(v.to_uppercase())
    } else {
        Err("Warna tipografi tidak valid (harus format #RRGGBB).".to_string())
    }
}

/// Nama font aman untuk baris Style ASS (tanpa koma/baris baru/override).
fn sanitize_font(value: &str) -> String {
    let clean: String = value
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == ' ' || *c == '-')
        .take(64)
        .collect();
    let clean = clean.trim().to_string();
    if clean.is_empty() {
        "DejaVu Sans".to_string()
    } else {
        clean
    }
}

fn capped_text(value: &str, max_chars: usize, label: &str) -> Result<String, String> {
    let v = value.trim();
    if v.chars().count() > max_chars {
        return Err(format!("{label} terlalu panjang (maksimal {max_chars} karakter)."));
    }
    Ok(v.to_string())
}

fn output_file_name(headline: &str) -> String {
    let mut clean: String = headline
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    while clean.contains("--") {
        clean = clean.replace("--", "-");
    }
    let clean = clean.trim_matches('-');
    let stem: String = if clean.is_empty() {
        "produk".to_string()
    } else {
        clean.chars().take(48).collect()
    };
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("iklan-sinematik-{stem}-{secs}.mp4")
}

/// Jalankan skrip sinematik di VPS: bangunkan mesin, siapkan alat, unggah
/// file kerja, jalankan render, unduh hasil, lalu selalu bersihkan folder
/// kerja. Mengembalikan JSON hasil skrip + byte unduhan.
async fn run_script_on_vps(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    job: &serde_json::Value,
    uploads: Vec<(String, Vec<u8>)>,
    log: &mut Vec<String>,
) -> Result<(serde_json::Value, Vec<u8>), String> {
    let job_id = uuid::Uuid::new_v4().simple().to_string();
    let job_dir = format!("{WORK_ROOT}/{job_id}");
    let result = run_script_inner(client, api_key, machine_id, job, uploads, &job_dir, log).await;
    // Bersihkan folder kerja di VPS apa pun hasilnya (best-effort).
    let _ = exec(client, api_key, machine_id, &format!("rm -rf {job_dir}"), 60).await;
    result
}

async fn run_script_inner(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    job: &serde_json::Value,
    uploads: Vec<(String, Vec<u8>)>,
    job_dir: &str,
    log: &mut Vec<String>,
) -> Result<(serde_json::Value, Vec<u8>), String> {
    ensure_running(client, api_key, machine_id, log).await?;

    // Siapkan folder kerja + FFmpeg/font/Python (font preset Style Font
    // diunduh skrip sendiri dari Google Fonts bila belum ada di cache).
    let setup = exec(
        client,
        api_key,
        machine_id,
        &format!(
            "mkdir -p {job_dir} && (command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1 && test -f {FONT_FILE} || (sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg fonts-dejavu-core python3))"
        ),
        600,
    )
    .await?;
    if setup.exit_code != 0 {
        return Err(format!(
            "Gagal menyiapkan alat render di VPS. {}",
            tail(&setup.stderr, 300)
        ));
    }

    upload_file(
        client,
        api_key,
        machine_id,
        &format!("{job_dir}/cinematic_script.py"),
        CINEMATIC_SCRIPT.as_bytes().to_vec(),
    )
    .await?;
    upload_file(
        client,
        api_key,
        machine_id,
        &format!("{job_dir}/job.json"),
        serde_json::to_vec(job).unwrap_or_default(),
    )
    .await?;
    for (name, bytes) in uploads {
        log.push(format!(
            "Mengunggah {name} ke VPS ({:.1} MB)…",
            bytes.len() as f64 / 1_048_576.0
        ));
        upload_file(client, api_key, machine_id, &format!("{job_dir}/{name}"), bytes).await?;
    }

    // Perintah statis: path folder kerja dibuat backend; tidak ada input
    // user di baris perintah ini.
    log.push("Render iklan sinematik berjalan di VPS…".to_string());
    let run = exec(
        client,
        api_key,
        machine_id,
        &format!("cd {job_dir} && python3 cinematic_script.py render job.json"),
        900,
    )
    .await?;

    let mut result_json: Option<serde_json::Value> = None;
    let mut error_message: Option<String> = None;
    for line in run.stdout.lines() {
        if let Some(rest) = line.strip_prefix("CINEMATIC_RESULT ") {
            result_json = serde_json::from_str(rest).ok();
        } else if let Some(rest) = line.strip_prefix("CINEMATIC_ERROR ") {
            error_message = Some(rest.trim().to_string());
        }
    }
    if run.exit_code != 0 || result_json.is_none() {
        if let Some(message) = error_message {
            return Err(message);
        }
        let detail = if run.stderr.trim().is_empty() {
            tail(&run.stdout, 300)
        } else {
            tail(&run.stderr, 300)
        };
        return Err(format!("Proses di VPS gagal. {detail}"));
    }
    let result_json = result_json.unwrap_or(serde_json::Value::Null);

    log.push("Mengunduh hasil iklan dari VPS…".to_string());
    let downloaded =
        download_file(client, api_key, machine_id, &format!("{job_dir}/final.mp4")).await?;
    if downloaded.is_empty() {
        return Err("Hasil render iklan dari VPS kosong. Coba lagi.".to_string());
    }
    Ok((result_json, downloaded))
}

#[tauri::command]
pub async fn cinematic_render_final(
    app: AppHandle,
    request: CinematicRenderRequest,
) -> Result<CinematicRenderResult, String> {
    let started = Instant::now();
    let api_key = clean_api_key(&request.api_key)?;
    let machine_id = validate_machine_id(&request.machine_id)?;
    let (width, height) = ratio_dimensions(&request.ratio)?;
    let transition = validate_transition(&request.transition)?;
    let sfx_preset = validate_sfx_preset(&request.sfx_preset)?;
    let transition_duration = if request.transition_duration_sec.is_finite()
        && request.transition_duration_sec > 0.0
    {
        request.transition_duration_sec.clamp(0.1, 1.5)
    } else {
        0.5
    };
    let accent = validate_hex_color(&request.accent_color, "#FFD54F")?;
    let text_color = validate_hex_color(&request.text_color, "#FFFFFF")?;
    let font = sanitize_font(&request.font_family);
    let support_font = sanitize_font(&request.support_font_family);
    let headline = capped_text(&request.headline, 120, "Headline iklan")?;
    let subheadline = capped_text(&request.subheadline, 200, "Subheadline iklan")?;
    let cta = capped_text(&request.cta, 80, "CTA iklan")?;
    let disclosure = capped_text(&request.disclosure, 200, "Disclosure iklan")?;
    let concept_label = capped_text(&request.concept_label, 60, "Label konsep")?;

    if request.shots.is_empty() || request.shots.len() > 12 {
        return Err("Shot iklan harus 1–12 item. Susun storyboard iklan dulu.".to_string());
    }
    let mut total_duration = 0.0;
    let mut shots_json: Vec<serde_json::Value> = Vec::new();
    for shot in &request.shots {
        if !shot.duration_sec.is_finite() || shot.duration_sec < 0.5 || shot.duration_sec > 60.0 {
            return Err("Durasi tiap shot harus 0,5–60 detik.".to_string());
        }
        total_duration += shot.duration_sec;
        let text = capped_text(&shot.text, 220, "Teks shot")?;
        shots_json.push(serde_json::json!({
            "durationSec": shot.duration_sec,
            "text": text,
        }));
    }
    if total_duration > 120.0 {
        return Err(
            "Total durasi iklan terlalu panjang (maksimal 120 detik). Kurangi durasi shot."
                .to_string(),
        );
    }

    // Visual bersih hasil generate (file lokal didahulukan, lalu URL).
    let mut log: Vec<String> = Vec::new();
    log.push("Mengambil visual bersih…".to_string());
    let visual_bytes = load_source_bytes(
        request.visual_path.as_deref(),
        request.visual_url.as_deref(),
    )
    .await
    .map_err(|_| {
        "Visual bersih tidak ditemukan. Generate visual produk dulu, atau simpan videonya dari panel Hasil lalu render ulang.".to_string()
    })?;
    let visual_ext = source_extension(
        request
            .visual_name
            .as_deref()
            .or(request.visual_path.as_deref()),
    );
    let visual_file = format!("visual.{visual_ext}");
    let uploads = vec![(visual_file.clone(), visual_bytes)];

    // Font preset diunduh skrip VPS dari Google Fonts (sekali, lalu cache);
    // peringatan hanya muncul dari skrip bila unduhan itu gagal.
    let output_name = output_file_name(&headline);
    let job = serde_json::json!({
        "visualFile": visual_file,
        "shots": shots_json,
        "headline": headline,
        "subheadline": subheadline,
        "cta": cta,
        "disclosure": disclosure,
        "conceptLabel": concept_label,
        "width": width,
        "height": height,
        "fontFamily": font,
        "supportFontFamily": support_font,
        "accentColor": accent,
        "textColor": text_color,
        "transition": transition,
        "transitionDurationSec": transition_duration,
        "sfxPreset": sfx_preset,
    });

    let client = http_client()?;
    let (result, output_bytes) =
        run_script_on_vps(&client, &api_key, &machine_id, &job, uploads, &mut log).await?;

    let mut warnings: Vec<String> = Vec::new();
    if let Some(script_log) = result.get("log").and_then(|v| v.as_str()) {
        for line in script_log.lines() {
            if !line.trim().is_empty() {
                log.push(line.to_string());
            }
        }
    }
    if let Some(items) = result.get("warnings").and_then(|v| v.as_array()) {
        for item in items {
            if let Some(text) = item.as_str() {
                warnings.push(text.to_string());
            }
        }
    }
    let final_duration = result
        .get("finalDurationSec")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);

    let downloads = app
        .path()
        .download_dir()
        .map_err(|_| "Folder Downloads tidak ditemukan di komputer ini.".to_string())?;
    let out_dir: PathBuf = downloads.join("Studio Kita");
    tokio::fs::create_dir_all(&out_dir)
        .await
        .map_err(|e| format!("Gagal membuat folder Downloads/Studio Kita: {e}"))?;
    let out_path = out_dir.join(&output_name);
    tokio::fs::write(&out_path, &output_bytes)
        .await
        .map_err(|e| format!("Gagal menyimpan hasil render iklan: {e}"))?;
    log.push(format!("Hasil tersimpan: {}", out_path.display()));

    Ok(CinematicRenderResult {
        output_path: out_path.display().to_string(),
        output_name,
        size_bytes: output_bytes.len() as u64,
        elapsed_ms: started.elapsed().as_millis() as u64,
        log: log.join("\n"),
        final_duration_sec: final_duration,
        warnings,
    })
}
