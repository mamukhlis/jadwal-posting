// Spike Jadwal Posting: uji mekanisme upload file ke halaman platform di
// sesi terisolasi akun terpilih. Modul ini hanya membuka halaman upload dan
// mencoba memasukkan file kecil ke input file halaman itu (injeksi
// File/DataTransfer). Ia tidak pernah menekan tombol jadwal/posting;
// langkah itu selalu dilakukan Andro sendiri di halaman platform.
use super::*;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeUploadResult {
  pub ok: bool,
  pub steps: Vec<String>,
  pub final_url: Option<String>,
  pub detail: String,
}

/// Batas keras ukuran file uji (base64 sekitar 4/3 ukuran file).
/// Checklist meminta video kecil di bawah 10 MB; batas ini hanya pengaman
/// agar injeksi skrip tidak membebani RAM.
const SPIKE_MAX_FILE_BYTES: usize = 25 * 1024 * 1024;

fn spike_upload_url(provider_id: &ProviderId) -> &'static str {
  if provider_id.is_facebook() {
    // Komposer Reels Meta Business Suite. Bila Meta mengubah rute ini,
    // jurnal melaporkan URL terakhir dan Andro bisa klik "Buat reel"
    // manual lalu menekan "Coba injeksi lagi" tanpa navigasi ulang.
    "https://business.facebook.com/latest/reels_composer"
  } else {
    "https://studio.youtube.com/upload"
  }
}

const FIND_FILE_INPUTS_JS: &str = r#"
function __spikeFindFileInputs(root, out) {
  try {
    const inputs = root.querySelectorAll ? root.querySelectorAll('input[type="file"]') : [];
    for (const el of inputs) out.push(el);
    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const el of all) {
      if (el.shadowRoot) __spikeFindFileInputs(el.shadowRoot, out);
    }
  } catch (e) {}
  return out;
}
"#;

fn probe_js() -> String {
  format!(
    r#"(() => {{
      {FIND_FILE_INPUTS_JS}
      const inputs = __spikeFindFileInputs(document, []);
      return JSON.stringify({{
        href: location.href,
        title: document.title || '',
        inputs: inputs.length,
        accepts: inputs.map((el) => el.getAttribute('accept') || ''),
      }});
    }})()"#
  )
}

fn inject_js(file_name: &str, mime_type: &str, file_base64: &str) -> String {
  let name_json = serde_json::to_string(file_name).unwrap_or_else(|_| "\"video.mp4\"".to_string());
  let mime_json =
    serde_json::to_string(mime_type).unwrap_or_else(|_| "\"video/mp4\"".to_string());
  let b64_json = serde_json::to_string(file_base64).unwrap_or_else(|_| "\"\"".to_string());
  format!(
    r#"(() => {{
      try {{
        {FIND_FILE_INPUTS_JS}
        const inputs = __spikeFindFileInputs(document, []);
        if (inputs.length === 0) {{
          return JSON.stringify({{ ok: false, error: 'input file tidak ditemukan', href: location.href, title: document.title || '' }});
        }}
        const input =
          inputs.find((el) => (el.getAttribute('accept') || '').toLowerCase().includes('video')) ||
          inputs.find((el) => !(el.getAttribute('accept') || '')) ||
          inputs[0];
        const b64 = {b64_json};
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        const file = new File([bytes], {name_json}, {{ type: {mime_json} }});
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('input', {{ bubbles: true, composed: true }}));
        input.dispatchEvent(new Event('change', {{ bubbles: true, composed: true }}));
        return JSON.stringify({{
          ok: Boolean(input.files && input.files.length >= 1),
          filesLength: input.files ? input.files.length : 0,
          fileName: input.files && input.files[0] ? input.files[0].name : '',
          fileSize: input.files && input.files[0] ? input.files[0].size : 0,
          accept: input.getAttribute('accept') || '',
          href: location.href,
          title: document.title || '',
        }});
      }} catch (err) {{
        return JSON.stringify({{ ok: false, error: String(err && err.message ? err.message : err), href: location.href, title: document.title || '' }});
      }}
    }})()"#
  )
}

