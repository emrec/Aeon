import { useState, useMemo } from "react";
import { X, HardDrive, Inbox, FileUp, FolderUp, Copy, Check, Info, Trash2, Globe, Film, FolderOpen } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { ShareResult, ToastKind, TransferItem } from "../types";
import { formatBytes } from "../utils/format";

interface ShareProps {
  transfers: TransferItem[];
  onRefresh: () => Promise<void> | void;
  onStreamMedia?: (item: TransferItem) => void;
  onNotify: (kind: ToastKind, text: string) => void;
}

export function Share({ transfers, onRefresh, onStreamMedia, onNotify }: ShareProps) {
  const shares = useMemo(
    () => transfers.filter((t) => !t.is_torrent && (t.status === "Seeding" || t.progress >= 100)),
    [transfers]
  );

  const [lastShare, setLastShare] = useState<ShareResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);

  const [publishChannel, setPublishChannel] = useState("Software");
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishSuccess, setPublishSuccess] = useState(false);

  const handleShare = async (command: "share_file" | "share_folder") => {
    setIsSharing(true);
    setErrorMsg(null);
    setPublishSuccess(false);
    try {
      const result = await invoke<ShareResult>(command);
      setLastShare(result);
      onNotify("success", `Seeding "${result.name}" via Iroh P2P`);
      await onRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== "Selection cancelled") {
        setErrorMsg(msg);
      }
    } finally {
      setIsSharing(false);
    }
  };

  const handlePublishToNostr = async () => {
    if (!lastShare) return;
    setIsPublishing(true);
    setPublishSuccess(false);
    setErrorMsg(null);
    try {
      await invoke("publish", {
        name: lastShare.name,
        size: lastShare.size,
        hash: lastShare.ticket,
        channel: publishChannel,
      });
      setPublishSuccess(true);
      onNotify("success", `Published "${lastShare.name}" to Nostr #${publishChannel.toLowerCase()}`);
    } catch (err) {
      setErrorMsg(`Failed to publish to Nostr relays: ${err}`);
    } finally {
      setIsPublishing(false);
    }
  };

  const handleRemoveShare = async (item: TransferItem) => {
    try {
      await invoke("remove_transfer", { id: item.hash, isTorrent: false, deleteFiles: false });
      onNotify("info", `Stopped seeding "${item.name}"`);
      await onRefresh();
    } catch (err) {
      onNotify("error", `Failed to remove share: ${err}`);
    }
  };

  const handleOpenFolder = async (item: TransferItem) => {
    try {
      await invoke("open_transfer_folder", {
        path: item.exported_path || item.output_folder || "",
      });
    } catch (err) {
      onNotify("error", `Failed to open folder: ${err}`);
    }
  };

  const copyToClipboard = (text: string, id: string | null = null) => {
    navigator.clipboard.writeText(text);
    onNotify("info", "Iroh BlobTicket copied to clipboard");
    if (id) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } else {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="p-8 h-full flex flex-col relative">
      <div className="mb-8 flex justify-between items-center z-10">
        <div>
          <h2 className="text-3xl font-extrabold tracking-tight text-white">Share Content</h2>
          <p className="text-[#94a3b8] mt-1 text-sm">
            Seed files & folders over Iroh QUIC and optionally index them on Nostr NIP-94
          </p>
        </div>
      </div>

      <div className="flex-1 flex flex-col gap-6 overflow-y-auto pr-1 z-10">
        {/* Sharing Options Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <button
            onClick={() => handleShare("share_file")}
            disabled={isSharing}
            className="flex items-start gap-4 p-5 rounded-2xl text-left bg-slate-900/40 hover:bg-slate-900/60 border border-slate-800 hover:border-blue-500/30 transition-all duration-200 cursor-pointer group disabled:opacity-50"
          >
            <div className="w-12 h-12 rounded-xl bg-blue-600/10 text-blue-400 flex items-center justify-center border border-blue-500/20 group-hover:bg-blue-600/20 transition-all duration-200 shadow-lg shadow-blue-500/5 shrink-0">
              <FileUp size={24} />
            </div>
            <div>
              <h3 className="font-semibold text-slate-200 group-hover:text-blue-400 transition-colors">
                {isSharing ? "Importing..." : "Share a File"}
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">
                Import any file into the persistent Iroh blob store and generate a verifiable P2P ticket.
              </p>
            </div>
          </button>

          <button
            onClick={() => handleShare("share_folder")}
            disabled={isSharing}
            className="flex items-start gap-4 p-5 rounded-2xl text-left bg-slate-900/40 hover:bg-slate-900/60 border border-slate-800 hover:border-indigo-500/30 transition-all duration-200 cursor-pointer group disabled:opacity-50"
          >
            <div className="w-12 h-12 rounded-xl bg-indigo-600/10 text-indigo-400 flex items-center justify-center border border-indigo-500/20 group-hover:bg-indigo-600/20 transition-all duration-200 shadow-lg shadow-indigo-500/5 shrink-0">
              <FolderUp size={24} />
            </div>
            <div>
              <h3 className="font-semibold text-slate-200 group-hover:text-indigo-400 transition-colors">
                {isSharing ? "Importing..." : "Share a Folder"}
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">
                Import a directory tree as an Iroh collection (HashSeq) with recursive size calculation.
              </p>
            </div>
          </button>
        </div>

        {/* Error notification */}
        {errorMsg && (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex gap-3 text-red-400 text-xs">
            <Info size={16} className="shrink-0" />
            <div>
              <p className="font-bold">Notice</p>
              <p className="mt-0.5 text-red-300/80">{errorMsg}</p>
            </div>
          </div>
        )}

        {/* Newly generated ticket & Nostr publishing */}
        {lastShare && (
          <div className="p-6 rounded-2xl bg-gradient-to-br from-blue-950/20 to-indigo-950/20 border border-blue-500/20 shadow-xl flex flex-col relative overflow-hidden">
            <button
              onClick={() => setLastShare(null)}
              className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-900/60 transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
            <div className="flex items-center gap-3 mb-2">
              <div className="w-7 h-7 rounded-full bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 font-bold text-sm">
                ✓
              </div>
              <h3 className="font-bold text-slate-200 text-sm">
                Seeding Live: {lastShare.name} ({formatBytes(lastShare.size)})
              </h3>
            </div>
            <p className="text-xs text-slate-400 max-w-xl mb-4 leading-relaxed">
              Your Iroh QUIC accept loop is active. Send this ticket directly to peers or index it globally via Nostr NIP-94.
            </p>

            <div className="flex gap-2 mb-6">
              <input
                type="text"
                readOnly
                value={lastShare.ticket}
                className="flex-1 bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-3 text-xs text-slate-300 focus:outline-none select-all font-mono"
              />
              <button
                onClick={() => copyToClipboard(lastShare.ticket)}
                className="px-4 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer glow-blue shrink-0"
              >
                {copied ? <Check size={16} /> : <Copy size={16} />}
                {copied ? "Copied!" : "Copy Ticket"}
              </button>
            </div>

            <div className="p-4 rounded-xl bg-slate-950/40 border border-slate-800/80 flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Globe className="text-blue-400 shrink-0" size={20} />
                <div>
                  <h4 className="text-xs font-bold text-slate-200">Decentralized Search Catalog</h4>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Publish NIP-94 File Metadata event to connected Nostr relays
                  </p>
                </div>
              </div>

              <div className="flex gap-3 items-center w-full md:w-auto shrink-0">
                <select
                  value={publishChannel}
                  onChange={(e) => {
                    setPublishChannel(e.target.value);
                    setPublishSuccess(false);
                  }}
                  className="bg-slate-900 border border-slate-800 text-xs text-slate-300 rounded-xl px-3 py-2 focus:outline-none"
                >
                  <option value="General">#general</option>
                  <option value="Software">#software</option>
                  <option value="Media">#media</option>
                  <option value="Gaming">#gaming</option>
                  <option value="Documents">#documents</option>
                </select>

                <button
                  onClick={handlePublishToNostr}
                  disabled={isPublishing || publishSuccess}
                  className={`px-4 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                    publishSuccess
                      ? "bg-emerald-600/15 text-emerald-400 border border-emerald-500/20"
                      : "bg-blue-600 hover:bg-blue-500 text-white glow-blue"
                  }`}
                >
                  {isPublishing ? "Publishing..." : publishSuccess ? "✓ Published!" : "Publish to Nostr"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Shared Files List */}
        <div className="flex-1 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-slate-800/60 pb-3">
            <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
              Currently Shared & Seeding ({shares.length})
            </h3>
          </div>

          {shares.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-12 glass-panel rounded-2xl border border-slate-800/40">
              <div className="w-12 h-12 rounded-full bg-slate-900/60 flex items-center justify-center border border-slate-800 mb-3 text-slate-400">
                <Inbox size={20} />
              </div>
              <h3 className="text-sm font-semibold text-slate-200">Not sharing anything yet</h3>
              <p className="text-xs text-slate-500 max-w-xs mt-1">
                Select a file or folder above to start seeding it directly over Iroh QUIC.
              </p>
            </div>
          ) : (
            shares.map((s) => (
              <div
                key={s.hash}
                className="glass-card p-5 rounded-2xl shadow-lg border border-slate-800/60 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-blue-600/10 text-blue-400 flex items-center justify-center border border-blue-500/20 shadow-lg shadow-blue-500/5 shrink-0">
                    <FileUp size={24} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-slate-200 truncate max-w-md">{s.name}</h3>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-[#94a3b8] mt-1">
                      <span className="flex items-center gap-1">
                        <HardDrive size={14} /> {formatBytes(s.size)}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-emerald-400 bg-emerald-500/5 px-2 py-0.5 rounded border border-emerald-500/15">
                        Iroh Seeding
                      </span>
                      <span
                        className="text-[10px] text-slate-500 font-mono select-all truncate max-w-[180px]"
                        title={s.ticket || s.hash}
                      >
                        {s.ticket ? `Ticket: ${s.ticket}` : `Hash: ${s.hash}`}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onStreamMedia && (
                    <button
                      onClick={() => onStreamMedia(s)}
                      title="Stream Locally"
                      className="p-2 text-blue-400 hover:bg-blue-600/20 hover:text-white rounded-lg transition-colors cursor-pointer"
                    >
                      <Film size={17} />
                    </button>
                  )}
                  <button
                    onClick={() => handleOpenFolder(s)}
                    title="Open Folder"
                    className="p-2 text-slate-400 hover:bg-slate-800/60 hover:text-amber-300 rounded-lg transition-colors cursor-pointer"
                  >
                    <FolderOpen size={17} />
                  </button>
                  <button
                    onClick={() => copyToClipboard(s.ticket || s.hash, s.hash)}
                    title={s.ticket ? "Copy Shareable BlobTicket" : "Copy Hash"}
                    className="p-2 text-slate-400 hover:bg-slate-800/60 hover:text-white rounded-lg transition-colors cursor-pointer"
                  >
                    {copiedId === s.hash ? <Check size={17} className="text-emerald-400" /> : <Copy size={17} />}
                  </button>
                  <button
                    onClick={() => handleRemoveShare(s)}
                    title="Remove from Share"
                    className="p-2 text-slate-400 hover:bg-red-500/10 hover:text-red-400 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
