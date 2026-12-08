use futures::StreamExt;
use iroh_blobs::ticket::BlobTicket;
use iroh_blobs::BlobFormat;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::str::FromStr;

use crate::daemon::{persist_transfers_to_path, AppState};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferState {
    pub hash: String,
    #[serde(default)]
    pub ticket: Option<String>,
    pub name: String,
    pub progress: f32, // 0.0 to 100.0
    pub size: u64,
    pub speed: String,
    pub down_speed_bytes: u64,
    pub up_speed_bytes: u64,
    pub eta: String,
    pub is_downloading: bool,
    pub is_paused: bool,
    #[serde(default)]
    pub error: Option<String>,
    pub peers: u32,
    pub output_folder: String,
    #[serde(default)]
    pub exported_path: Option<String>,
}

fn format_speed(bytes_per_sec: f64) -> String {
    let kb = bytes_per_sec / 1024.0;
    if kb >= 1024.0 {
        format!("{:.1} MB/s", kb / 1024.0)
    } else if kb >= 1.0 {
        format!("{:.0} KB/s", kb)
    } else {
        "0 KB/s".to_string()
    }
}

fn sanitize_filename(name: &str) -> String {
    let sanitized: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = sanitized.trim().trim_matches('.');
    if trimmed.is_empty() {
        "iroh_download.bin".to_string()
    } else {
        trimmed.to_string()
    }
}

pub async fn start_download(
    client: &AppState,
    ticket_str: String,
    custom_output: Option<String>,
    display_name: Option<String>,
) -> Result<(), String> {
    let trimmed = ticket_str.trim();
    let ticket = BlobTicket::from_str(trimmed).map_err(|_| {
        "Invalid transfer link. Provide a valid BitTorrent magnet URI, 40-char infohash, or Iroh BlobTicket.".to_string()
    })?;

    let output_folder = custom_output
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| client.default_download_dir.to_string_lossy().to_string());

    let node_addr = ticket.addr().clone();
    let hash_and_format = ticket.hash_and_format();
    let hash = ticket.hash();
    let format = ticket.format();
    let hash_str = hash.to_string();

    let name = display_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("iroh-{}.bin", &hash_str[..10.min(hash_str.len())]));

    let initial_state = TransferState {
        hash: hash_str.clone(),
        ticket: Some(trimmed.to_string()),
        name: name.clone(),
        progress: 0.0,
        size: 0,
        speed: "Connecting...".into(),
        down_speed_bytes: 0,
        up_speed_bytes: 0,
        eta: "calculating...".into(),
        is_downloading: true,
        is_paused: false,
        error: None,
        peers: 1,
        output_folder: output_folder.clone(),
        exported_path: None,
    };

    {
        let mut guard = client.transfers.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|x| x.hash != hash_str);
        guard.push(initial_state);
    }
    client.persist_iroh_transfers();

    let endpoint = client.endpoint.clone();
    let store = client.store.clone();
    let transfers = client.transfers.clone();
    let transfers_path = client.transfers_path.clone();

    tokio::spawn(async move {
        let start_instant = std::time::Instant::now();
        match endpoint.connect(node_addr, iroh_blobs::ALPN).await {
            Ok(connection) => {
                let progress = store.remote().fetch(connection, hash_and_format);
                let mut stream = progress.stream();

                while let Some(item) = stream.next().await {
                    // Respect user pause or deletion cleanly
                    let should_stop = {
                        let guard = transfers.lock().unwrap_or_else(|e| e.into_inner());
                        match guard.iter().find(|x| x.hash == hash_str) {
                            None => true,
                            Some(t) => t.is_paused,
                        }
                    };
                    if should_stop {
                        break;
                    }

                    match item {
                        iroh_blobs::api::remote::GetProgressItem::Progress(bytes_downloaded) => {
                            let elapsed = start_instant.elapsed().as_secs_f64().max(0.1);
                            let bps = bytes_downloaded as f64 / elapsed;
                            let mut guard = transfers.lock().unwrap_or_else(|e| e.into_inner());
                            if let Some(t) = guard.iter_mut().find(|x| x.hash == hash_str) {
                                t.size = t.size.max(bytes_downloaded);
                                t.progress = if t.size > 0 && bytes_downloaded < t.size {
                                    ((bytes_downloaded as f32 / t.size as f32) * 100.0).min(99.0)
                                } else {
                                    50.0
                                };
                                t.down_speed_bytes = bps as u64;
                                t.speed = format_speed(bps);
                                t.eta = "streaming...".into();
                            }
                        }
                        iroh_blobs::api::remote::GetProgressItem::Done(stats) => {
                            // Export single raw blobs straight into the user's download folder
                            let mut exported_path: Option<String> = None;
                            if format == BlobFormat::Raw {
                                let out_dir = PathBuf::from(&output_folder);
                                if std::fs::create_dir_all(&out_dir).is_ok() {
                                    let dest = out_dir.join(sanitize_filename(&name));
                                    if store.blobs().export(hash, &dest).finish().await.is_ok() {
                                        exported_path = Some(dest.to_string_lossy().to_string());
                                    }
                                }
                            }

                            let snapshot = {
                                let mut guard =
                                    transfers.lock().unwrap_or_else(|e| e.into_inner());
                                if let Some(t) = guard.iter_mut().find(|x| x.hash == hash_str) {
                                    t.progress = 100.0;
                                    t.is_downloading = false;
                                    t.is_paused = false;
                                    t.down_speed_bytes = 0;
                                    t.speed = "0 KB/s".into();
                                    t.eta = "-".into();
                                    t.size = stats.payload_bytes_read.max(t.size);
                                    t.error = None;
                                    t.exported_path = exported_path;
                                }
                                guard.clone()
                            };
                            persist_transfers_to_path(&transfers_path, &snapshot);
                        }
                        iroh_blobs::api::remote::GetProgressItem::Error(e) => {
                            let snapshot = {
                                let mut guard =
                                    transfers.lock().unwrap_or_else(|e| e.into_inner());
                                if let Some(t) = guard.iter_mut().find(|x| x.hash == hash_str) {
                                    t.is_downloading = false;
                                    t.down_speed_bytes = 0;
                                    t.speed = "0 KB/s".into();
                                    t.eta = "-".into();
                                    t.error = Some(format!("Iroh transfer error: {}", e));
                                }
                                guard.clone()
                            };
                            persist_transfers_to_path(&transfers_path, &snapshot);
                            break;
                        }
                    }
                }
            }
            Err(e) => {
                let snapshot = {
                    let mut guard = transfers.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(t) = guard.iter_mut().find(|x| x.hash == hash_str) {
                        t.is_downloading = false;
                        t.down_speed_bytes = 0;
                        t.speed = "0 KB/s".into();
                        t.eta = "-".into();
                        t.error = Some(format!("Failed to connect to Iroh peer: {}", e));
                    }
                    guard.clone()
                };
                persist_transfers_to_path(&transfers_path, &snapshot);
            }
        }
    });

    Ok(())
}
