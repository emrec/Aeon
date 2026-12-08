import { useState, useEffect, useMemo, useCallback } from "react";
import { Search as SearchIcon, File as FileIcon, Loader2, ShieldCheck, ShieldX, Download } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { formatBytes } from "../utils/format";
import { FileMetadata, ToastKind } from "../types";

interface SearchProps {
  onDownloadStarted: () => void;
  onNotify: (kind: ToastKind, text: string) => void;
}

export function Search({ onDownloadStarted, onNotify }: SearchProps) {
  const [query, setQuery] = useState("");
  const [rawResults, setRawResults] = useState<FileMetadata[]>([]);
  const [activeChannel, setActiveChannel] = useState("Software");
  const [loading, setLoading] = useState(false);

  const fetchResults = useCallback(async () => {
    setLoading(true);
    try {
      const res = await invoke<FileMetadata[]>("query", { channel: activeChannel });
      setRawResults(res || []);
    } catch (err) {
      onNotify("error", `Nostr query failed: ${err}`);
      setRawResults([]);
    } finally {
      setLoading(false);
    }
  }, [activeChannel, onNotify]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rawResults;
    return rawResults.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.hash.toLowerCase().includes(q) ||
        (item.author_alias && item.author_alias.toLowerCase().includes(q))
    );
  }, [rawResults, query]);

  useEffect(() => {
    fetchResults();
  }, [fetchResults]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchResults();
  };

  const handleDownload = async (file: FileMetadata) => {
    try {
      await invoke("download", {
        hash: file.hash,
        outputFolder: null,
        displayName: file.name,
      });
      onNotify("success", `Started downloading "${file.name}"`);
      onDownloadStarted();
    } catch (err) {
      onNotify("error", `Error starting download: ${err}`);
    }
  };

  const handleBlockAuthor = async (file: FileMetadata) => {
    if (!file.pubkey_hex) return;
    try {
      await invoke("block_trust_node", {
        pubkey: file.pubkey_hex,
        alias: file.author_alias || file.pubkey,
        reason: `Blocked from #${activeChannel.toLowerCase()} search results`,
      });
      setRawResults((prev) => prev.filter((item) => item.pubkey_hex !== file.pubkey_hex));
      onNotify("info", `Blocked author ${file.pubkey} in Web of Trust`);
    } catch (err) {
      onNotify("error", `Failed to block author: ${err}`);
    }
  };

  const channels = ["General", "Software", "Media", "Gaming", "Documents"];

  return (
    <div className="p-8 h-full flex flex-col relative">
      <div className="mb-8 flex justify-between items-center z-10">
        <div>
          <h2 className="text-3xl font-extrabold tracking-tight text-white">Discover</h2>
          <p className="text-[#94a3b8] mt-1 text-sm">
            Decentralized NIP-94 file index synced via Nostr relays & filtered by your Web of Trust
          </p>
        </div>
      </div>

      {/* Channel Switcher Tabs */}
      <div className="flex gap-2 mb-6 z-10 flex-wrap">
        {channels.map((ch) => (
          <button
            key={ch}
            onClick={() => setActiveChannel(ch)}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer border ${
              activeChannel === ch
                ? "bg-blue-600 text-white border-blue-500 glow-blue"
                : "bg-slate-900/50 text-slate-400 border-slate-800 hover:text-slate-200"
            }`}
          >
            #{ch.toLowerCase()}
          </button>
        ))}
      </div>

      <form onSubmit={handleSearchSubmit} className="relative mb-8 z-10">
        <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
          <SearchIcon className="h-5 w-5 text-slate-500" />
        </div>
        <input
          type="text"
          className="block w-full pl-12 pr-32 py-4 bg-slate-900/40 border border-slate-800 rounded-2xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 text-base transition-all backdrop-blur-sm"
          placeholder={`Filter or refresh #${activeChannel.toLowerCase()}...`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="submit"
          disabled={loading}
          className="absolute inset-y-2 right-2 px-6 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-xl transition-all cursor-pointer glow-blue flex items-center gap-2"
        >
          {loading && <Loader2 size={16} className="animate-spin" />}
          Refresh
        </button>
      </form>

      <div className="flex-1 glass-panel rounded-2xl overflow-hidden flex flex-col z-10">
        <div className="grid grid-cols-12 gap-4 p-4 border-b border-slate-850/60 bg-slate-900/30 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
          <div className="col-span-6">Resource & Publisher</div>
          <div className="col-span-2 text-right">Size</div>
          <div className="col-span-2 text-right">Protocol</div>
          <div className="col-span-2 text-right">Action</div>
        </div>

        <div className="overflow-y-auto p-3 space-y-2 flex-1">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-8">
              <Loader2 size={32} className="text-blue-500 animate-spin mb-3" />
              <h3 className="text-sm font-semibold text-slate-200">Querying Nostr Relays...</h3>
              <p className="text-xs text-slate-500 max-w-xs mt-1">
                Fetching NIP-94 events from connected relays...
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-8">
              <div className="w-12 h-12 rounded-full bg-slate-900/60 flex items-center justify-center border border-slate-800 mb-3 text-slate-400">
                <SearchIcon size={20} />
              </div>
              <h3 className="text-sm font-semibold text-slate-200">No index matches found</h3>
              <p className="text-xs text-slate-500 max-w-xs mt-1">
                Publish a file from Share Content or announce a magnet link under "#{activeChannel.toLowerCase()}".
              </p>
            </div>
          ) : (
            results.map((file, idx) => {
              const isMagnet = file.hash.startsWith("magnet:?");
              return (
                <div
                  key={`${file.hash}-${idx}`}
                  className="grid grid-cols-12 gap-4 p-4 glass-card rounded-xl items-center group"
                >
                  <div className="col-span-6 flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-blue-600/10 text-blue-400 flex items-center justify-center border border-blue-500/20 shrink-0">
                      <FileIcon size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3
                          className="text-sm font-semibold text-slate-200 group-hover:text-blue-400 transition-colors truncate max-w-lg"
                          title={file.name}
                        >
                          {file.name}
                        </h3>
                        {file.is_trusted && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9px] font-bold uppercase shrink-0">
                            <ShieldCheck size={10} /> WoT Verified
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-500 mt-1.5 flex-wrap">
                        <span className="bg-slate-900/50 px-2 py-0.5 rounded-md border border-slate-800 text-[10px] uppercase font-bold text-slate-400">
                          {file.author_alias || file.pubkey}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono truncate max-w-[180px]" title={file.hash}>
                          {file.hash}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="col-span-2 text-right text-sm font-medium text-slate-300 font-mono">
                    {file.size > 0 ? formatBytes(file.size) : "Swarm"}
                  </div>
                  <div className="col-span-2 text-right text-xs">
                    <span
                      className={`px-2 py-1 rounded-lg border font-semibold ${
                        isMagnet
                          ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                          : "bg-blue-500/10 text-blue-400 border-blue-500/20"
                      }`}
                    >
                      {isMagnet ? "BitTorrent" : "Iroh Blob"}
                    </span>
                  </div>
                  <div className="col-span-2 text-right flex items-center justify-end gap-1.5">
                    {!file.is_trusted && file.pubkey_hex && (
                      <button
                        onClick={() => handleBlockAuthor(file)}
                        title="Block publisher in Web of Trust"
                        className="p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                      >
                        <ShieldX size={15} />
                      </button>
                    )}
                    <button
                      onClick={() => handleDownload(file)}
                      className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold transition-all cursor-pointer glow-blue flex items-center gap-1.5"
                    >
                      <Download size={13} />
                      Download
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
