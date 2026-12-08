import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import "./App.css";
import { Search } from "./components/Search";
import { Share } from "./components/Share";
import { TrustManager } from "./components/TrustManager";
import { TransfersView } from "./components/TransfersView";
import { BottomInspector } from "./components/BottomInspector";
import { ChannelFeedView } from "./components/ChannelFeedView";
import { AddTransferModal } from "./components/AddTransferModal";
import { MediaPlayer } from "./components/MediaPlayer";
import { ToastContainer } from "./components/ToastContainer";
import {
  Search as SearchIcon,
  ShieldCheck,
  Share2,
  Plus,
  Hash,
  HardDrive,
  Layers,
  ArrowDown,
  ArrowUp,
  FileCode2,
  PauseCircle,
  UploadCloud,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { formatAggregateSpeed } from "./utils/format";
import {
  MediaFile,
  MediaStreamSource,
  NetworkStatus,
  ToastKind,
  ToastMessage,
  TransferItem,
} from "./types";

const AUDIO_EXTENSIONS = [".mp3", ".flac", ".wav", ".ogg", ".m4a", ".aac", ".opus"];

function isAudioFilename(name: string): boolean {
  const lower = name.toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function App() {
  const [activeView, setActiveView] = useState("transfers-all");
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [networkStatus, setNetworkStatus] = useState<NetworkStatus | null>(null);
  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [activeMedia, setActiveMedia] = useState<MediaStreamSource | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastIdRef = useRef(1);

  const notify = useCallback((kind: ToastKind, text: string) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const selectedTransfer = useMemo(
    () => transfers.find((t) => t.id === selectedTransferId) || null,
    [transfers, selectedTransferId]
  );

  const fetchTransfers = useCallback(async () => {
    try {
      const data = await invoke<TransferItem[]>("get_all_transfers");
      setTransfers(data);
    } catch {
      // Running outside Tauri WebView (e.g. plain browser Vite preview)
    }
  }, []);

  const fetchNetworkStatus = useCallback(async () => {
    try {
      const status = await invoke<NetworkStatus>("get_network_status");
      setNetworkStatus(status);
    } catch {
      // Plain browser preview fallback
    }
  }, []);

  useEffect(() => {
    fetchTransfers();
    fetchNetworkStatus();
    const transferTimer = setInterval(fetchTransfers, 1500);
    const networkTimer = setInterval(fetchNetworkStatus, 5000);
    return () => {
      clearInterval(transferTimer);
      clearInterval(networkTimer);
    };
  }, [fetchTransfers, fetchNetworkStatus]);

  // Native Tauri v2 OS file drag-and-drop listener (works reliably on Windows WebView2 / macOS / Linux)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    const setupNativeDrop = async () => {
      try {
        const fn = await getCurrentWebview().onDragDropEvent(async (event) => {
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setIsDraggingOver(true);
          } else if (payload.type === "leave") {
            setIsDraggingOver(false);
          } else if (payload.type === "drop") {
            setIsDraggingOver(false);
            const torrentPaths = payload.paths.filter((p) => p.toLowerCase().endsWith(".torrent"));
            if (torrentPaths.length === 0) {
              notify("info", "Drop a .torrent file to start a BitTorrent download");
              return;
            }
            for (const path of torrentPaths) {
              try {
                await invoke("add_torrent_from_path", { path, outputFolder: null });
                notify("success", "Added dropped .torrent to download queue");
                setActiveView("transfers-all");
                fetchTransfers();
              } catch (err) {
                notify("error", `Failed to add .torrent: ${err}`);
              }
            }
          }
        });
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      } catch {
        // Plain browser environment (non-Tauri)
      }
    };

    setupNativeDrop();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [fetchTransfers, notify]);

  const stats = useMemo(() => {
    let downBytes = 0;
    let upBytes = 0;
    let activePeers = 0;
    for (const t of transfers) {
      downBytes += t.down_speed_bytes || 0;
      upBytes += t.up_speed_bytes || 0;
      activePeers += t.peers || 0;
    }

    return {
      all: transfers.length,
      downloading: transfers.filter((t) => {
        const s = t.status.toLowerCase();
        return s.includes("down") || s.includes("init");
      }).length,
      seeding: transfers.filter((t) => {
        const s = t.status.toLowerCase();
        return s.includes("seed") || (t.progress >= 100 && !s.includes("pause"));
      }).length,
      completed: transfers.filter((t) => t.progress >= 100).length,
      paused: transfers.filter((t) => t.status.toLowerCase().includes("pause")).length,
      downSpeedFormatted: formatAggregateSpeed(downBytes),
      upSpeedFormatted: formatAggregateSpeed(upBytes),
      peerCount: activePeers,
    };
  }, [transfers]);

  const handlePickTorrent = async () => {
    try {
      await invoke("add_torrent_file", { outputFolder: null });
      notify("success", ".torrent file added to queue");
      setActiveView("transfers-all");
      fetchTransfers();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== "Selection cancelled") {
        notify("error", `Failed to open .torrent: ${msg}`);
      }
    }
  };

  // Resolve real HTTP streaming URL + WebVTT subtitles for BitTorrent or Iroh items
  const handleStreamTransfer = useCallback(
    async (item: TransferItem, explicitFile?: MediaFile) => {
      let baseUrl = networkStatus?.stream_base_url;
      if (!baseUrl) {
        try {
          const fresh = await invoke<NetworkStatus>("get_network_status");
          setNetworkStatus(fresh);
          baseUrl = fresh.stream_base_url;
        } catch {
          notify("error", "Streaming server is only available inside the Aeon desktop app");
          return;
        }
      }

      if (item.is_torrent) {
        try {
          const files = await invoke<MediaFile[]>("get_media_files", { id: item.id });
          const target =
            explicitFile ||
            files.find((f) => f.is_video) ||
            files.find((f) => f.is_audio) ||
            files[0];

          if (!target) {
            notify("info", "Waiting for torrent metadata before streaming can begin");
            return;
          }

          const subtitles = files
            .filter((f) => f.is_subtitle)
            .map((sub) => ({
              label: sub.name,
              src: `${baseUrl}/subtitle/torrent/${encodeURIComponent(item.id)}/${sub.file_index}`,
            }));

          setActiveMedia({
            id: `${item.id}-${target.file_index}`,
            title: target.name,
            protocol: "BitTorrent",
            url: `${baseUrl}/stream/torrent/${encodeURIComponent(item.id)}/${target.file_index}`,
            isAudio: target.is_audio || isAudioFilename(target.name),
            subtitles,
          });
        } catch (err) {
          notify("error", `Could not initialize torrent stream: ${err}`);
        }
      } else {
        setActiveMedia({
          id: item.hash,
          title: item.name,
          protocol: "Iroh",
          url: `${baseUrl}/stream/iroh/${encodeURIComponent(item.hash)}`,
          isAudio: isAudioFilename(item.name),
          subtitles: [],
        });
      }
    },
    [networkStatus, notify]
  );

  // Browser HTML5 drag-drop fallback (when running in plain Vite dev browser)
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDraggingOver) setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);

    const files = Array.from(e.dataTransfer.files);
    for (const file of files) {
      if (file.name.toLowerCase().endsWith(".torrent")) {
        try {
          const buf = await file.arrayBuffer();
          const bytes = Array.from(new Uint8Array(buf));
          await invoke("add_torrent_bytes_cmd", { bytes, outputFolder: null });
          notify("success", `Added "${file.name}" to download queue`);
          setActiveView("transfers-all");
          fetchTransfers();
        } catch (err) {
          notify("error", `Failed to import "${file.name}": ${err}`);
        }
      }
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="flex h-screen bg-[#090d16] text-[#f8fafc] overflow-hidden font-sans select-none relative"
    >
      {/* Global Toasts */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {/* Drag & Drop Overlay */}
      {isDraggingOver && (
        <div className="fixed inset-4 z-50 rounded-3xl bg-blue-950/80 border-2 border-dashed border-blue-400 backdrop-blur-md flex flex-col items-center justify-center pointer-events-none">
          <UploadCloud size={48} className="text-blue-400 animate-bounce mb-3" />
          <h3 className="text-lg font-bold text-white">Drop .torrent file anywhere to start downloading</h3>
          <p className="text-xs text-blue-200 mt-1">BitTorrent v1/v2 swarm will initialize automatically</p>
        </div>
      )}

      {/* Decorative ambient background glows */}
      <div className="absolute top-[-20%] left-[-10%] w-[500px] h-[500px] rounded-full bg-blue-900/10 blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[600px] h-[600px] rounded-full bg-indigo-900/10 blur-[150px] pointer-events-none" />

      {/* Left Navigation Sidebar */}
      <aside className="w-64 glass-panel flex flex-col z-10 border-r border-[#1e293b]/50 shrink-0">
        {/* Logo / Header */}
        <div className="flex items-center gap-3 px-5 py-5 border-b border-[#1e293b]/50">
          <div className="w-9 h-9 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/20 glow-blue shrink-0">
            <span className="text-white font-black text-lg leading-none">A</span>
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-black tracking-wider bg-gradient-to-r from-white via-slate-100 to-slate-400 bg-clip-text text-transparent truncate">
              AEON
            </h1>
            <span className="text-[10px] text-blue-400 font-bold tracking-widest uppercase">Buzz + Torrent Swarm</span>
          </div>
        </div>

        {/* Quick Add Link Action */}
        <div className="p-3">
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="w-full py-2.5 px-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20 glow-blue transition-all cursor-pointer"
          >
            <Plus size={16} />
            <span>Add Download / Link</span>
          </button>
        </div>

        {/* Navigation Sections */}
        <div className="flex-1 overflow-y-auto px-3 space-y-5 pb-4">
          {/* Transfer Swarm Status Filters */}
          <div>
            <div className="px-2 mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Transfers & Swarms
            </div>
            <div className="space-y-1">
              <button
                onClick={() => setActiveView("transfers-all")}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "transfers-all"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <HardDrive size={15} /> All Transfers
                </div>
                <span className="px-1.5 py-0.5 bg-slate-800 text-slate-400 rounded text-[10px] font-mono">
                  {stats.all}
                </span>
              </button>

              <button
                onClick={() => setActiveView("transfers-downloading")}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "transfers-downloading"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <ArrowDown size={15} className="text-emerald-400" /> Downloading
                </div>
                <span className="px-1.5 py-0.5 bg-slate-800 text-slate-400 rounded text-[10px] font-mono">
                  {stats.downloading}
                </span>
              </button>

              <button
                onClick={() => setActiveView("transfers-seeding")}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "transfers-seeding"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <ArrowUp size={15} className="text-blue-400" /> Seeding
                </div>
                <span className="px-1.5 py-0.5 bg-slate-800 text-slate-400 rounded text-[10px] font-mono">
                  {stats.seeding}
                </span>
              </button>

              <button
                onClick={() => setActiveView("transfers-completed")}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "transfers-completed"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Layers size={15} /> Completed
                </div>
                <span className="px-1.5 py-0.5 bg-slate-800 text-slate-400 rounded text-[10px] font-mono">
                  {stats.completed}
                </span>
              </button>

              <button
                onClick={() => setActiveView("transfers-paused")}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "transfers-paused"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <PauseCircle size={15} className="text-amber-400" /> Paused
                </div>
                <span className="px-1.5 py-0.5 bg-slate-800 text-slate-400 rounded text-[10px] font-mono">
                  {stats.paused}
                </span>
              </button>
            </div>
          </div>

          {/* Buzz Channels Category Section */}
          <div>
            <div className="px-2 mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Buzz Channels (Nostr)
            </div>
            <div className="space-y-1">
              {["General", "Software", "Media", "Gaming", "Documents"].map((ch) => {
                const key = `channel-${ch.toLowerCase()}`;
                const isSelected = activeView === key;
                return (
                  <button
                    key={ch}
                    onClick={() => setActiveView(key)}
                    className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                        : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                    }`}
                  >
                    <Hash size={14} className={isSelected ? "text-blue-400" : "text-slate-500"} />
                    <span>#{ch.toLowerCase()}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Discovery & Settings */}
          <div>
            <div className="px-2 mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Network & WoT
            </div>
            <div className="space-y-1">
              <button
                onClick={() => setActiveView("search")}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "search"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <SearchIcon size={15} /> Global Discover
              </button>

              <button
                onClick={() => setActiveView("share")}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "share"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <Share2 size={15} /> Share Content
              </button>

              <button
                onClick={() => setActiveView("trust")}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeView === "trust"
                    ? "bg-blue-600/15 text-blue-400 font-semibold border border-blue-500/20"
                    : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
                }`}
              >
                <ShieldCheck size={15} /> Web of Trust
              </button>
            </div>
          </div>
        </div>

        {/* Real Live Network & Speeds Bottom Panel */}
        <div className="p-3 border-t border-[#1e293b]/50 bg-slate-950/40">
          <div className="glass-panel p-3 rounded-xl border border-slate-850 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    networkStatus && networkStatus.connected_relays > 0
                      ? "bg-emerald-500 animate-pulse"
                      : "bg-amber-500"
                  }`}
                />
                <span className="text-[11px] font-semibold text-slate-200">
                  {networkStatus
                    ? `${networkStatus.connected_relays}/${networkStatus.total_relays} Relays`
                    : "Local Preview"}
                </span>
              </div>
              <span className="text-[10px] text-slate-400 font-mono">{stats.peerCount} peers</span>
            </div>
            <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-800/60 font-mono">
              <span className="text-emerald-400 flex items-center gap-1" title="Total Live Download Speed">
                <ArrowDown size={11} /> {stats.downSpeedFormatted}
              </span>
              <span className="text-blue-400 flex items-center gap-1" title="Total Live Upload Speed">
                <ArrowUp size={11} /> {stats.upSpeedFormatted}
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0 z-10 relative">
        {/* Top Action Toolbar */}
        <header className="h-14 px-6 border-b border-slate-850/80 bg-slate-900/40 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsAddModalOpen(true)}
              className="px-3.5 py-1.5 bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-blue-400 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer"
            >
              <Plus size={14} /> Add Magnet / Ticket
            </button>

            <button
              onClick={handlePickTorrent}
              className="px-3.5 py-1.5 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer"
            >
              <FileCode2 size={14} className="text-amber-400" /> Open .torrent
            </button>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-400">
            <div className="flex items-center gap-2 px-3 py-1 bg-slate-950/60 rounded-lg border border-slate-800">
              <span className="text-[11px] text-slate-500 font-bold uppercase">Stack:</span>
              <span className="text-amber-400 font-semibold text-[11px]">BitTorrent TCP/uTP</span>
              <span className="text-slate-600">•</span>
              <span className="text-blue-400 font-semibold text-[11px]">Iroh QUIC</span>
              <span className="text-slate-600">•</span>
              <span className="text-purple-400 font-semibold text-[11px]">Nostr NIP-94</span>
            </div>
          </div>
        </header>

        {/* View Routing */}
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
          {activeView.startsWith("transfers-") && (
            <div className="flex-1 flex flex-col min-h-0">
              <TransfersView
                transfers={transfers}
                selectedTransfer={selectedTransfer}
                onSelectTransfer={(t) => setSelectedTransferId(t ? t.id : null)}
                onStreamMedia={(item) => handleStreamTransfer(item)}
                statusFilter={activeView.replace("transfers-", "")}
                onRefresh={fetchTransfers}
                onNotify={notify}
              />
              {selectedTransfer && (
                <BottomInspector
                  transfer={selectedTransfer}
                  onClose={() => setSelectedTransferId(null)}
                  onStreamMedia={(transfer, file) => handleStreamTransfer(transfer, file)}
                  onNotify={notify}
                />
              )}
            </div>
          )}

          {activeView.startsWith("channel-") && (
            <ChannelFeedView
              channel={activeView.replace("channel-", "")}
              onDownloadStarted={() => {
                setActiveView("transfers-all");
                fetchTransfers();
              }}
              onNotify={notify}
            />
          )}

          {activeView === "search" && (
            <Search
              onDownloadStarted={() => {
                setActiveView("transfers-all");
                fetchTransfers();
              }}
              onNotify={notify}
            />
          )}

          {activeView === "share" && (
            <Share
              transfers={transfers}
              onRefresh={fetchTransfers}
              onStreamMedia={(item) => handleStreamTransfer(item)}
              onNotify={notify}
            />
          )}

          {activeView === "trust" && (
            <TrustManager networkStatus={networkStatus} onNotify={notify} />
          )}
        </main>
      </div>

      {/* Add Transfer Modal */}
      <AddTransferModal
        isOpen={isAddModalOpen}
        defaultFolder={networkStatus?.default_download_dir}
        onClose={() => setIsAddModalOpen(false)}
        onSuccess={() => {
          setActiveView("transfers-all");
          fetchTransfers();
        }}
        onNotify={notify}
      />

      {/* Floating Picture-in-Picture & Modal Media Player */}
      <MediaPlayer media={activeMedia} onClose={() => setActiveMedia(null)} />
    </div>
  );
}

export default App;
