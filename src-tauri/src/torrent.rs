use bytes::Bytes;
use librqbit::{
    api::{ApiTorrentListOpts, TorrentDetailsResponse, TorrentIdOrHash},
    AddTorrent, AddTorrentOptions, Api, ListenerMode, ListenerOptions, Session, SessionOptions,
    SessionPersistenceConfig, TorrentStatsState,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NormalizedTorrent {
    pub id: usize,
    pub info_hash: String,
    pub name: String,
    pub progress: f64,
    pub total_bytes: u64,
    pub downloaded_bytes: u64,
    pub uploaded_bytes: u64,
    pub down_speed: String,
    pub up_speed: String,
    pub down_speed_bytes: u64,
    pub up_speed_bytes: u64,
    pub eta: String,
    pub seeds: usize,
    pub peers: usize,
    pub status: String,
    pub error: Option<String>,
    pub ratio: f64,
    pub protocol: String,
    pub output_folder: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaFile {
    pub file_index: usize,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub downloaded_bytes: u64,
    pub included: bool,
    pub is_video: bool,
    pub is_audio: bool,
    pub is_subtitle: bool,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentPeerInfo {
    pub address: String,
    pub state: String,
    pub client_name: String,
    pub conn_kind: String,
    pub fetched_bytes: u64,
    pub uploaded_bytes: u64,
    pub pieces: u32,
    pub errors: u32,
}

/// Normalize a magnet URI or bare 40-char hex / 32-char base32 infohash into a valid magnet URI.
pub fn normalize_magnet_input(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Magnet link or infohash cannot be empty".into());
    }
    if trimmed.starts_with("magnet:?") {
        return Ok(trimmed.to_string());
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Ok(trimmed.to_string());
    }
    if trimmed.len() == 40 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Ok(format!("magnet:?xt=urn:btih:{}", trimmed.to_lowercase()));
    }
    if trimmed.len() == 32 && trimmed.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Ok(format!("magnet:?xt=urn:btih:{}", trimmed.to_uppercase()));
    }
    Err("Invalid magnet URI or BitTorrent infohash".into())
}

pub fn format_speed_kb(kb_per_sec: f64) -> String {
    if kb_per_sec >= 1024.0 {
        format!("{:.1} MB/s", kb_per_sec / 1024.0)
    } else if kb_per_sec >= 1.0 {
        format!("{:.0} KB/s", kb_per_sec)
    } else {
        "0 KB/s".to_string()
    }
}

#[derive(Clone)]
pub struct TorrentEngine {
    pub api: Api,
    pub download_dir: PathBuf,
}

impl TorrentEngine {
    pub async fn new(download_dir: PathBuf, session_dir: PathBuf) -> anyhow::Result<Self> {
        std::fs::create_dir_all(&download_dir)?;
        std::fs::create_dir_all(&session_dir)?;

        let primary_opts = SessionOptions {
            persistence: Some(SessionPersistenceConfig::Json {
                folder: Some(session_dir.clone()),
            }),
            fastresume: true,
            listen: Some(ListenerOptions {
                mode: ListenerMode::TcpAndUtp,
                enable_upnp_port_forwarding: true,
                ..Default::default()
            }),
            client_name_and_version: Some("Aeon/0.1.0".to_string()),
            ..Default::default()
        };

        let session = match Session::new_with_opts(download_dir.clone(), primary_opts).await {
            Ok(s) => s,
            Err(_) => {
                // Fallback to IPv4-only TCP listener if dual-stack / uTP bind fails on host
                let fallback_opts = SessionOptions {
                    persistence: Some(SessionPersistenceConfig::Json {
                        folder: Some(session_dir.clone()),
                    }),
                    fastresume: true,
                    listen: Some(ListenerOptions {
                        mode: ListenerMode::TcpOnly,
                        ipv4_only: true,
                        enable_upnp_port_forwarding: false,
                        ..Default::default()
                    }),
                    ipv4_only: true,
                    client_name_and_version: Some("Aeon/0.1.0".to_string()),
                    ..Default::default()
                };
                match Session::new_with_opts(download_dir.clone(), fallback_opts).await {
                    Ok(s) => s,
                    Err(_) => Session::new(download_dir.clone()).await?,
                }
            }
        };

        let api = Api::new(session, None);
        Ok(Self { api, download_dir })
    }

