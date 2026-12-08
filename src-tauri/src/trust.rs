use nostr_sdk::prelude::{PublicKey, ToBech32};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrustNode {
    pub pubkey: String,
    #[serde(default)]
    pub pubkey_hex: String,
    pub alias: String,
    #[serde(rename = "type")]
    pub node_type: String,
    pub added: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrustData {
    pub trusted_nodes: Vec<TrustNode>,
    pub blocked_nodes: Vec<TrustNode>,
}

impl Default for TrustData {
    fn default() -> Self {
        Self {
            trusted_nodes: Vec::new(),
            blocked_nodes: Vec::new(),
        }
    }
}

/// Normalize a user-supplied pubkey (`npub1...` or 64-char hex) into `(display_npub_or_raw, canonical_hex)`.
/// Returns `Err` if input is empty.
pub fn normalize_pubkey(raw: &str) -> Result<(String, String), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Public key cannot be empty".into());
    }

    if let Ok(pk) = PublicKey::parse(trimmed) {
        let hex = pk.to_hex();
        let display = pk.to_bech32().unwrap_or_else(|_| hex.clone());
        return Ok((display, hex));
    }

    // Allow non-Nostr Iroh endpoint IDs / custom identifiers with minimum length validation
    if trimmed.len() < 8 {
        return Err("Public key / Node ID is too short (provide a valid npub1..., 64-char hex key, or Iroh Endpoint ID)".into());
    }

    Ok((trimmed.to_string(), trimmed.to_lowercase()))
}

fn canonical_hex_for_lookup(pubkey: &str) -> Option<String> {
    let trimmed = pubkey.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(pk) = PublicKey::parse(trimmed) {
        return Some(pk.to_hex());
    }
    Some(trimmed.to_lowercase())
}

fn node_matches(node: &TrustNode, target_canonical: &str) -> bool {
    if target_canonical.is_empty() {
        return false;
    }
    if !node.pubkey_hex.is_empty() && node.pubkey_hex.eq_ignore_ascii_case(target_canonical) {
        return true;
    }
    if let Ok(pk) = PublicKey::parse(&node.pubkey) {
        if pk.to_hex().eq_ignore_ascii_case(target_canonical) {
            return true;
        }
    }
    node.pubkey.eq_ignore_ascii_case(target_canonical)
}

pub struct TrustStore {
    path: PathBuf,
    pub data: TrustData,
}

impl TrustStore {
    pub fn load(data_dir: &Path) -> Self {
        let path = data_dir.join("trust_store.json");
        let mut data = if path.exists() {
            std::fs::read_to_string(&path)
                .ok()
                .and_then(|s| serde_json::from_str::<TrustData>(&s).ok())
                .unwrap_or_default()
        } else {
            TrustData::default()
        };

        // Backfill canonical `pubkey_hex` for any legacy entries loaded from older trust_store.json files
        for node in data
            .trusted_nodes
            .iter_mut()
            .chain(data.blocked_nodes.iter_mut())
        {
            if node.pubkey_hex.is_empty() {
                if let Some(hex) = canonical_hex_for_lookup(&node.pubkey) {
                    node.pubkey_hex = hex;
                }
            }
        }

        let store = Self { path, data };
        if !store.path.exists() {
            store.save();
        }
        store
    }

