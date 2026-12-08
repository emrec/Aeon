mod daemon;
mod metadata;
mod stream_server;
mod torrent;
mod transfer;
mod trust;

use iroh_blobs::ticket::BlobTicket;
use nostr_sdk::RelayStatus;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnifiedTransfer {
    pub id: String,
    pub hash: String,
    pub ticket: Option<String>,
    pub name: String,
    pub progress: f64,
    pub size: u64,
    pub down_speed: String,
    pub up_speed: String,
    pub down_speed_bytes: u64,
    pub up_speed_bytes: u64,
    pub eta: String,
    pub status: String,
    pub error: Option<String>,
    pub seeds: usize,
    pub peers: usize,
    pub ratio: f64,
    pub protocol: String, // "BitTorrent" | "Iroh"
    pub is_torrent: bool,
    pub output_folder: String,
    pub exported_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareResult {
    pub ticket: String,
    pub hash: String,
    pub name: String,
    pub size: u64,
    pub output_folder: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkStatus {
    pub nostr_npub: String,
    pub nostr_pubkey_hex: String,
    pub iroh_node_id: String,
    pub connected_relays: usize,
    pub total_relays: usize,
    pub torrent_peers: usize,
    pub iroh_peers: usize,
    pub stream_base_url: String,
    pub default_download_dir: String,
}

fn calc_dir_size(path: &Path) -> u64 {
    let mut total = 0;
    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_dir() {
                    total += calc_dir_size(&entry.path());
                } else {
                    total += meta.len();
                }
            }
        }
    }
    total
}

#[tauri::command]
async fn get_network_status(
    state: tauri::State<'_, daemon::AppState>,
) -> Result<NetworkStatus, String> {
    let relays = state.nostr.relays().await;
    let total_relays = relays.len();
    let mut connected_relays = 0;
    for relay in relays.values() {
        if relay.status().await == RelayStatus::Connected {
            connected_relays += 1;
        }
    }

    let torrent_peers: usize = state
        .torrent
        .list_torrents()
        .iter()
        .map(|t| t.peers)
        .sum();
    let iroh_peers: usize = state
        .transfers
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .map(|t| t.peers as usize)
        .sum();

    Ok(NetworkStatus {
        nostr_npub: state.nostr_npub.clone(),
        nostr_pubkey_hex: state.nostr_pubkey_hex.clone(),
        iroh_node_id: state.iroh_node_id.clone(),
        connected_relays,
        total_relays,
        torrent_peers,
        iroh_peers,
        stream_base_url: format!("http://127.0.0.1:{}", state.stream_port),
        default_download_dir: state.default_download_dir.to_string_lossy().to_string(),
    })
}

#[tauri::command]
async fn publish(
    state: tauri::State<'_, daemon::AppState>,
    name: String,
    size: u64,
    hash: String,
    channel: String,
) -> Result<(), String> {
    metadata::publish_metadata(
        &state,
        metadata::FileMetadata {
            name,
            size,
            hash,
            channel,
            pubkey: String::new(),
            pubkey_hex: String::new(),
            author_alias: None,
            created_at: 0,
            is_trusted: true,
        },
    )
    .await
}

#[tauri::command]
async fn query(
    state: tauri::State<'_, daemon::AppState>,
    channel: String,
) -> Result<Vec<metadata::FileMetadata>, String> {
    metadata::query_metadata(&state, &channel).await
}

#[tauri::command]
async fn query_channel_feed(
    state: tauri::State<'_, daemon::AppState>,
    channel: String,
) -> Result<Vec<metadata::ChannelFeedItem>, String> {
    metadata::query_channel_feed(&state, &channel).await
}

#[tauri::command]
async fn publish_channel_message(
    state: tauri::State<'_, daemon::AppState>,
    channel: String,
    content: String,
) -> Result<metadata::ChannelFeedItem, String> {
    metadata::publish_channel_message(&state, &channel, content).await
}

#[tauri::command]
async fn query_reviews(
    state: tauri::State<'_, daemon::AppState>,
    hash: String,
) -> Result<Vec<metadata::ReviewItem>, String> {
    metadata::query_reviews(&state, &hash).await
}

#[tauri::command]
async fn publish_review(
    state: tauri::State<'_, daemon::AppState>,
    hash: String,
    comment: String,
    score: i8,
) -> Result<metadata::ReviewItem, String> {
    metadata::publish_review(&state, &hash, comment, score).await
}

#[tauri::command]
async fn download(
    state: tauri::State<'_, daemon::AppState>,
    hash: String,
    output_folder: Option<String>,
    display_name: Option<String>,
) -> Result<(), String> {
    if torrent::normalize_magnet_input(&hash).is_ok() {
        state
            .torrent
            .add_magnet(&hash, output_folder)
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    } else {
        transfer::start_download(&state, hash, output_folder, display_name).await
    }
}

