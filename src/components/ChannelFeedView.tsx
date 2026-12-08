import { useState, useEffect, useCallback } from "react";
import { Hash, Download, Send, FileCode2, RefreshCw, ShieldCheck, MessageSquare, Loader2 } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { formatBytes } from "../utils/format";
import { ChannelFeedItem, ToastKind } from "../types";

interface ChannelFeedViewProps {
  channel: string;
  onDownloadStarted: () => void;
  onNotify: (kind: ToastKind, text: string) => void;
}

export function ChannelFeedView({ channel, onDownloadStarted, onNotify }: ChannelFeedViewProps) {
  const [messages, setMessages] = useState<ChannelFeedItem[]>([]);
  const [inputMessage, setInputMessage] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSending, setIsSending] = useState(false);

  const loadChannelFeed = useCallback(async () => {
    setIsSyncing(true);
    try {
      const capitalized = channel.charAt(0).toUpperCase() + channel.slice(1).toLowerCase();
      const items = await invoke<ChannelFeedItem[]>("query_channel_feed", { channel: capitalized });
      setMessages(items || []);
    } catch (err) {
      console.error("Failed to sync channel feed:", err);
      setMessages([]);
    } finally {
      setIsSyncing(false);
    }
  }, [channel]);

  useEffect(() => {
    loadChannelFeed();
  }, [loadChannelFeed]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputMessage.trim();
    if (!text) return;

    setIsSending(true);
    try {
      const capitalized = channel.charAt(0).toUpperCase() + channel.slice(1).toLowerCase();
      const created = await invoke<ChannelFeedItem>("publish_channel_message", {
        channel: capitalized,
        content: text,
      });
      setMessages((prev) => [...prev, created]);
      setInputMessage("");
      onNotify("success", `Broadcasted to #${channel.toLowerCase()} on Nostr`);
    } catch (err) {
      onNotify("error", `Failed to send Nostr event: ${err}`);
    } finally {
      setIsSending(false);
    }
  };

  const handleDownloadFile = async (hash: string, name: string) => {
    try {
      await invoke("download", { hash, outputFolder: null, displayName: name });
      onNotify("success", `Started downloading "${name}"`);
      onDownloadStarted();
    } catch (err) {
      onNotify("error", `Download failed: ${err}`);
    }
  };

  const formatTimestamp = (ts: number) => {
    if (!ts) return "Live";
    const date = new Date(ts * 1000);
    return date.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-950/30">
      {/* Channel Header */}
      <div className="px-6 py-4 border-b border-slate-800/80 bg-slate-900/40 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-600/10 text-blue-400 flex items-center justify-center border border-blue-500/20">
            <Hash size={18} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              #{channel.toLowerCase()}
              <span className="text-[10px] font-normal px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                Live Nostr Feed
              </span>
            </h3>
            <p className="text-xs text-slate-400">
              Decentralized Nostr discussion & NIP-94 file shares for #{channel.toLowerCase()} (filtered by Web of Trust)
            </p>
          </div>
        </div>

        <button
          onClick={loadChannelFeed}
          disabled={isSyncing}
          className="px-3 py-1.5 bg-slate-800/70 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={13} className={isSyncing ? "animate-spin text-blue-400" : ""} />
          <span>Sync Relays</span>
        </button>
      </div>

      {/* Message & Shared Content Stream */}
      <div className="flex-1 p-6 overflow-y-auto space-y-4">
        {isSyncing && messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-400">
            <Loader2 size={28} className="animate-spin text-blue-400 mb-3" />
            <p className="text-xs font-semibold text-slate-300">Syncing #{channel.toLowerCase()} from Nostr relays...</p>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 p-8">
            <MessageSquare size={32} className="text-slate-600 mb-2" />
            <h4 className="text-sm font-semibold text-slate-300">No posts in #{channel.toLowerCase()} yet</h4>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              Start the conversation below or paste a <span className="font-mono text-slate-400">magnet:?</span> link or Iroh ticket to broadcast it globally.
            </p>
          </div>
        ) : (
          messages.map((post) => (
            <div key={post.id} className="glass-card p-4 rounded-2xl border border-slate-850/80 flex items-start gap-3.5 group">
              <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 text-slate-300 font-bold text-xs flex items-center justify-center shrink-0 shadow-sm">
                {post.author.substring(0, 2).toUpperCase()}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-xs text-slate-200">{post.author}</span>
                  {post.is_trusted && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded text-[9px] font-bold">
                      <ShieldCheck size={10} /> WoT
                    </span>
                  )}
                  <span className="text-[10px] text-slate-500 font-mono">{post.pubkey}</span>
                  <span className="text-[10px] text-slate-600">• {formatTimestamp(post.created_at)}</span>
                </div>

                <p className="text-xs text-slate-300 mt-1 leading-relaxed break-words">{post.content}</p>

                {post.file && (
                  <div className="mt-3 p-3.5 bg-slate-900/60 rounded-xl border border-slate-800/80 flex items-center justify-between gap-4 max-w-xl">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-amber-500/10 text-amber-400 flex items-center justify-center border border-amber-500/20 shrink-0">
                        <FileCode2 size={18} />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs font-semibold text-slate-200 truncate" title={post.file.name}>
                          {post.file.name}
                        </h4>
                        <div className="flex items-center gap-2 text-[10px] text-slate-500 mt-0.5">
                          <span>{post.file.size > 0 ? formatBytes(post.file.size) : "Live Swarm"}</span>
                          <span>•</span>
                          <span className="text-amber-400 font-medium">{post.file.protocol}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={() => handleDownloadFile(post.file!.hash, post.file!.name)}
                      className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer glow-blue shrink-0"
                    >
                      <Download size={13} />
                      Download
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Channel Input Bar */}
      <form onSubmit={handleSendMessage} className="p-4 border-t border-slate-800/80 bg-slate-900/30 flex gap-3">
        <input
          type="text"
          placeholder={`Message #${channel.toLowerCase()} or paste a magnet:? / Iroh ticket to broadcast on Nostr...`}
          value={inputMessage}
          onChange={(e) => setInputMessage(e.target.value)}
          disabled={isSending}
          className="flex-1 bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-3 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
        />
        <button
          type="submit"
          disabled={!inputMessage.trim() || isSending}
          className="px-5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer glow-blue"
        >
          {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          {isSending ? "Signing..." : "Send"}
        </button>
      </form>
    </div>
  );
}