    pub async fn add_magnet(
        &self,
        magnet: &str,
        output_folder: Option<String>,
    ) -> anyhow::Result<String> {
        let normalized = normalize_magnet_input(magnet).map_err(|e| anyhow::anyhow!(e))?;
        let opts = AddTorrentOptions {
            overwrite: true,
            output_folder,
            ..Default::default()
        };
        let res = self
            .api
            .api_add_torrent(AddTorrent::from_url(&normalized), Some(opts))
            .await
            .map_err(|e| anyhow::anyhow!("{}", e))?;

        let id_str = res
            .id
            .map(|i| i.to_string())
            .unwrap_or_else(|| "0".to_string());
        Ok(id_str)
    }

    pub async fn add_torrent_bytes(
        &self,
        bytes: Vec<u8>,
        output_folder: Option<String>,
    ) -> anyhow::Result<String> {
        let opts = AddTorrentOptions {
            overwrite: true,
            output_folder,
            ..Default::default()
        };
        let res = self
            .api
            .api_add_torrent(AddTorrent::TorrentFileBytes(Bytes::from(bytes)), Some(opts))
            .await
            .map_err(|e| anyhow::anyhow!("{}", e))?;

        let id_str = res
            .id
            .map(|i| i.to_string())
            .unwrap_or_else(|| "0".to_string());
        Ok(id_str)
    }

    pub async fn add_torrent_file_path(
        &self,
        path: &Path,
        output_folder: Option<String>,
    ) -> anyhow::Result<String> {
        let bytes = tokio::fs::read(path).await?;
        self.add_torrent_bytes(bytes, output_folder).await
    }

    pub async fn pause(&self, id_or_hash: &str) -> anyhow::Result<()> {
        let id = TorrentIdOrHash::parse(id_or_hash)?;
        self.api
            .api_torrent_action_pause(id)
            .await
            .map_err(|e| anyhow::anyhow!("{}", e))?;
        Ok(())
    }

    pub async fn resume(&self, id_or_hash: &str) -> anyhow::Result<()> {
        let id = TorrentIdOrHash::parse(id_or_hash)?;
        self.api
            .api_torrent_action_start(id)
            .await
            .map_err(|e| anyhow::anyhow!("{}", e))?;
        Ok(())
    }

    pub async fn delete(&self, id_or_hash: &str, delete_files: bool) -> anyhow::Result<()> {
        let id = TorrentIdOrHash::parse(id_or_hash)?;
        if delete_files {
            self.api
                .api_torrent_action_delete(id)
                .await
                .map_err(|e| anyhow::anyhow!("{}", e))?;
        } else {
            self.api
                .api_torrent_action_forget(id)
                .await
                .map_err(|e| anyhow::anyhow!("{}", e))?;
        }
        Ok(())
    }

    pub async fn update_only_files(
        &self,
        id_or_hash: &str,
        file_indices: Vec<usize>,
    ) -> anyhow::Result<()> {
        let id = TorrentIdOrHash::parse(id_or_hash)?;
        let set: HashSet<usize> = file_indices.into_iter().collect();
        self.api
            .api_torrent_action_update_only_files(id, &set)
            .await
            .map_err(|e| anyhow::anyhow!("{}", e))?;
        Ok(())
    }