#[tauri::command]
async fn add_torrent_magnet(
    state: tauri::State<'_, daemon::AppState>,
    magnet: String,
    output_folder: Option<String>,
) -> Result<String, String> {
    state
        .torrent
        .add_magnet(&magnet, output_folder)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_torrent_file(
    state: tauri::State<'_, daemon::AppState>,
    output_folder: Option<String>,
) -> Result<String, String> {
    let file_path = rfd::AsyncFileDialog::new()
        .set_title("Select .torrent File")
        .add_filter("Torrent Files", &["torrent"])
        .pick_file()
        .await;

    if let Some(file_handle) = file_path {
        let path = file_handle.path().to_path_buf();
        state
            .torrent
            .add_torrent_file_path(&path, output_folder)
            .await
            .map_err(|e| e.to_string())
    } else {
        Err("Selection cancelled".into())
    }
}

#[tauri::command]
async fn add_torrent_from_path(
    state: tauri::State<'_, daemon::AppState>,
    path: String,
    output_folder: Option<String>,
) -> Result<String, String> {
    let pb = PathBuf::from(&path);
    if !pb.exists() {
        return Err(format!("File not found: {}", path));
    }
    state
        .torrent
        .add_torrent_file_path(&pb, output_folder)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_torrent_bytes_cmd(
    state: tauri::State<'_, daemon::AppState>,
    bytes: Vec<u8>,
    output_folder: Option<String>,
) -> Result<String, String> {
    state
        .torrent
        .add_torrent_bytes(bytes, output_folder)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_download_folder() -> Result<Option<String>, String> {
    let folder = rfd::AsyncFileDialog::new()
        .set_title("Select Download Folder")
        .pick_folder()
        .await;
    Ok(folder.map(|f| f.path().to_string_lossy().to_string()))
}

#[tauri::command]
async fn open_transfer_folder(
    state: tauri::State<'_, daemon::AppState>,
    path: String,
) -> Result<(), String> {
    let target = if path.trim().is_empty() {
        state.default_download_dir.clone()
    } else {
        PathBuf::from(&path)
    };

    if target.is_file() {
        tauri_plugin_opener::reveal_item_in_dir(&target).map_err(|e| e.to_string())
    } else if target.is_dir() {
        tauri_plugin_opener::open_path(&target, None::<&str>).map_err(|e| e.to_string())
    } else {
        // Fallback to parent directory or default download directory if not created yet
        let fallback = target
            .parent()
            .filter(|p| p.exists())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| state.default_download_dir.clone());
        std::fs::create_dir_all(&fallback).map_err(|e| e.to_string())?;
        tauri_plugin_opener::open_path(&fallback, None::<&str>).map_err(|e| e.to_string())
    }
}

#[tauri::command]
async fn get_all_transfers(
    state: tauri::State<'_, daemon::AppState>,
) -> Result<Vec<UnifiedTransfer>, String> {
    let mut unified = Vec::new();

    // 1. BitTorrent items
    for t in state.torrent.list_torrents() {
        unified.push(UnifiedTransfer {
            id: t.id.to_string(),
            hash: t.info_hash,
            ticket: None,
            name: t.name,
            progress: t.progress,
            size: t.total_bytes,
            down_speed: t.down_speed,
            up_speed: t.up_speed,
            down_speed_bytes: t.down_speed_bytes,
            up_speed_bytes: t.up_speed_bytes,
            eta: t.eta,
            status: t.status,
            error: t.error,
            seeds: t.seeds,
            peers: t.peers,
            ratio: t.ratio,
            protocol: "BitTorrent".to_string(),
            is_torrent: true,
            output_folder: t.output_folder,
            exported_path: None,
        });
    }

    // 2. Iroh items
    {
        let guard = state.transfers.lock().unwrap_or_else(|e| e.into_inner());
        for item in guard.iter() {
            let status = if item.error.is_some() {
                "Error".to_string()
            } else if item.is_paused {
                "Paused".to_string()
            } else if item.is_downloading {
                if item.progress >= 100.0 {
                    "Completed".to_string()
                } else {
                    "Downloading".to_string()
                }
            } else {
                "Seeding".to_string()
            };

            unified.push(UnifiedTransfer {
                id: item.hash.clone(),
                hash: item.hash.clone(),
                ticket: item.ticket.clone(),
                name: item.name.clone(),
                progress: item.progress as f64,
                size: item.size,
                down_speed: if item.is_paused {
                    "0 KB/s".to_string()
                } else {
                    item.speed.clone()
                },
                up_speed: "0 KB/s".to_string(),
                down_speed_bytes: if item.is_paused {
                    0
                } else {
                    item.down_speed_bytes
                },
                up_speed_bytes: item.up_speed_bytes,
                eta: if item.is_paused {
                    "∞".to_string()
                } else {
                    item.eta.clone()
                },
                status,
                error: item.error.clone(),
                seeds: item.peers as usize,
                peers: item.peers as usize,
                ratio: 1.0,
                protocol: "Iroh".to_string(),
                is_torrent: false,
                output_folder: item.output_folder.clone(),
                exported_path: item.exported_path.clone(),
            });
        }
    }

    Ok(unified)
}

#[tauri::command]
async fn pause_transfer(
    state: tauri::State<'_, daemon::AppState>,
    id: String,
    is_torrent: bool,
) -> Result<(), String> {
    if is_torrent {
        state.torrent.pause(&id).await.map_err(|e| e.to_string())?;
    } else {
        {
            let mut guard = state.transfers.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(t) = guard.iter_mut().find(|x| x.hash == id) {
                t.is_paused = true;
                t.down_speed_bytes = 0;
                t.speed = "0 KB/s".into();
            }
        }
        state.persist_iroh_transfers();
    }
    Ok(())
}

#[tauri::command]
async fn resume_transfer(
    state: tauri::State<'_, daemon::AppState>,
    id: String,
    is_torrent: bool,
) -> Result<(), String> {
    if is_torrent {
        state.torrent.resume(&id).await.map_err(|e| e.to_string())?;
    } else {
        let resume_info = {
            let mut guard = state.transfers.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(t) = guard.iter_mut().find(|x| x.hash == id) {
                t.is_paused = false;
                if t.progress < 100.0 {
                    t.ticket
                        .clone()
                        .map(|tk| (tk, Some(t.output_folder.clone()), Some(t.name.clone())))
                } else {
                    None
                }
            } else {
                None
            }
        };
        state.persist_iroh_transfers();

        if let Some((ticket, folder, name)) = resume_info {
            transfer::start_download(&state, ticket, folder, name).await?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn remove_transfer(
    state: tauri::State<'_, daemon::AppState>,
    id: Option<String>,
    hash: Option<String>,
    is_torrent: Option<bool>,
    delete_files: Option<bool>,
) -> Result<(), String> {
    let target_id = id
        .or(hash)
        .ok_or_else(|| "Missing transfer id".to_string())?;
    if is_torrent.unwrap_or(false) {
        state
            .torrent
            .delete(&target_id, delete_files.unwrap_or(false))
            .await
            .map_err(|e| e.to_string())?;
    } else {
        let exported_to_delete = {
            let mut guard = state.transfers.lock().unwrap_or_else(|e| e.into_inner());
            let path = guard
                .iter()
                .find(|x| x.hash == target_id)
                .and_then(|x| x.exported_path.clone());
            guard.retain(|x| x.hash != target_id);
            path
        };
        if delete_files.unwrap_or(false) {
            if let Some(path) = exported_to_delete {
                let _ = tokio::fs::remove_file(path).await;
            }
        }
        state.persist_iroh_transfers();
    }
    Ok(())
}

#[tauri::command]
async fn get_media_files(
    state: tauri::State<'_, daemon::AppState>,
    id: String,
) -> Result<Vec<torrent::MediaFile>, String> {
    Ok(state.torrent.get_media_files(&id))
}

#[tauri::command]
async fn get_torrent_peers(
    state: tauri::State<'_, daemon::AppState>,
    id: String,
) -> Result<Vec<torrent::TorrentPeerInfo>, String> {
    Ok(state.torrent.get_peer_stats(&id))
}

#[tauri::command]
async fn update_torrent_files(
    state: tauri::State<'_, daemon::AppState>,
    id: String,
    file_indices: Vec<usize>,
) -> Result<(), String> {
    state
        .torrent
        .update_only_files(&id, file_indices)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_torrent_details(
    state: tauri::State<'_, daemon::AppState>,
    id: String,
) -> Result<Option<serde_json::Value>, String> {
    if let Some(details) = state.torrent.get_details(&id) {
        Ok(Some(serde_json::to_value(details).map_err(|e| e.to_string())?))
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn get_trust_data(
    state: tauri::State<'_, daemon::AppState>,
) -> Result<trust::TrustData, String> {
    let guard = state.trust.lock().unwrap_or_else(|e| e.into_inner());
    Ok(guard.data.clone())
}

#[tauri::command]
async fn add_trust_node(
    state: tauri::State<'_, daemon::AppState>,
    alias: String,
    pubkey: String,
    node_type: String,
) -> Result<trust::TrustData, String> {
    let mut guard = state.trust.lock().unwrap_or_else(|e| e.into_inner());
    guard.add_trusted(alias, pubkey, node_type)
}

#[tauri::command]
async fn remove_trust_node(
    state: tauri::State<'_, daemon::AppState>,
    pubkey: String,
) -> Result<trust::TrustData, String> {
    let mut guard = state.trust.lock().unwrap_or_else(|e| e.into_inner());
    Ok(guard.remove_trusted(&pubkey))
}

#[tauri::command]
async fn block_trust_node(
    state: tauri::State<'_, daemon::AppState>,
    pubkey: String,
    alias: String,
    reason: Option<String>,
) -> Result<trust::TrustData, String> {
    let mut guard = state.trust.lock().unwrap_or_else(|e| e.into_inner());
    guard.block_node(pubkey, alias, reason)
}

#[tauri::command]
async fn unblock_trust_node(
    state: tauri::State<'_, daemon::AppState>,
    pubkey: String,
) -> Result<trust::TrustData, String> {
    let mut guard = state.trust.lock().unwrap_or_else(|e| e.into_inner());
    Ok(guard.unblock_node(&pubkey))
}

fn record_shared_transfer(
    client: &daemon::AppState,
    hash: iroh_blobs::Hash,
    format: iroh_blobs::BlobFormat,
    name: String,
    size: u64,
    output_folder: String,
    exported_path: Option<String>,
) -> ShareResult {
    let addr = client.endpoint.addr();
    let ticket = BlobTicket::new(addr, hash, format);
    let ticket_str = ticket.to_string();
    let hash_str = hash.to_string();

    {
        let mut guard = client.transfers.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|x| x.hash != hash_str);
        guard.push(transfer::TransferState {
            hash: hash_str.clone(),
            ticket: Some(ticket_str.clone()),
            name: name.clone(),
            progress: 100.0,
            size,
            speed: "0 KB/s".into(),
            down_speed_bytes: 0,
            up_speed_bytes: 0,
            eta: "-".into(),
            is_downloading: false,
            is_paused: false,
            error: None,
            peers: 0,
            output_folder: output_folder.clone(),
            exported_path,
        });
    }
    client.persist_iroh_transfers();

    ShareResult {
        ticket: ticket_str,
        hash: hash_str,
        name,
        size,
        output_folder,
    }
}

#[tauri::command]
async fn share_file(state: tauri::State<'_, daemon::AppState>) -> Result<ShareResult, String> {
    let file_path = rfd::AsyncFileDialog::new()
        .set_title("Select File to Share")
        .pick_file()
        .await;

    if let Some(file_handle) = file_path {
        let path = file_handle.path().to_path_buf();
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let folder = path
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let full_path = path.to_string_lossy().to_string();

        let metadata = tokio::fs::metadata(&path).await.map_err(|e| e.to_string())?;
        let size = metadata.len();

        let res = state
            .store
            .add_path(&path)
            .await
            .map_err(|e| format!("Failed to import file: {}", e))?;

        Ok(record_shared_transfer(
            &state,
            res.hash,
            res.format,
            name,
            size,
            folder,
            Some(full_path),
        ))
    } else {
        Err("Selection cancelled".into())
    }
}

#[tauri::command]
async fn share_folder(state: tauri::State<'_, daemon::AppState>) -> Result<ShareResult, String> {
    let folder_path = rfd::AsyncFileDialog::new()
        .set_title("Select Folder to Share")
        .pick_folder()
        .await;

    if let Some(folder_handle) = folder_path {
        let path = folder_handle.path().to_path_buf();
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let folder_str = path.to_string_lossy().to_string();
        let path_for_size = path.clone();
        let size = tokio::task::spawn_blocking(move || calc_dir_size(&path_for_size))
            .await
            .unwrap_or(0);

        let res = state
            .store
            .add_path_with_opts(iroh_blobs::api::blobs::AddPathOptions {
                path: path.clone(),
                mode: iroh_blobs::api::blobs::ImportMode::Copy,
                format: iroh_blobs::BlobFormat::HashSeq,
            })
            .await
            .map_err(|e| format!("Failed to import folder: {}", e))?;

        Ok(record_shared_transfer(
            &state,
            res.hash,
            res.format,
            name,
            size,
            folder_str.clone(),
            Some(folder_str),
        ))
    } else {
        Err("Selection cancelled".into())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to get app data dir");
            let state = tauri::async_runtime::block_on(async {
                daemon::start_node(app_data_dir)
                    .await
                    .expect("Failed to start Aeon P2P daemon")
            });
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_network_status,
            publish,
            query,
            query_channel_feed,
            publish_channel_message,
            query_reviews,
            publish_review,
            download,
            add_torrent_magnet,
            add_torrent_file,
            add_torrent_from_path,
            add_torrent_bytes_cmd,
            pick_download_folder,
            open_transfer_folder,
            get_all_transfers,
            pause_transfer,
            resume_transfer,
            remove_transfer,
            get_torrent_details,
            get_torrent_peers,
            update_torrent_files,
            get_media_files,
            get_trust_data,
            add_trust_node,
            remove_trust_node,
            block_trust_node,
            unblock_trust_node,
            share_file,
            share_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