#[cfg(desktop)]
async fn eval_json(webview: &tauri::Webview, js: String, timeout_ms: u64) -> Option<serde_json::Value> {
  let (tx, rx) = tokio::sync::oneshot::channel::<String>();
  let tx_cell = Arc::new(std::sync::Mutex::new(Some(tx)));
  let tx_inner = Arc::clone(&tx_cell);
  if webview
    .eval_with_callback(&js, move |raw| {
      if let Some(sender) = tx_inner.lock().unwrap().take() {
        let _ = sender.send(raw);
      }
    })
    .is_err()
  {
    return None;
  }
  let raw = tokio::time::timeout(std::time::Duration::from_millis(timeout_ms), rx)
    .await
    .ok()?
    .ok()?;
  // eval_with_callback mengembalikan hasil JS sebagai string JSON; bila JS
  // mengembalikan string JSON, hasilnya ter-quote satu lapis lagi.
  let trimmed = raw.trim();
  if let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) {
    if let Some(inner) = value.as_str() {
      if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(inner) {
        return Some(parsed);
      }
    }
    return Some(value);
  }
  None
}

fn looks_like_login_page(href: &str) -> bool {
  let lower = href.to_ascii_lowercase();
  lower.contains("accounts.google.com")
    || lower.contains("/login")
    || lower.contains("checkpoint")
    || lower.contains("signin")
}