    pub fn list_torrents(&self) -> Vec<NormalizedTorrent> {
        let list = self
            .api
            .api_torrent_list_ext(ApiTorrentListOpts { with_stats: true });
        let default_folder = self.download_dir.to_string_lossy().to_string();

        list.torrents
            .into_iter()
            .map(|t| {
                let id = t.id.unwrap_or(0);
                let info_hash = t.info_hash;
                let name = t
                    .name
                    .unwrap_or_else(|| "Fetching Torrent Metadata...".to_string());
                let output_folder = if t.output_folder.is_empty() {
                    default_folder.clone()
                } else {
                    t.output_folder
                };

                let mut progress = 0.0;
                let mut total_bytes = 0;
                let mut downloaded_bytes = 0;
                let mut uploaded_bytes = 0;
                let mut down_speed = "0 KB/s".to_string();
                let mut up_speed = "0 KB/s".to_string();
                let mut down_speed_bytes: u64 = 0;
                let mut up_speed_bytes: u64 = 0;
                let mut eta = "-".to_string();
                let mut seeds = 0;
                let mut peers = 0;
                let mut status = "Downloading".to_string();
                let mut error = None;
                let mut ratio = 0.0;

                if let Some(stats) = t.stats {
                    total_bytes = stats.total_bytes;
                    downloaded_bytes = stats.progress_bytes;
                    uploaded_bytes = stats.uploaded_bytes;
                    error = stats.error;

                    if total_bytes > 0 {
                        progress = ((downloaded_bytes as f64 / total_bytes as f64) * 100.0).min(100.0);
                    }
                    if downloaded_bytes > 0 {
                        ratio = uploaded_bytes as f64 / downloaded_bytes as f64;
                    }

                    status = match stats.state {
                        TorrentStatsState::Paused => "Paused".to_string(),
                        TorrentStatsState::Error => "Error".to_string(),
                        TorrentStatsState::Initializing { paused } => {
                            if paused {
                                "Paused".to_string()
                            } else {
                                "Initializing".to_string()
                            }
                        }
                        TorrentStatsState::Live => {
                            if stats.finished {
                                progress = 100.0;
                                "Seeding".to_string()
                            } else {
                                "Downloading".to_string()
                            }
                        }
                    };

                    if let Some(live) = stats.live {
                        let ds_kb = live.download_speed.mbps * 125.0;
                        down_speed_bytes = (live.download_speed.mbps * 125_000.0) as u64;
                        down_speed = format_speed_kb(ds_kb);

                        let us_kb = live.upload_speed.mbps * 125.0;
                        up_speed_bytes = (live.upload_speed.mbps * 125_000.0) as u64;
                        up_speed = format_speed_kb(us_kb);

                        peers = live.snapshot.peer_stats.live as usize;
                        seeds = live.snapshot.peer_stats.seen as usize;

                        if let Some(time_left) = live.time_remaining {
                            eta = time_left.to_string();
                        }
                    }
                }

                NormalizedTorrent {
                    id,
                    info_hash,
                    name,
                    progress,
                    total_bytes,
                    downloaded_bytes,
                    uploaded_bytes,
                    down_speed,
                    up_speed,
                    down_speed_bytes,
                    up_speed_bytes,
                    eta,
                    seeds,
                    peers,
                    status,
                    error,
                    ratio,
                    protocol: "BitTorrent".to_string(),
                    output_folder,
                }
            })
            .collect()
    }

    pub fn get_details(&self, id_or_hash: &str) -> Option<TorrentDetailsResponse> {
        let id = TorrentIdOrHash::parse(id_or_hash).ok()?;
        self.api.api_torrent_details(id).ok()
    }

    pub fn get_peer_stats(&self, id_or_hash: &str) -> Vec<TorrentPeerInfo> {
        let Ok(id) = TorrentIdOrHash::parse(id_or_hash) else {
            return Vec::new();
        };
        let Ok(snapshot) = self.api.api_peer_stats(id, Default::default()) else {
            return Vec::new();
        };

        let mut peers: Vec<TorrentPeerInfo> = snapshot
            .peers
            .into_iter()
            .map(|(address, p)| TorrentPeerInfo {
                address,
                state: p.state.to_string(),
                client_name: p.client_name.unwrap_or_else(|| "BitTorrent Peer".to_string()),
                conn_kind: p
                    .conn_kind
                    .map(|k| format!("{:?}", k).to_uppercase())
                    .unwrap_or_else(|| "TCP".to_string()),
                fetched_bytes: p.counters.fetched_bytes,
                uploaded_bytes: p.counters.uploaded_bytes,
                pieces: p.counters.downloaded_and_checked_pieces,
                errors: p.counters.errors,
            })
            .collect();

        peers.sort_by(|a, b| b.fetched_bytes.cmp(&a.fetched_bytes));
        peers
    }

