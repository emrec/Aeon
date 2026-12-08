use anyhow::Result;
use iroh::Endpoint;
use iroh_blobs::store::fs::FsStore;
use nostr_sdk::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const DEFAULT_NOSTR_RELAYS: [&str; 4] = [
    "wss://relay.damus.io",
    "wss://nos.lol",
    "wss://relay.snort.social",
    "wss://relay.primal.net",
];

#[derive(Clone)]
pub struct AppState {
    pub endpoint: Endpoint,
    /// Must remain stored for the lifetime of the app; dropping `Router` aborts the Iroh accept loop!
    pub _router: iroh::protocol::Router,
    pub store: FsStore,
    pub transfers: Arc<Mutex<Vec<crate::transfer::TransferState>>>,
    pub transfers_path: PathBuf,
    pub nostr: Client,
    pub nostr_npub: String,
    pub nostr_pubkey_hex: String,
    pub iroh_node_id: String,
    pub torrent: crate::torrent::TorrentEngine,
    pub trust: Arc<Mutex<crate::trust::TrustStore>>,
    pub default_download_dir: PathBuf,
    pub stream_port: u16,
}

impl AppState {
    pub fn persist_iroh_transfers(&self) {
        let snapshot = {
            let guard = self.transfers.lock().unwrap_or_else(|e| e.into_inner());
            guard.clone()
        };
        persist_transfers_to_path(&self.transfers_path, &snapshot);
    }
}

pub fn persist_transfers_to_path(path: &Path, items: &[crate::transfer::TransferState]) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(items) {
        let _ = std::fs::write(path, json);
    }
}

fn load_persisted_transfers(path: &Path) -> Vec<crate::transfer::TransferState> {
    if !path.exists() {
        return Vec::new();
    }
    let mut items = std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<crate::transfer::TransferState>>(&s).ok())
        .unwrap_or_default();

    // Reset any stale in-flight download speeds from prior run
    for item in &mut items {
        if item.is_downloading && item.progress < 100.0 {
            item.is_paused = true;
            item.speed = "Paused".into();
            item.down_speed_bytes = 0;
            item.eta = "-".into();
        } else {
            item.is_downloading = false;
            item.speed = "0 KB/s".into();
            item.down_speed_bytes = 0;
        }
    }
    items
}

pub async fn start_node(data_dir: PathBuf) -> Result<AppState> {
    std::fs::create_dir_all(&data_dir)?;

    let blobs_dir = data_dir.join("blobs");
    std::fs::create_dir_all(&blobs_dir)?;

    let store = FsStore::load(blobs_dir).await?;
    let endpoint = Endpoint::builder(iroh::endpoint::presets::N0)
        .bind()
        .await?;
    let iroh_node_id = endpoint.id().to_string();

    let blobs = iroh_blobs::BlobsProtocol::new(&store, None);
    let router = iroh::protocol::Router::builder(endpoint.clone())
        .accept(iroh_blobs::ALPN, blobs)
        .spawn();

    let transfers_path = data_dir.join("iroh_transfers.json");
    let loaded_transfers = load_persisted_transfers(&transfers_path);
    let transfers = Arc::new(Mutex::new(loaded_transfers));

    // Initialize persistent BitTorrent engine with fastresume + incoming TCP/uTP listener
    let downloads_dir = dirs::download_dir()
        .unwrap_or_else(|| data_dir.join("downloads"))
        .join("Aeon");
    let session_dir = data_dir.join("torrent_session");
    let torrent = crate::torrent::TorrentEngine::new(downloads_dir.clone(), session_dir).await?;

    // Start local loopback HTTP streaming server for live BitTorrent & Iroh media playback
    let stream_port =
        crate::stream_server::start_stream_server(torrent.clone(), store.clone(), transfers.clone())
            .await?;

    // Initialize Persistent Web of Trust Store
    let trust = Arc::new(Mutex::new(crate::trust::TrustStore::load(&data_dir)));

    // Load or generate Nostr keys
    let keys_path = data_dir.join("nostr_keys.txt");
    let keys = if keys_path.exists() {
        let content = std::fs::read_to_string(&keys_path)
            .unwrap_or_default()
            .trim()
            .to_string();
        Keys::parse(&content).unwrap_or_else(|_| {
            let k = Keys::generate();
            if let Ok(sk) = k.secret_key() {
                let _ = std::fs::write(&keys_path, sk.to_secret_hex());
            }
            k
        })
    } else {
        let k = Keys::generate();
        if let Ok(sk) = k.secret_key() {
            let _ = std::fs::write(&keys_path, sk.to_secret_hex());
        }
        k
    };

    let nostr_pubkey_hex = keys.public_key().to_hex();
    let nostr_npub = keys
        .public_key()
        .to_bech32()
        .unwrap_or_else(|_| nostr_pubkey_hex.clone());

    // Configure Nostr client & connect in background so window startup never blocks
    let nostr = Client::new(&keys);
    let nostr_bg = nostr.clone();
    tokio::spawn(async move {
        for relay in DEFAULT_NOSTR_RELAYS {
            let _ = nostr_bg.add_relay(relay).await;
        }
        nostr_bg.connect().await;
    });

    Ok(AppState {
        endpoint,
        _router: router,
        store,
        transfers,
        transfers_path,
        nostr,
        nostr_npub,
        nostr_pubkey_hex,
        iroh_node_id,
        torrent,
        trust,
        default_download_dir: downloads_dir,
        stream_port,
    })
}
