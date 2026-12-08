import { useState, useEffect } from "react";
import { X, Link2, Folder, DownloadCloud, FileCode2, Globe } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { ToastKind } from "../types";

interface AddTransferModalProps {
  isOpen: boolean;
  defaultFolder?: string;
  onClose: () => void;
  onSuccess: () => void;
  onNotify: (kind: ToastKind, text: string) => void;
}

export function AddTransferModal({
  isOpen,
  defaultFolder,
  onClose,
  onSuccess,
  onNotify,
}: AddTransferModalProps) {
  const [inputUrl, setInputUrl] = useState("");
  const [selectedChannel, setSelectedChannel] = useState("Software");
  const [announceToNostr, setAnnounceToNostr] = useState(false);
  const [customFolder, setCustomFolder] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleChooseFolder = async () => {
    try {
      const chosen = await invoke<string | null>("pick_download_folder");
      if (chosen) {
        setCustomFolder(chosen);
      }
    } catch (err) {
      setErrorMsg(`Failed to select folder: ${err}`);
    }
  };

  const handleAddMagnetOrTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = inputUrl.trim();
    if (!val) return;

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const isHexInfohash = val.length === 40 && /^[0-9a-fA-F]+$/.test(val);
      if (val.startsWith("magnet:?") || isHexInfohash) {
        await invoke("add_torrent_magnet", { magnet: val, outputFolder: customFolder });
      } else {
        await invoke("download", { hash: val, outputFolder: customFolder, displayName: null });
      }

      if (announceToNostr) {
        const displayNameMatch = val.match(/[?&]dn=([^&]+)/i);
        const name = displayNameMatch
          ? decodeURIComponent(displayNameMatch[1].replace(/\+/g, " "))
          : val.startsWith("magnet:?")
          ? "Community Torrent"
          : "Iroh P2P Share";
        try {
          await invoke("publish", {
            name,
            size: 0,
            hash: val,
            channel: selectedChannel,
          });
          onNotify("success", `Download started & announced to #${selectedChannel.toLowerCase()}`);
        } catch (pubErr) {
          onNotify("info", `Download started (Nostr announce failed: ${pubErr})`);
        }
      } else {
        onNotify("success", "Transfer added to swarm queue");
      }

      setInputUrl("");
      setAnnounceToNostr(false);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePickTorrentFile = async () => {
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await invoke("add_torrent_file", { outputFolder: customFolder });
      onNotify("success", ".torrent file added to download queue");
      onSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== "Selection cancelled") {
        setErrorMsg(msg || "Failed to add .torrent file");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-card w-full max-w-lg p-6 rounded-2xl border border-slate-800 shadow-2xl relative"
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-900/60 transition-colors cursor-pointer"
        >
          <X size={18} />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-400 flex items-center justify-center border border-blue-500/20 shadow-lg shadow-blue-500/10">
            <DownloadCloud size={22} />
          </div>
          <div>
            <h3 className="text-lg font-bold text-white">Add Download or Torrent</h3>
            <p className="text-xs text-slate-400">
              Paste a Magnet URI, 40-char InfoHash, Iroh BlobTicket, or open a .torrent file
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 mb-4 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleAddMagnetOrTicket} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
              Magnet Link / InfoHash / Iroh BlobTicket
            </label>
            <div className="relative">
              <input
                type="text"
                required
                placeholder="magnet:?xt=urn:btih:... or blobaa..."
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                className="w-full bg-slate-950/80 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 font-mono"
              />
              <Link2 size={16} className="absolute left-3 top-3.5 text-slate-500" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Nostr Channel
              </label>
              <select
                value={selectedChannel}
                onChange={(e) => setSelectedChannel(e.target.value)}
                className="w-full bg-slate-950/80 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-200 focus:outline-none"
              >
                <option value="General">#general</option>
                <option value="Software">#software</option>
                <option value="Media">#media</option>
                <option value="Gaming">#gaming</option>
                <option value="Documents">#documents</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Save Directory (Click to Change)
              </label>
              <button
                type="button"
                onClick={handleChooseFolder}
                title={customFolder || defaultFolder || "Downloads/Aeon"}
                className="w-full px-3 py-2.5 bg-slate-900/50 hover:bg-slate-800/70 border border-slate-800 hover:border-blue-500/40 rounded-xl text-xs text-slate-300 flex items-center gap-2 truncate cursor-pointer transition-colors"
              >
                <Folder size={14} className="text-blue-400 shrink-0" />
                <span className="truncate">{customFolder || defaultFolder || "Downloads/Aeon"}</span>
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-900/50 border border-slate-800 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={announceToNostr}
              onChange={(e) => setAnnounceToNostr(e.target.checked)}
              className="accent-blue-500 cursor-pointer"
            />
            <Globe size={13} className="text-blue-400 shrink-0" />
            <span>Also index this link publicly on Nostr #{selectedChannel.toLowerCase()} (NIP-94)</span>
          </label>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={isSubmitting || !inputUrl.trim()}
              className="flex-1 py-3 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl text-xs font-semibold transition-all cursor-pointer glow-blue flex items-center justify-center gap-2"
            >
              <DownloadCloud size={16} />
              {isSubmitting ? "Starting..." : "Start Download"}
            </button>

            <button
              type="button"
              onClick={handlePickTorrentFile}
              disabled={isSubmitting}
              className="px-4 py-3 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-2"
            >
              <FileCode2 size={16} className="text-amber-400" />
              Open .torrent
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
