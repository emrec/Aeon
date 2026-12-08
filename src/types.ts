export interface TransferItem {
  id: string;
  hash: string;
  ticket?: string | null;
  name: string;
  progress: number;
  size: number;
  down_speed: string;
  up_speed: string;
  down_speed_bytes: number;
  up_speed_bytes: number;
  eta: string;
  status: string;
  error?: string | null;
  seeds: number;
  peers: number;
  ratio: number;
  protocol: "BitTorrent" | "Iroh" | string;
  is_torrent: boolean;
  output_folder: string;
  exported_path?: string | null;
}

export interface MediaFile {
  file_index: number;
  name: string;
  path: string;
  size: number;
  downloaded_bytes: number;
  included: boolean;
  is_video: boolean;
  is_audio: boolean;
  is_subtitle: boolean;
  mime_type: string;
}

export interface TorrentPeerInfo {
  address: string;
  state: string;
  client_name: string;
  conn_kind: string;
  fetched_bytes: number;
  uploaded_bytes: number;
  pieces: number;
  errors: number;
}

export interface NetworkStatus {
  nostr_npub: string;
  nostr_pubkey_hex: string;
  iroh_node_id: string;
  connected_relays: number;
  total_relays: number;
  torrent_peers: number;
  iroh_peers: number;
  stream_base_url: string;
  default_download_dir: string;
}

export interface ShareResult {
  ticket: string;
  hash: string;
  name: string;
  size: number;
  output_folder: string;
}

export interface FileMetadata {
  name: string;
  size: number;
  hash: string;
  channel: string;
  pubkey: string;
  pubkey_hex: string;
  author_alias?: string | null;
  created_at: number;
  is_trusted: boolean;
}

export interface ChannelFileAttachment {
  name: string;
  size: number;
  hash: string;
  protocol: string;
}

export interface ChannelFeedItem {
  id: string;
  author: string;
  pubkey: string;
  pubkey_hex: string;
  content: string;
  created_at: number;
  is_trusted: boolean;
  file?: ChannelFileAttachment | null;
}

export interface ReviewItem {
  id: string;
  author: string;
  pubkey: string;
  pubkey_hex: string;
  comment: string;
  score: number;
  created_at: number;
  is_trusted: boolean;
}

export interface TrustNode {
  pubkey: string;
  pubkey_hex?: string;
  alias: string;
  type: string;
  added: string;
  reason?: string | null;
}

export interface TrustData {
  trusted_nodes: TrustNode[];
  blocked_nodes: TrustNode[];
}

export interface SubtitleTrack {
  label: string;
  src: string;
}

export interface MediaStreamSource {
  id: string;
  title: string;
  url: string;
  protocol: string;
  isAudio?: boolean;
  subtitles?: SubtitleTrack[];
}

export type ToastKind = "success" | "error" | "info";

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}
