import { useState, useEffect, useCallback } from "react";
import {
  X,
  ArrowDown,
  ArrowUp,
  Activity,
  FileText,
  MessageSquare,
  ShieldCheck,
  Copy,
  Check,
  Play,
  Send,
  FolderOpen,
  ThumbsUp,
  ThumbsDown,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { formatBytes } from "../utils/format";
import { MediaFile, ReviewItem, ToastKind, TorrentPeerInfo, TransferItem } from "../types";

export type { TransferItem };

interface BottomInspectorProps {
  transfer: TransferItem | null;
  onClose: () => void;
  onStreamMedia?: (transfer: TransferItem, file?: MediaFile) => void;
  onNotify?: (kind: ToastKind, text: string) => void;
}

export function BottomInspector({ transfer, onClose, onStreamMedia, onNotify }: BottomInspectorProps) {
  const [activeTab, setActiveTab] = useState<"general" | "files" | "peers" | "community">("general");
  const [copied, setCopied] = useState(false);
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [peers, setPeers] = useState<TorrentPeerInfo[]>([]);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [newReviewText, setNewReviewText] = useState("");
  const [reviewScore, setReviewScore] = useState<1 | -1>(1);
  const [showReviewInput, setShowReviewInput] = useState(false);

  const loadFiles = useCallback(async (id: string) => {
    try {
      const files = await invoke<MediaFile[]>("get_media_files", { id });
      setMediaFiles(files || []);
    } catch {
      setMediaFiles([]);
    }
  }, []);

  const loadPeers = useCallback(async (id: string) => {
    try {
      const list = await invoke<TorrentPeerInfo[]>("get_torrent_peers", { id });
      setPeers(list || []);
    } catch {
      setPeers([]);
    }
  }, []);

  const loadReviews = useCallback(async (hash: string) => {
    setLoadingReviews(true);
    try {
      const list = await invoke<ReviewItem[]>("query_reviews", { hash });
      setReviews(list || []);
    } catch {
      setReviews([]);
    } finally {
      setLoadingReviews(false);
    }
  }, []);

  // Load files, peers, and reviews cleanly whenever selected transfer changes
  useEffect(() => {
    if (!transfer) return;
    setShowReviewInput(false);
    setNewReviewText("");

    if (transfer.is_torrent) {
      loadFiles(transfer.id);
      loadPeers(transfer.id);
    } else {
      setMediaFiles([]);
      setPeers([]);
    }
    loadReviews(transfer.hash);
  }, [transfer?.id, transfer?.hash, transfer?.is_torrent, loadFiles, loadPeers, loadReviews]);

  // Refresh live file progress & peers when those tabs are open
  useEffect(() => {
    if (!transfer || !transfer.is_torrent) return;
    if (activeTab !== "files" && activeTab !== "peers") return;

    const timer = setInterval(() => {
      if (activeTab === "files") loadFiles(transfer.id);
      if (activeTab === "peers") loadPeers(transfer.id);
    }, 2000);
    return () => clearInterval(timer);
  }, [activeTab, transfer?.id, transfer?.is_torrent, loadFiles, loadPeers]);

  if (!transfer) return null;

  const copyIdentifier = () => {
    const valueToCopy = transfer.ticket || transfer.hash;
    navigator.clipboard.writeText(valueToCopy);
    setCopied(true);
    onNotify?.("info", transfer.ticket ? "Iroh ticket copied to clipboard" : "InfoHash copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenFolder = async () => {
    try {
      await invoke("open_transfer_folder", {
        path: transfer.exported_path || transfer.output_folder || "",
      });
    } catch (err) {
      onNotify?.("error", `Could not open folder: ${err}`);
    }
  };

  const handleToggleFileSelection = async (fileIndex: number) => {
    if (!transfer.is_torrent || mediaFiles.length <= 1) return;
    const nextIncluded = mediaFiles
      .filter((f) => (f.file_index === fileIndex ? !f.included : f.included))
      .map((f) => f.file_index);

    if (nextIncluded.length === 0) {
      onNotify?.("info", "At least one file must remain selected");
      return;
    }

    try {
      await invoke("update_torrent_files", { id: transfer.id, fileIndices: nextIncluded });
      await loadFiles(transfer.id);
      onNotify?.("success", "Updated torrent file selection");
    } catch (err) {
      onNotify?.("error", `Failed to update file selection: ${err}`);
    }
  };

  const handleAddReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReviewText.trim()) return;
    setSubmittingReview(true);
    try {
      const created = await invoke<ReviewItem>("publish_review", {
        hash: transfer.hash,
        comment: newReviewText.trim(),
        score: reviewScore,
      });
      setReviews((prev) => [created, ...prev]);
      setNewReviewText("");
      setShowReviewInput(false);
      onNotify?.("success", "Signed Web of Trust review published to Nostr relays");
    } catch (err) {
      onNotify?.("error", `Failed to publish review: ${err}`);
    } finally {
      setSubmittingReview(false);
    }
  };

  const positiveCount = reviews.filter((r) => r.score >= 0).length;
  const reputationPct = reviews.length > 0 ? Math.round((positiveCount / reviews.length) * 100) : null;

  return (
    <div className="h-64 border-t border-slate-800 bg-slate-950/90 backdrop-blur-md flex flex-col z-20 transition-all duration-200 shrink-0">
      {/* Header bar */}
      <div className="px-6 py-2.5 border-b border-slate-850/80 bg-slate-900/40 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`px-2 py-0.5 text-[10px] font-bold rounded uppercase tracking-wider border shrink-0 ${
                transfer.protocol === "BitTorrent"
                  ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                  : "bg-blue-500/10 text-blue-400 border-blue-500/20"
              }`}
            >
              {transfer.protocol}
            </span>
            <h4 className="text-xs font-semibold text-slate-200 truncate max-w-xs" title={transfer.name}>
              {transfer.name}
            </h4>
          </div>

          {/* Inspector Tabs */}
          <div className="flex gap-1 shrink-0">
            <button
              onClick={() => setActiveTab("general")}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === "general" ? "bg-slate-800 text-white font-semibold" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              General
            </button>
            <button
              onClick={() => setActiveTab("files")}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === "files" ? "bg-slate-800 text-white font-semibold" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Files ({mediaFiles.length || 1})
            </button>
            <button
              onClick={() => setActiveTab("peers")}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === "peers" ? "bg-slate-800 text-white font-semibold" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Peers ({transfer.is_torrent ? peers.length || transfer.peers : transfer.peers})
            </button>
            <button
              onClick={() => setActiveTab("community")}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === "community" ? "bg-slate-800 text-white font-semibold" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <MessageSquare size={13} className="text-blue-400" />
              Community & WoT ({reviews.length})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleOpenFolder}
            className="px-2.5 py-1 bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            title="Open Download Location"
          >
            <FolderOpen size={12} className="text-amber-400" /> Open Folder
          </button>
          <button
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Tab content */}
      <div className="flex-1 p-4 overflow-y-auto">
        {activeTab === "general" && (
          <div className="flex flex-col gap-3 h-full">
            {transfer.error && (
              <div className="px-3 py-2 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-center gap-2">
                <AlertCircle size={14} className="text-red-400 shrink-0" />
                <span className="truncate" title={transfer.error}>
                  {transfer.error}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 flex-1 text-xs">
              {/* Speed & Progress */}
              <div className="p-3 bg-slate-900/30 rounded-xl border border-slate-850/60 flex flex-col justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Transfer Speeds</span>
                  <div className="mt-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 flex items-center gap-1">
                        <ArrowDown size={13} className="text-emerald-400" /> Download
                      </span>
                      <span className="font-mono font-bold text-slate-200">{transfer.down_speed}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 flex items-center gap-1">
                        <ArrowUp size={13} className="text-blue-400" /> Upload
                      </span>
                      <span className="font-mono font-bold text-slate-200">{transfer.up_speed}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 flex items-center gap-1">
                        <Activity size={13} className="text-amber-400" /> ETA
                      </span>
                      <span className="font-mono text-slate-300">{transfer.eta}</span>
                    </div>
                  </div>
                </div>
                <div className="mt-2 pt-2 border-t border-slate-800 flex justify-between text-[11px]">
                  <span className="text-slate-500">Share Ratio:</span>
                  <span className="font-bold text-slate-300 font-mono">{transfer.ratio.toFixed(2)}</span>
                </div>
              </div>

              {/* Size & Progress Details */}
              <div className="p-3 bg-slate-900/30 rounded-xl border border-slate-850/60 flex flex-col justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Payload Metrics</span>
                  <div className="mt-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Total Size</span>
                      <span className="font-bold text-slate-200">{formatBytes(transfer.size, 2)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Progress</span>
                      <span className="font-bold text-blue-400">{transfer.progress.toFixed(1)}%</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Status</span>
                      <span
                        className={`font-semibold ${
                          transfer.status === "Error"
                            ? "text-red-400"
                            : transfer.status === "Paused"
                            ? "text-amber-400"
                            : "text-emerald-400"
                        }`}
                      >
                        {transfer.status}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-blue-500 h-full rounded-full transition-all duration-300"
                    style={{ width: `${transfer.progress}%` }}
                  />
                </div>
              </div>

              {/* Network Swarm */}
              <div className="p-3 bg-slate-900/30 rounded-xl border border-slate-850/60 flex flex-col justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Swarm Topology</span>
                  <div className="mt-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Connected Peers</span>
                      <span className="font-mono font-bold text-slate-200">{transfer.peers}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Seen Peers</span>
                      <span className="font-mono font-bold text-slate-200">{transfer.seeds}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Protocol Layer</span>
                      <span className="font-semibold text-slate-300">{transfer.protocol}</span>
                    </div>
                  </div>
                </div>
                <div className="mt-2 pt-2 border-t border-slate-800 text-[10px] text-slate-500 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  {transfer.is_torrent ? "DHT + uTP + TCP active" : "Iroh QUIC + BLAKE3 verified"}
                </div>
              </div>

              {/* Hash & Path */}
              <div className="p-3 bg-slate-900/30 rounded-xl border border-slate-850/60 flex flex-col justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Identifier & Path</span>
                  <div className="mt-2 space-y-2">
                    <div>
                      <span className="text-[10px] text-slate-500 block">
                        {transfer.ticket ? "Iroh BlobTicket:" : "InfoHash / Hash:"}
                      </span>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className="font-mono text-[11px] text-slate-300 truncate select-all">
                          {transfer.ticket || transfer.hash}
                        </span>
                        <button onClick={copyIdentifier} className="p-1 hover:text-white text-slate-500 cursor-pointer shrink-0">
                          {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Output Path:</span>
                      <span
                        className="text-[11px] text-slate-300 truncate block"
                        title={transfer.exported_path || transfer.output_folder || "~/Downloads/Aeon"}
                      >
                        {transfer.exported_path || transfer.output_folder || "~/Downloads/Aeon"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "files" && (
          <div className="h-full flex flex-col">
            <div className="grid grid-cols-12 text-[10px] font-bold text-slate-500 uppercase pb-2 border-b border-slate-800">
              <div className="col-span-6">File Name</div>
              <div className="col-span-2 text-right">Size</div>
              <div className="col-span-2 text-right">Progress</div>
              <div className="col-span-2 text-right">Action</div>
            </div>
            <div className="space-y-1.5 mt-2 overflow-y-auto flex-1">
              {mediaFiles.length > 0 ? (
                mediaFiles.map((file) => {
                  const pct = file.size > 0 ? Math.min(100, (file.downloaded_bytes / file.size) * 100) : 0;
                  const canStream = file.is_video || file.is_audio;
                  return (
                    <div
                      key={file.file_index}
                      className="grid grid-cols-12 text-xs py-1.5 px-2 hover:bg-slate-900/40 rounded-lg items-center text-slate-300"
                    >
                      <div className="col-span-6 flex items-center gap-2 truncate">
                        {mediaFiles.length > 1 && (
                          <input
                            type="checkbox"
                            checked={file.included}
                            onChange={() => handleToggleFileSelection(file.file_index)}
                            className="accent-blue-500 cursor-pointer shrink-0"
                            title="Include / exclude this file from download"
                          />
                        )}
                        <FileText size={14} className="text-blue-400 shrink-0" />
                        <span className={`truncate ${!file.included ? "line-through text-slate-500" : ""}`} title={file.path}>
                          {file.name}
                        </span>
                      </div>
                      <div className="col-span-2 text-right font-mono text-slate-400">{formatBytes(file.size, 2)}</div>
                      <div className="col-span-2 text-right font-mono text-[11px] text-slate-300">
                        {pct.toFixed(0)}%
                      </div>
                      <div className="col-span-2 text-right flex justify-end">
                        {canStream ? (
                          <button
                            onClick={() => onStreamMedia?.(transfer, file)}
                            className="px-2 py-0.5 bg-blue-600/15 hover:bg-blue-600 text-blue-400 hover:text-white rounded text-[10px] font-semibold transition-colors cursor-pointer flex items-center gap-1"
                          >
                            <Play size={10} /> Stream
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-500">
                            {file.is_subtitle ? "Subtitle" : "Data"}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="grid grid-cols-12 text-xs py-2 px-2 hover:bg-slate-900/40 rounded-lg items-center text-slate-300">
                  <div className="col-span-6 flex items-center gap-2 truncate">
                    <FileText size={14} className="text-blue-400 shrink-0" />
                    <span className="truncate">{transfer.name}</span>
                  </div>
                  <div className="col-span-2 text-right font-mono text-slate-400">{formatBytes(transfer.size, 2)}</div>
                  <div className="col-span-2 text-right font-mono text-[11px] text-slate-300">
                    {transfer.progress.toFixed(0)}%
                  </div>
                  <div className="col-span-2 text-right flex justify-end">
                    <button
                      onClick={() => onStreamMedia?.(transfer)}
                      className="px-2 py-0.5 bg-blue-600/15 hover:bg-blue-600 text-blue-400 hover:text-white rounded text-[10px] font-semibold transition-colors cursor-pointer flex items-center gap-1"
                    >
                      <Play size={10} /> Stream
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "peers" && (
          <div className="h-full flex flex-col">
            <div className="grid grid-cols-12 text-[10px] font-bold text-slate-500 uppercase pb-2 border-b border-slate-800">
              <div className="col-span-4">Peer Endpoint</div>
              <div className="col-span-3">Client / Stack</div>
              <div className="col-span-2 text-right">Downloaded</div>
              <div className="col-span-1 text-right">Uploaded</div>
              <div className="col-span-2 text-right">Transport / State</div>
            </div>
            <div className="space-y-1.5 mt-2 overflow-y-auto flex-1 text-xs">
              {transfer.is_torrent ? (
                peers.length === 0 ? (
                  <div className="text-center text-slate-500 py-6 text-xs">
                    No active BitTorrent peers connected right now ({transfer.seeds} peers discovered in DHT/trackers).
                  </div>
                ) : (
                  peers.map((peer) => (
                    <div
                      key={peer.address}
                      className="grid grid-cols-12 py-1.5 px-2 hover:bg-slate-900/40 rounded-lg items-center text-slate-300 font-mono"
                    >
                      <div className="col-span-4 flex items-center gap-2 truncate">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            peer.state === "live" ? "bg-emerald-400" : "bg-amber-400"
                          }`}
                        />
                        <span className="truncate">{peer.address}</span>
                      </div>
                      <div className="col-span-3 text-slate-400 font-sans truncate">{peer.client_name}</div>
                      <div className="col-span-2 text-right text-emerald-400">{formatBytes(peer.fetched_bytes)}</div>
                      <div className="col-span-1 text-right text-blue-400">{formatBytes(peer.uploaded_bytes)}</div>
                      <div className="col-span-2 text-right text-[10px] text-slate-400 font-sans">
                        <span className="bg-slate-800 px-1.5 py-0.5 rounded text-slate-300 mr-1">{peer.conn_kind}</span>
                        <span>{peer.state}</span>
                      </div>
                    </div>
                  ))
                )
              ) : (
                <div className="grid grid-cols-12 py-1.5 px-2 hover:bg-slate-900/40 rounded-lg items-center text-slate-300 font-mono">
                  <div className="col-span-4 flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                    Iroh QUIC Direct / Relay
                  </div>
                  <div className="col-span-3 text-slate-400 font-sans">iroh-blobs / ALPN</div>
                  <div className="col-span-2 text-right text-emerald-400">{formatBytes(transfer.size)}</div>
                  <div className="col-span-1 text-right text-slate-400">-</div>
                  <div className="col-span-2 text-right text-[10px] text-slate-400 font-sans">
                    <span className="bg-slate-800 px-1.5 py-0.5 rounded text-slate-300">BLAKE3</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "community" && (
          <div className="h-full flex flex-col justify-between gap-2">
            <div className="space-y-2 overflow-y-auto flex-1 pr-1">
              {loadingReviews ? (
                <div className="flex items-center justify-center py-6 text-slate-400 gap-2 text-xs">
                  <Loader2 size={14} className="animate-spin text-blue-400" />
                  Querying signed Nostr reviews...
                </div>
              ) : reviews.length === 0 ? (
                <div className="text-center text-slate-500 py-5 text-xs">
                  No Web of Trust reviews published for this hash yet. Be the first to verify or report it.
                </div>
              ) : (
                reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="p-2.5 bg-slate-900/40 rounded-xl border border-slate-850 flex items-start gap-3"
                  >
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 border ${
                        rev.score >= 0
                          ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                          : "bg-red-500/10 border-red-500/20 text-red-400"
                      }`}
                    >
                      {rev.score >= 0 ? <ThumbsUp size={12} /> : <ThumbsDown size={12} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs text-slate-200 flex items-center gap-1.5 truncate">
                          {rev.author}
                          {rev.is_trusted && (
                            <span className="px-1.5 py-0.2 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded text-[9px] font-bold">
                              WoT
                            </span>
                          )}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono shrink-0">{rev.pubkey}</span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">{rev.comment}</p>
                    </div>
                  </div>
                ))
              )}
            </div>

            {showReviewInput ? (
              <form onSubmit={handleAddReview} className="pt-2 border-t border-slate-800 flex items-center gap-2">
                <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setReviewScore(1)}
                    className={`p-1 rounded cursor-pointer ${
                      reviewScore === 1 ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                    title="Verify / Upvote"
                  >
                    <ThumbsUp size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewScore(-1)}
                    className={`p-1 rounded cursor-pointer ${
                      reviewScore === -1 ? "bg-red-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                    title="Warn / Report Fake"
                  >
                    <ThumbsDown size={12} />
                  </button>
                </div>
                <input
                  type="text"
                  value={newReviewText}
                  onChange={(e) => setNewReviewText(e.target.value)}
                  placeholder="Write a signed Nostr Web of Trust review for this hash..."
                  className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={submittingReview || !newReviewText.trim()}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Send size={12} /> {submittingReview ? "Signing..." : "Publish"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowReviewInput(false)}
                  className="px-2 py-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <div className="flex items-center gap-2 text-emerald-400 font-semibold">
                  <ShieldCheck size={16} />
                  <span>
                    {reputationPct !== null
                      ? `Web of Trust Reputation: ${reputationPct}% positive (${reviews.length} signed)`
                      : "Web of Trust: No reviews yet (unrated hash)"}
                  </span>
                </div>
                <button
                  onClick={() => setShowReviewInput(true)}
                  className="px-3 py-1 bg-blue-600/10 text-blue-400 hover:bg-blue-600/20 border border-blue-500/20 rounded-lg transition-colors cursor-pointer text-xs font-semibold"
                >
                  Post Signed Nostr Review
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