    pub fn get_media_files(&self, id_or_hash: &str) -> Vec<MediaFile> {
        let Ok(id) = TorrentIdOrHash::parse(id_or_hash) else {
            return Vec::new();
        };
        let details = match self.api.api_torrent_details(id) {
            Ok(d) => d,
            Err(_) => return Vec::new(),
        };
        let file_progress = self
            .api
            .api_stats_v1(id)
            .map(|s| s.file_progress)
            .unwrap_or_default();

        let base_dir = if !details.output_folder.is_empty() {
            PathBuf::from(&details.output_folder)
        } else {
            self.download_dir.clone()
        };

        let files = match details.files {
            Some(f) => f,
            None => return Vec::new(),
        };

        files
            .into_iter()
            .enumerate()
            .map(|(idx, file)| {
                let mut full_path = base_dir.clone();
                if !file.components.is_empty() {
                    for comp in &file.components {
                        full_path.push(comp);
                    }
                } else {
                    full_path.push(&file.name);
                }

                let name = file.name;
                let lower = name.to_lowercase();

                let is_video = lower.ends_with(".mp4")
                    || lower.ends_with(".mkv")
                    || lower.ends_with(".webm")
                    || lower.ends_with(".avi")
                    || lower.ends_with(".mov")
                    || lower.ends_with(".m4v");
                let is_audio = lower.ends_with(".mp3")
                    || lower.ends_with(".flac")
                    || lower.ends_with(".wav")
                    || lower.ends_with(".ogg")
                    || lower.ends_with(".m4a")
                    || lower.ends_with(".aac")
                    || lower.ends_with(".opus");
                let is_subtitle = lower.ends_with(".srt") || lower.ends_with(".vtt");

                let mime_type = mime_for_filename(&lower).to_string();
                let downloaded_bytes = file_progress.get(idx).copied().unwrap_or(0);

                MediaFile {
                    file_index: idx,
                    name,
                    path: full_path.to_string_lossy().to_string(),
                    size: file.length,
                    downloaded_bytes,
                    included: file.included,
                    is_video,
                    is_audio,
                    is_subtitle,
                    mime_type,
                }
            })
            .collect()
    }
}

pub fn mime_for_filename(lower: &str) -> &'static str {
    if lower.ends_with(".mp4") || lower.ends_with(".m4v") {
        "video/mp4"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".mkv") {
        "video/x-matroska"
    } else if lower.ends_with(".mov") {
        "video/quicktime"
    } else if lower.ends_with(".avi") {
        "video/x-msvideo"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".flac") {
        "audio/flac"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".ogg") || lower.ends_with(".opus") {
        "audio/ogg"
    } else if lower.ends_with(".m4a") || lower.ends_with(".aac") {
        "audio/mp4"
    } else if lower.ends_with(".vtt") || lower.ends_with(".srt") {
        "text/vtt; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_magnet_input() {
        let valid_hash = "2d8144b7880597b6e6d3dfd63a9a9efae3f533d3";
        assert_eq!(
            normalize_magnet_input(valid_hash).unwrap(),
            format!("magnet:?xt=urn:btih:{}", valid_hash)
        );
        assert!(normalize_magnet_input("magnet:?xt=urn:btih:abc").is_ok());
        assert!(normalize_magnet_input("not-a-magnet").is_err());
        assert!(normalize_magnet_input("").is_err());
    }
}
