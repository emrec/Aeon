import { useState, useEffect } from "react";
import { Shield, ShieldAlert, ShieldCheck, UserPlus, Trash2, X, AlertTriangle, ShieldX, Copy, Check, KeyRound } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { NetworkStatus, ToastKind, TrustData, TrustNode } from "../types";

interface TrustManagerProps {
  networkStatus: NetworkStatus | null;
  onNotify: (kind: ToastKind, text: string) => void;
}

export function TrustManager({ networkStatus, onNotify }: TrustManagerProps) {
  const [trustedNodes, setTrustedNodes] = useState<TrustNode[]>([]);
  const [blockedNodes, setBlockedNodes] = useState<TrustNode[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newAlias, setNewAlias] = useState("");
  const [newPubkey, setNewPubkey] = useState("");
  const [newType, setNewType] = useState("friend");
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"npub" | "iroh" | null>(null);

  const applyTrustData = (data: TrustData) => {
    setTrustedNodes(data.trusted_nodes);
    setBlockedNodes(data.blocked_nodes);
  };

  useEffect(() => {
    invoke<TrustData>("get_trust_data")
      .then(applyTrustData)
      .catch((err) => console.error("Failed to load trust store:", err));
  }, []);

  const handleCopyOwnKey = (kind: "npub" | "iroh", value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(kind);
    onNotify("info", kind === "npub" ? "Your Nostr npub copied" : "Your Iroh Endpoint ID copied");
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleAddNodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlias.trim() || !newPubkey.trim()) return;
    setFormError(null);

    try {
      const updated = await invoke<TrustData>("add_trust_node", {
        alias: newAlias.trim(),
        pubkey: newPubkey.trim(),
        nodeType: newType,
      });
      applyTrustData(updated);
      onNotify("success", `Added "${newAlias.trim()}" to Web of Trust`);
      setNewAlias("");
      setNewPubkey("");
      setNewType("friend");
      setShowAddForm(false);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveNode = async (node: TrustNode) => {
    try {
      const updated = await invoke<TrustData>("remove_trust_node", { pubkey: node.pubkey });
      applyTrustData(updated);
      onNotify("info", `Removed "${node.alias}" from trusted nodes`);
    } catch (err) {
      onNotify("error", `Failed to remove node: ${err}`);
    }
  };

  const handleBlockNode = async (node: TrustNode) => {
    try {
      const updated = await invoke<TrustData>("block_trust_node", {
        pubkey: node.pubkey,
        alias: node.alias,
        reason: "Manually blocked by user",
      });
      applyTrustData(updated);
      onNotify("info", `Blocked "${node.alias}"`);
    } catch (err) {
      onNotify("error", `Failed to block node: ${err}`);
    }
  };

  const handleUnblockNode = async (node: TrustNode) => {
    try {
      const updated = await invoke<TrustData>("unblock_trust_node", {
        pubkey: node.pubkey,
      });
      applyTrustData(updated);
      onNotify("success", `Unblocked "${node.alias}"`);
    } catch (err) {
      onNotify("error", `Failed to unblock node: ${err}`);
    }
  };

  return (
    <div className="p-8 h-full flex flex-col relative">
      <div className="mb-6 flex justify-between items-center z-10">
        <div>
          <h2 className="text-3xl font-extrabold tracking-tight text-white">Web of Trust</h2>
          <p className="text-[#94a3b8] mt-1 text-sm">
            Cryptographic pubkey allowlist & blocklist applied to all Nostr NIP-94 feeds and signed reviews
          </p>
        </div>
        <button
          onClick={() => {
            setFormError(null);
            setShowAddForm(true);
          }}
          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-xl transition-all flex items-center gap-2 cursor-pointer glow-blue"
        >
          <UserPlus size={18} /> Add Node
        </button>
      </div>

      {/* Own Cryptographic Identity Card */}
      {networkStatus && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6 z-10">
          <div className="glass-panel p-4 rounded-2xl border border-slate-800/80 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
                <KeyRound size={12} /> Your Nostr Identity (npub)
              </span>
              <p className="text-xs font-mono text-slate-300 truncate mt-1" title={networkStatus.nostr_npub}>
                {networkStatus.nostr_npub}
              </p>
            </div>
            <button
              onClick={() => handleCopyOwnKey("npub", networkStatus.nostr_npub)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedKey === "npub" ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              Copy
            </button>
          </div>

          <div className="glass-panel p-4 rounded-2xl border border-slate-800/80 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-blue-400 flex items-center gap-1.5">
                <Shield size={12} /> Your Iroh Endpoint ID
              </span>
              <p className="text-xs font-mono text-slate-300 truncate mt-1" title={networkStatus.iroh_node_id}>
                {networkStatus.iroh_node_id}
              </p>
            </div>
            <button
              onClick={() => handleCopyOwnKey("iroh", networkStatus.iroh_node_id)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedKey === "iroh" ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              Copy
            </button>
          </div>
        </div>
      )}

      {/* Stats row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6 z-10">
        <div className="glass-card p-5 rounded-2xl border border-slate-800/60 flex items-start gap-4">
          <div className="p-3 bg-blue-600/10 text-blue-400 rounded-xl border border-blue-500/20">
            <ShieldCheck size={22} />
          </div>
          <div>
            <h3 className="font-bold text-slate-200 text-lg">{trustedNodes.length} Trusted</h3>
            <p className="text-xs text-[#94a3b8] mt-1">Verified npub / hex keys in local store</p>
          </div>
        </div>

        <div className="glass-card p-5 rounded-2xl border border-slate-800/60 flex items-start gap-4">
          <div className="p-3 bg-red-600/10 text-red-400 rounded-xl border border-red-500/20">
            <ShieldAlert size={22} />
          </div>
          <div>
            <h3 className="font-bold text-slate-200 text-lg">{blockedNodes.length} Blocked</h3>
            <p className="text-xs text-[#94a3b8] mt-1">Filtered out from Nostr search & feeds</p>
          </div>
        </div>

        <div className="bg-gradient-to-br from-blue-600 to-indigo-700 p-5 rounded-2xl text-white shadow-lg shadow-indigo-600/15 border border-indigo-500/30 glow-blue">
          <h3 className="font-bold text-base flex items-center gap-2">
            <Shield size={18} /> Relay Connectivity
          </h3>
          <p className="text-xs text-blue-100 mt-1.5">
            {networkStatus
              ? `${networkStatus.connected_relays} / ${networkStatus.total_relays} Nostr relays connected. Both npub1 and 64-char hex keys are normalized automatically.`
              : "Add friends' Nostr npub keys so their uploads and reviews display the WoT Verified badge."}
          </p>
        </div>
      </div>

      {/* Add Node Modal Form */}
      {showAddForm && (
        <div
          onClick={() => setShowAddForm(false)}
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-card p-6 rounded-2xl w-full max-w-md border border-slate-800 shadow-2xl relative"
          >
            <button
              onClick={() => setShowAddForm(false)}
              className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-900/60 transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
            <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
              <UserPlus size={20} className="text-blue-400" />
              Add Trusted Node
            </h3>
            {formError && (
              <div className="p-3 mb-4 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl">
                {formError}
              </div>
            )}
            <form onSubmit={handleAddNodeSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Alias / Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Alice"
                  value={newAlias}
                  onChange={(e) => setNewAlias(e.target.value)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-3 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Nostr npub / Hex Public Key
                </label>
                <input
                  type="text"
                  required
                  placeholder="npub1... or 64-char hex pubkey"
                  value={newPubkey}
                  onChange={(e) => setNewPubkey(e.target.value)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-3 text-xs font-mono text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Trust Category
                </label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-3 text-sm text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                >
                  <option value="friend">Friend / Private Node</option>
                  <option value="curated">Curated Index Source</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-sm font-semibold transition-all cursor-pointer glow-blue"
              >
                Save to Web of Trust
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Main content grid */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-8 min-h-0 z-10">
        {/* Trusted Nodes List */}
        <div className="lg:col-span-7 flex flex-col glass-panel rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-850/60 bg-slate-900/30 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">Trusted Nodes (WoT Core)</h3>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {trustedNodes.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-8">
                <ShieldCheck className="h-10 w-10 text-slate-600 mb-2" />
                <h4 className="text-sm font-semibold text-slate-400">No trusted nodes added yet</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Click "Add Node" and paste a friend's Nostr <span className="font-mono">npub1...</span> key.
                </p>
              </div>
            ) : (
              trustedNodes.map((node) => (
                <div
                  key={node.pubkey}
                  className="p-4 hover:bg-slate-800/25 rounded-xl transition-colors flex items-center justify-between group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-slate-300 shrink-0">
                      {node.alias.substring(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <h4 className="font-semibold text-slate-200 truncate">{node.alias}</h4>
                      <p className="text-xs text-[#94a3b8] font-mono mt-0.5 truncate" title={node.pubkey}>
                        {node.pubkey}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`px-2.5 py-0.5 text-[10px] uppercase tracking-wider font-bold rounded border ${
                        node.type === "curated"
                          ? "bg-blue-500/5 text-blue-400 border-blue-500/10"
                          : "bg-emerald-500/5 text-emerald-400 border-emerald-500/10"
                      }`}
                    >
                      {node.type}
                    </span>
                    <button
                      onClick={() => handleBlockNode(node)}
                      title="Block Node"
                      className="p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                    >
                      <ShieldX size={16} />
                    </button>
                    <button
                      onClick={() => handleRemoveNode(node)}
                      title="Remove"
                      className="p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Blocked Nodes List */}
        <div className="lg:col-span-5 flex flex-col glass-panel rounded-2xl overflow-hidden border border-red-500/5 bg-red-500/[0.01]">
          <div className="p-4 border-b border-slate-850/60 bg-red-950/10 flex items-center justify-between">
            <h3 className="text-xs font-bold text-red-400 uppercase tracking-wider flex items-center gap-2">
              <ShieldAlert size={14} />
              Spam Filtering & Blocks
            </h3>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800/80 text-[10px] text-slate-400 flex items-start gap-2.5 leading-normal">
              <AlertTriangle className="text-amber-500 shrink-0" size={14} />
              <p>
                Blocked public keys are automatically stripped from Discover search results, Nostr channel feeds, and transfer reviews.
              </p>
            </div>

            {blockedNodes.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No blocked public keys. You can block spam publishers directly from Discover or Trusted Nodes.
              </div>
            ) : (
              blockedNodes.map((node) => (
                <div
                  key={node.pubkey}
                  className="p-3 bg-red-950/[0.05] border border-red-950/10 hover:border-red-950/20 rounded-xl transition-all flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="font-semibold text-slate-300 text-sm truncate">{node.alias}</h4>
                      <p className="text-[10px] text-[#94a3b8] font-mono mt-0.5 truncate" title={node.pubkey}>
                        {node.pubkey}
                      </p>
                    </div>
                    <button
                      onClick={() => handleUnblockNode(node)}
                      className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white rounded border border-slate-800 text-[10px] font-bold transition-all cursor-pointer shrink-0"
                    >
                      Unblock
                    </button>
                  </div>
                  {node.reason && (
                    <p className="text-[11px] text-red-300/70 bg-red-950/15 p-2 rounded-lg border border-red-950/10">
                      <span className="font-bold text-red-300">Reason:</span> {node.reason}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