    pub fn save(&self) {
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&self.data) {
            let _ = std::fs::write(&self.path, json);
        }
    }

    pub fn add_trusted(
        &mut self,
        alias: String,
        pubkey: String,
        node_type: String,
    ) -> Result<TrustData, String> {
        let alias = alias.trim().to_string();
        if alias.is_empty() {
            return Err("Alias cannot be empty".into());
        }
        let (display, hex) = normalize_pubkey(&pubkey)?;

        self.data
            .trusted_nodes
            .retain(|n| !node_matches(n, &hex));
        self.data
            .blocked_nodes
            .retain(|n| !node_matches(n, &hex));

        self.data.trusted_nodes.push(TrustNode {
            pubkey: display,
            pubkey_hex: hex,
            alias,
            node_type,
            added: current_timestamp_label(),
            reason: None,
        });
        self.save();
        Ok(self.data.clone())
    }

    pub fn remove_trusted(&mut self, pubkey: &str) -> TrustData {
        if let Some(hex) = canonical_hex_for_lookup(pubkey) {
            self.data
                .trusted_nodes
                .retain(|n| !node_matches(n, &hex) && n.pubkey != pubkey);
            self.save();
        }
        self.data.clone()
    }

    pub fn block_node(
        &mut self,
        pubkey: String,
        alias: String,
        reason: Option<String>,
    ) -> Result<TrustData, String> {
        let (display, hex) = normalize_pubkey(&pubkey)?;
        let alias = if alias.trim().is_empty() {
            display.chars().take(12).collect()
        } else {
            alias.trim().to_string()
        };

        self.data
            .trusted_nodes
            .retain(|n| !node_matches(n, &hex));
        self.data
            .blocked_nodes
            .retain(|n| !node_matches(n, &hex));

        self.data.blocked_nodes.push(TrustNode {
            pubkey: display,
            pubkey_hex: hex,
            alias,
            node_type: "blocked".into(),
            added: current_timestamp_label(),
            reason: Some(
                reason
                    .filter(|r| !r.trim().is_empty())
                    .unwrap_or_else(|| "Manually blocked by user".into()),
            ),
        });
        self.save();
        Ok(self.data.clone())
    }

    pub fn unblock_node(&mut self, pubkey: &str) -> TrustData {
        let target = canonical_hex_for_lookup(pubkey).unwrap_or_default();
        if let Some(pos) = self
            .data
            .blocked_nodes
            .iter()
            .position(|n| node_matches(n, &target) || n.pubkey == pubkey)
        {
            let removed = self.data.blocked_nodes.remove(pos);
            self.data.trusted_nodes.push(TrustNode {
                pubkey: removed.pubkey,
                pubkey_hex: removed.pubkey_hex,
                alias: removed.alias,
                node_type: "friend".into(),
                added: current_timestamp_label(),
                reason: None,
            });
            self.save();
        }
        self.data.clone()
    }

    pub fn is_blocked(&self, pubkey: &str) -> bool {
        let Some(target) = canonical_hex_for_lookup(pubkey) else {
            return false;
        };
        self.data
            .blocked_nodes
            .iter()
            .any(|n| node_matches(n, &target))
    }

    pub fn is_trusted(&self, pubkey: &str) -> bool {
        let Some(target) = canonical_hex_for_lookup(pubkey) else {
            return false;
        };
        self.data
            .trusted_nodes
            .iter()
            .any(|n| node_matches(n, &target))
    }

    pub fn alias_for(&self, pubkey: &str) -> Option<String> {
        let target = canonical_hex_for_lookup(pubkey)?;
        self.data
            .trusted_nodes
            .iter()
            .find(|n| node_matches(n, &target))
            .map(|n| n.alias.clone())
    }
}

fn current_timestamp_label() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("ts:{}", secs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use nostr_sdk::Keys;

    #[test]
    fn test_npub_and_hex_match_equivalently() {
        let keys = Keys::generate();
        let hex = keys.public_key().to_hex();
        let npub = keys.public_key().to_bech32().unwrap();

        let dir = std::env::temp_dir().join(format!("aeon_wot_test_{}", &hex[..8]));
        let mut store = TrustStore::load(&dir);

        // Empty pubkey must never match
        assert!(!store.is_trusted(""));
        assert!(!store.is_blocked(""));

        store.add_trusted("Alice".into(), npub.clone(), "friend".into()).unwrap();
        assert!(store.is_trusted(&hex));
        assert!(store.is_trusted(&npub));
        assert!(!store.is_blocked(&hex));
        assert_eq!(store.alias_for(&hex).as_deref(), Some("Alice"));

        store.block_node(hex.clone(), "Alice".into(), Some("Spam".into())).unwrap();
        assert!(store.is_blocked(&npub));
        assert!(store.is_blocked(&hex));
        assert!(!store.is_trusted(&hex));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