impl SessionManager {
  #[allow(clippy::too_many_arguments)]
  pub async fn spike_upload_test(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    file_name: &str,
    mime_type: &str,
    file_base64: &str,
    navigate: bool,
  ) -> Result<SpikeUploadResult, String> {
    let mut steps: Vec<String> = Vec::new();
    let provider_id =
      ProviderId::parse(raw_provider).ok_or_else(|| "Platform tidak dikenal.".to_string())?;
    if !(provider_id.is_facebook() || provider_id.is_youtube()) {
      return Err("Uji upload spike hanya untuk akun Facebook atau YouTube.".to_string());
    }
    let platform_label = if provider_id.is_facebook() {
      "Facebook"
    } else {
      "YouTube"
    };
    let clean_name = file_name
      .rsplit(['/', '\\'])
      .next()
      .unwrap_or("video.mp4")
      .trim()
      .to_string();
    if clean_name.is_empty() {
      return Err("Nama file video kosong.".to_string());
    }
    let approx_bytes = file_base64.len() / 4 * 3;
    if approx_bytes > SPIKE_MAX_FILE_BYTES {
      return Err(format!(
        "File terlalu besar untuk uji injeksi (perkiraan {} MB, batas {} MB). Pakai video kecil di bawah 10 MB.",
        approx_bytes / (1024 * 1024),
        SPIKE_MAX_FILE_BYTES / (1024 * 1024)
      ));
    }
    steps.push(format!(
      "Mulai uji upload {platform_label}: file {clean_name} (perkiraan {} KB, tipe {}).",
      approx_bytes / 1024,
      if mime_type.trim().is_empty() { "video/mp4" } else { mime_type.trim() }
    ));

    #[cfg(not(desktop))]
    {
      let _ = (app, raw_uuid, navigate);
      return Err("Uji upload spike hanya tersedia di aplikasi desktop Windows.".to_string());
    }

    #[cfg(desktop)]
    {
      // 1) Aktifkan akun terpilih di sesi terisolasinya sendiri. Switch
      // dingin mengembalikan snapshot "sedang membuka" lebih dulu, jadi
      // tunggu sampai akun benar-benar aktif sebelum navigasi upload,
      // agar navigasi awal ke halaman platform tidak menimpa halaman upload.
      let mut snapshot = self.switch_account(app, raw_provider, raw_uuid).await?;
      let mut waited_secs = 0u32;
      while !snapshot.active_account.as_ref().is_some_and(|k| {
        k.provider_id == provider_id && k.uuid == raw_uuid.trim()
      }) && waited_secs < 30
      {
        tokio::time::sleep(std::time::Duration::from_millis(1000)).await;
        waited_secs += 1;
        snapshot = self.get_snapshot().await;
      }
      if waited_secs > 0 {
        steps.push(format!(
          "Menunggu akun aktif sekitar {waited_secs} detik (halaman platform dimuat di sesi akun)."
        ));
      }
      let active_ok = snapshot.active_account.as_ref().is_some_and(|k| {
        k.provider_id == provider_id && k.uuid == raw_uuid.trim()
      });
      if !active_ok {
        steps.push(
          "Gagal di langkah membuka akun: akun terpilih belum menjadi akun aktif. Buka akun itu dari sidebar, pastikan halaman platform tampil, lalu coba lagi."
            .to_string(),
        );
        return Ok(SpikeUploadResult {
          ok: false,
          steps,
          final_url: None,
          detail: "Akun belum aktif; injeksi tidak dicoba.".to_string(),
        });
      }
      steps.push("Akun terpilih aktif di sesi terisolasinya.".to_string());

      let key = AccountKey {
        provider_id: provider_id.clone(),
        uuid: raw_uuid.trim().to_string(),
      };
      let webview_label = {
        let locked = self.inner.lock().await;
        locked
          .warm_pool
          .get(&key)
          .map(|entry| entry.webview_label.clone())
      };
      let Some(webview_label) = webview_label else {
        steps.push(
          "Gagal di langkah mencari jendela akun: sesi web akun belum terbuka. Klik akun di sidebar sampai halaman platform tampil, lalu coba lagi."
            .to_string(),
        );
        return Ok(SpikeUploadResult {
          ok: false,
          steps,
          final_url: None,
          detail: "Jendela sesi akun belum terbuka.".to_string(),
        });
      };
      let Some(webview) = app.get_webview(&webview_label) else {
        steps.push(
          "Gagal di langkah mencari jendela akun: WebView akun tidak ditemukan (mungkin sedang tidur/ditutup). Buka akun dari sidebar lalu coba lagi."
            .to_string(),
        );
        return Ok(SpikeUploadResult {
          ok: false,
          steps,
          final_url: None,
          detail: "WebView akun tidak ditemukan.".to_string(),
        });
      };

      // 2) Buka halaman upload platform (kecuali mode coba injeksi lagi).
      if navigate {
        let url = spike_upload_url(&provider_id);
        match Url::parse(url) {
          Ok(parsed) => match webview.navigate(parsed) {
            Ok(()) => steps.push(format!("Membuka halaman upload {platform_label}: {url}")),
            Err(err) => {
              steps.push(format!(
                "Gagal di langkah membuka halaman upload {url}: {err}. Buka halaman upload manual di jendela akun, lalu tekan Coba injeksi lagi."
              ));
              return Ok(SpikeUploadResult {
                ok: false,
                steps,
                final_url: None,
                detail: "Navigasi ke halaman upload gagal.".to_string(),
              });
            }
          },
          Err(err) => return Err(format!("Alamat halaman upload tidak valid: {err}")),
        }
      } else {
        steps.push(
          "Mode coba injeksi lagi: tidak navigasi ulang, memakai halaman yang sedang terbuka di akun ini."
            .to_string(),
        );
      }

      // 3) Tunggu input file muncul (halaman platform berat, beri waktu).
      let mut last_probe: Option<serde_json::Value> = None;
      let mut found_inputs = 0usize;
      for attempt in 1..=20u32 {
        tokio::time::sleep(std::time::Duration::from_millis(1000)).await;
        let Some(probe) = eval_json(&webview, probe_js(), 3000).await else {
          if attempt == 20 {
            steps.push(
              "Halaman tidak menjawab pemeriksaan input file setelah 20 detik (mungkin masih memuat atau halaman menolak skrip)."
                .to_string(),
            );
          }
          continue;
        };
        let href = probe
          .get("href")
          .and_then(|v| v.as_str())
          .unwrap_or_default()
          .to_string();
        found_inputs = probe
          .get("inputs")
          .and_then(|v| v.as_u64())
          .unwrap_or(0) as usize;
        last_probe = Some(probe);
        if looks_like_login_page(&href) {
          steps.push(format!(
            "Berhenti di halaman login/verifikasi: {href}. Selesaikan login/2FA/captcha sendiri di jendela akun ini, buka halaman upload, lalu tekan Coba injeksi lagi. Aplikasi tidak mengisi kata sandi."
          ));
          return Ok(SpikeUploadResult {
            ok: false,
            steps,
            final_url: Some(href),
            detail: "Menunggu login/verifikasi manual Andro.".to_string(),
          });
        }
        if found_inputs > 0 {
          steps.push(format!(
            "Input file ditemukan ({found_inputs} buah) setelah sekitar {attempt} detik di {href}."
          ));
          break;
        }
      }

      if found_inputs == 0 {
        let href = last_probe
          .as_ref()
          .and_then(|p| p.get("href"))
          .and_then(|v| v.as_str())
          .unwrap_or("(tidak terbaca)")
          .to_string();
        let title = last_probe
          .as_ref()
          .and_then(|p| p.get("title"))
          .and_then(|v| v.as_str())
          .unwrap_or_default()
          .to_string();
        let manual_step = if provider_id.is_facebook() {
          "klik Buat reel (Create reel) lalu Tambah video (Add video) di Meta Business Suite"
        } else {
          "klik Buat (Create) lalu Upload video di YouTube Studio"
        };
        steps.push(format!(
          "Gagal di langkah mencari input file: 0 input file ditemukan. URL terakhir: {href} | Judul halaman: {title}. Langkah manual: {manual_step} sampai pilihan file tampil, lalu kembali ke panel Spike dan tekan Coba injeksi lagi (tanpa memilih file ulang)."
        ));
        return Ok(SpikeUploadResult {
          ok: false,
          steps,
          final_url: Some(href),
          detail: "Input file belum tampil di halaman platform.".to_string(),
        });
      }

      // 4) Injeksi File/DataTransfer ke input file.
      steps.push(
        "Mencoba injeksi file ke input upload (File + DataTransfer, lalu peristiwa input/change). Tidak ada klik jadwal/posting."
          .to_string(),
      );
      let mime = if mime_type.trim().is_empty() {
        "video/mp4"
      } else {
        mime_type.trim()
      };
      let injected = eval_json(
        &webview,
        inject_js(&clean_name, mime, file_base64),
        30_000,
      )
      .await;
      let Some(result) = injected else {
        steps.push(
          "Gagal di langkah injeksi: halaman tidak mengembalikan hasil dalam 30 detik. Catat ukuran file dan screenshot halaman, lalu kirim jurnal ini."
            .to_string(),
        );
        return Ok(SpikeUploadResult {
          ok: false,
          steps,
          final_url: None,
          detail: "Injeksi tidak menjawab.".to_string(),
        });
      };
      let href = result
        .get("href")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
      if result.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        let injected_name = result
          .get("fileName")
          .and_then(|v| v.as_str())
          .unwrap_or_default();
        let injected_size = result
          .get("fileSize")
          .and_then(|v| v.as_u64())
          .unwrap_or(0);
        steps.push(format!(
          "Injeksi diterima input file: {injected_name} ({injected_size} byte). Periksa halaman platform: nama file/pratinjau harus tampil. Ini belum berarti terjadwal atau terbit; tombol jadwal/posting hanya Andro yang menekan."
        ));
        // Beri halaman waktu bereaksi, lalu catat URL/judul sesudahnya.
        tokio::time::sleep(std::time::Duration::from_millis(2000)).await;
        if let Some(after) = eval_json(&webview, probe_js(), 3000).await {
          let after_href = after.get("href").and_then(|v| v.as_str()).unwrap_or_default();
          let after_title = after.get("title").and_then(|v| v.as_str()).unwrap_or_default();
          steps.push(format!(
            "Sesudah injeksi: URL {after_href} | Judul halaman: {after_title}."
          ));
        }
        Ok(SpikeUploadResult {
          ok: true,
          steps,
          final_url: href,
          detail: "File masuk ke input upload platform; belum terjadwal/terbit.".to_string(),
        })
      } else {
        let error = result
          .get("error")
          .and_then(|v| v.as_str())
          .unwrap_or("hasil injeksi tidak ok")
          .to_string();
        steps.push(format!(
          "Gagal di langkah injeksi file: {error}. URL: {}. Screenshot halaman upload dan kirim jurnal ini; jangan tekan jadwal/posting.",
          href.clone().unwrap_or_default()
        ));
        Ok(SpikeUploadResult {
          ok: false,
          steps,
          final_url: href,
          detail: "Injeksi file ditolak/gagal di halaman platform.".to_string(),
        })
      }
    }
  }
}
