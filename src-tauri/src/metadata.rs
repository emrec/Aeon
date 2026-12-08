use iroh_blobs::ticket::BlobTicket;
use nostr_sdk::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::str::FromStr;

use crate::daemon::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileMetadata {
    pub name: String,
    pub size: u64,
    pub hash: String, // Magnet link or Iroh Ticket string
    pub channel: String,
    #[serde(default)]
    pub pubkey: String,
    #[serde(default)]
    pub pubkey_hex: String,
    #[serde(default)]
    pub author_alias: Option<String>,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub is_trusted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelFeedItem {
    pub id: String,
    pub author: String,
    pub pubkey: String,
    pub pubkey_hex: String,
    pub content: String,
    pub created_at: u64,
    pub is_trusted: bool,
    pub file: Option<ChannelFileAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelFileAttachment {
    pub name: String,
    pub size: u64,
    pub hash: String,
    pub protocol: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewItem {
    pub id: String,
    pub author: String,
    pub pubkey: String,
    pub pubkey_hex: String,
    pub comment: String,
    pub score: i8, // +1 positive, -1 warning
    pub created_at: u64,
    pub is_trusted: bool,
}

pub fn extract_content_hash(ticket_or_magnet: &str) -> String {
    let trimmed = ticket_or_magnet.trim();
    if let Ok(ticket) = BlobTicket::from_str(trimmed) {
        return ticket.hash().to_string();
    }
    if let Some(pos) = trimmed.to_lowercase().find("btih:") {
        let rest = &trimmed[pos + 5..];
        let hash_part = rest.split('&').next().unwrap_or(rest);
        if !hash_part.is_empty() {
            return hash_part.to_lowercase();
        }
    }
    trimmed.to_lowercase()
}

pub fn extract_magnet_display_name(magnet: &str) -> Option<String> {
    let query = magnet.split_once('?')?.1;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k.eq_ignore_ascii_case("dn") && !v.is_empty() {
                let decoded = percent_decode(v);
                if !decoded.trim().is_empty() {
                    return Some(decoded);
                }
            }
        }
    }
    None
}

fn percent_decode(input: &str) -> String {
    let mut bytes = Vec::with_capacity(input.len());
    let raw = input.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'+' {
            bytes.push(b' ');
            i += 1;
        } else if raw[i] == b'%' && i + 2 < raw.len() {
            if let Ok(hex_str) = std::str::from_utf8(&raw[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    bytes.push(val);
                    i += 3;
                    continue;
                }
            }
            bytes.push(raw[i]);
            i += 1;
        } else {
            bytes.push(raw[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn format_display_pubkey(pk: &PublicKey) -> String {
    let npub = pk.to_bech32().unwrap_or_else(|_| pk.to_hex());
    if npub.len() > 16 {
        format!("{}...{}", &npub[..10], &npub[npub.len() - 4..])
    } else {
        npub
    }
}

pub async fn publish_metadata(client: &AppState, meta: FileMetadata) -> Result<(), String> {
    let content_hash = extract_content_hash(&meta.hash);
    let ch_lower = meta.channel.to_lowercase();
    let mut custom_tags = vec![
        Tag::custom(TagKind::from("url"), vec![meta.hash.clone()]),
        Tag::custom(
            TagKind::from("m"),
            vec!["application/octet-stream".to_string()],
        ),
        Tag::custom(TagKind::from("t"), vec![ch_lower.clone()]),
        Tag::custom(TagKind::from("t"), vec!["aeon".to_string()]),
        Tag::custom(TagKind::from("size"), vec![meta.size.to_string()]),
        Tag::custom(TagKind::from("x"), vec![content_hash]),
    ];
    if meta.channel != ch_lower {
        custom_tags.push(Tag::custom(TagKind::from("t"), vec![meta.channel.clone()]));
    }

    let event_builder = EventBuilder::new(Kind::from(1063), meta.name.clone(), custom_tags);
    client
        .nostr
        .send_event_builder(event_builder)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())?;

    Ok(())
}

pub async fn query_metadata(client: &AppState, channel: &str) -> Result<Vec<FileMetadata>, String> {
    let ch_lower = channel.to_lowercase();
    let filter = Filter::new()
        .kind(Kind::from(1063))
        .custom_tag(
            SingleLetterTag::lowercase(Alphabet::T),
            vec![channel.to_string(), ch_lower],
        )
        .limit(60);

    let timeout = std::time::Duration::from_secs(4);
    let events = client
        .nostr
        .get_events_of(vec![filter], EventSource::both(Some(timeout)))
        .await
        .unwrap_or_default();

    let trust_guard = client.trust.lock().unwrap_or_else(|e| e.into_inner());
    let mut results = Vec::new();
    let mut seen_hashes = HashSet::new();

    for event in events {
        let pubkey_hex = event.pubkey.to_hex();
        if trust_guard.is_blocked(&pubkey_hex) {
            continue;
        }
        let is_trusted = trust_guard.is_trusted(&pubkey_hex) || pubkey_hex == client.nostr_pubkey_hex;
        let author_alias = if pubkey_hex == client.nostr_pubkey_hex {
            Some("You".to_string())
        } else {
            trust_guard.alias_for(&pubkey_hex)
        };

        let mut name = event.content.clone();
        let mut size = 0;
        let mut hash = String::new();
        let mut found_url = false;

        for tag in event.tags.iter() {
            let v = tag.as_vec();
            if v.len() >= 2 {
                match v[0].as_str() {
                    "url" | "x" => {
                        if !found_url || v[0] == "url" {
                            hash = v[1].clone();
                            found_url = true;
                        }
                    }
                    "size" => {
                        size = v[1].parse::<u64>().unwrap_or(0);
                    }
                    _ => {}
                }
            }
        }

        if name.trim().is_empty() {
            name = extract_magnet_display_name(&hash)
                .unwrap_or_else(|| "Unnamed Shared Resource".to_string());
        }

        if found_url && seen_hashes.insert(hash.clone()) {
            results.push(FileMetadata {
                name,
                size,
                hash,
                channel: channel.to_string(),
                pubkey: format_display_pubkey(&event.pubkey),
                pubkey_hex,
                author_alias,
                created_at: event.created_at.as_u64(),
                is_trusted,
            });
        }
    }

    results.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(results)
}

/// Publish a channel chat message (or magnet/iroh share) to Nostr relays.
pub async fn publish_channel_message(
    client: &AppState,
    channel: &str,
    content: String,
) -> Result<ChannelFeedItem, String> {
    let text = content.trim().to_string();
    if text.is_empty() {
        return Err("Message cannot be empty".into());
    }

    let ch_lower = channel.to_lowercase();
    let is_magnet = text.starts_with("magnet:?");
    let is_iroh = BlobTicket::from_str(&text).is_ok();

    let mut file_attachment: Option<ChannelFileAttachment> = None;

    if is_magnet || is_iroh {
        let name = if is_magnet {
            extract_magnet_display_name(&text).unwrap_or_else(|| "Shared Magnet Swarm".to_string())
        } else {
            format!("Iroh Blob {}", &extract_content_hash(&text)[..8.min(text.len())])
        };

        publish_metadata(
            client,
            FileMetadata {
                name: name.clone(),
                size: 0,
                hash: text.clone(),
                channel: channel.to_string(),
                pubkey: String::new(),
                pubkey_hex: String::new(),
                author_alias: None,
                created_at: 0,
                is_trusted: true,
            },
        )
        .await?;

        file_attachment = Some(ChannelFileAttachment {
            name,
            size: 0,
            hash: text.clone(),
            protocol: if is_magnet {
                "BitTorrent".to_string()
            } else {
                "Iroh".to_string()
            },
        });
    } else {
        let tags = vec![
            Tag::custom(TagKind::from("t"), vec![format!("aeon-{}", ch_lower)]),
            Tag::custom(TagKind::from("t"), vec!["aeon".to_string()]),
        ];
        let builder = EventBuilder::text_note(text.clone(), tags);
        client
            .nostr
            .send_event_builder(builder)
            .await
            .map_err(|e| e.to_string())?;
    }

    let now = Timestamp::now().as_u64();
    let short_npub = if client.nostr_npub.len() > 16 {
        format!(
            "{}...{}",
            &client.nostr_npub[..10],
            &client.nostr_npub[client.nostr_npub.len() - 4..]
        )
    } else {
        client.nostr_npub.clone()
    };

    Ok(ChannelFeedItem {
        id: format!("local-{}", now),
        author: "You".to_string(),
        pubkey: short_npub,
        pubkey_hex: client.nostr_pubkey_hex.clone(),
        content: if file_attachment.is_some() {
            format!("Shared a P2P link to #{}:", ch_lower)
        } else {
            text
        },
        created_at: now,
        is_trusted: true,
        file: file_attachment,
    })
}

/// Query both NIP-94 file metadata and Aeon channel chat messages from Nostr relays.
pub async fn query_channel_feed(
    client: &AppState,
    channel: &str,
) -> Result<Vec<ChannelFeedItem>, String> {
    let ch_lower = channel.to_lowercase();
    let file_filter = Filter::new()
        .kind(Kind::from(1063))
        .custom_tag(
            SingleLetterTag::lowercase(Alphabet::T),
            vec![channel.to_string(), ch_lower.clone()],
        )
        .limit(40);
    let chat_filter = Filter::new()
        .kind(Kind::TextNote)
        .custom_tag(
            SingleLetterTag::lowercase(Alphabet::T),
            vec![format!("aeon-{}", ch_lower)],
        )
        .limit(40);

    let timeout = std::time::Duration::from_secs(4);
    let events = client
        .nostr
        .get_events_of(
            vec![file_filter, chat_filter],
            EventSource::both(Some(timeout)),
        )
        .await
        .unwrap_or_default();

    let trust_guard = client.trust.lock().unwrap_or_else(|e| e.into_inner());
    let mut items = Vec::new();
    let mut seen_ids = HashSet::new();

    for event in events {
        let ev_id = event.id.to_hex();
        if !seen_ids.insert(ev_id.clone()) {
            continue;
        }

        let pubkey_hex = event.pubkey.to_hex();
        if trust_guard.is_blocked(&pubkey_hex) {
            continue;
        }
        let is_self = pubkey_hex == client.nostr_pubkey_hex;
        let is_trusted = is_self || trust_guard.is_trusted(&pubkey_hex);
        let author = if is_self {
            "You".to_string()
        } else if let Some(alias) = trust_guard.alias_for(&pubkey_hex) {
            alias
        } else {
            "Nostr Peer".to_string()
        };

        if event.kind == Kind::from(1063) {
            let mut size = 0;
            let mut hash = String::new();
            let mut found_url = false;
            for tag in event.tags.iter() {
                let v = tag.as_vec();
                if v.len() >= 2 {
                    match v[0].as_str() {
                        "url" | "x" => {
                            if !found_url || v[0] == "url" {
                                hash = v[1].clone();
                                found_url = true;
                            }
                        }
                        "size" => size = v[1].parse::<u64>().unwrap_or(0),
                        _ => {}
                    }
                }
            }
            if !found_url {
                continue;
            }
            let name = if event.content.trim().is_empty() {
                extract_magnet_display_name(&hash).unwrap_or_else(|| "Shared Resource".to_string())
            } else {
                event.content.clone()
            };
            let is_magnet = hash.starts_with("magnet:?");
            items.push(ChannelFeedItem {
                id: ev_id,
                author,
                pubkey: format_display_pubkey(&event.pubkey),
                pubkey_hex,
                content: format!("Published \"{}\" via NIP-94", name),
                created_at: event.created_at.as_u64(),
                is_trusted,
                file: Some(ChannelFileAttachment {
                    name,
                    size,
                    hash,
                    protocol: if is_magnet {
                        "BitTorrent".to_string()
                    } else {
                        "Iroh".to_string()
                    },
                }),
            });
        } else {
            items.push(ChannelFeedItem {
                id: ev_id,
                author,
                pubkey: format_display_pubkey(&event.pubkey),
                pubkey_hex,
                content: event.content.clone(),
                created_at: event.created_at.as_u64(),
                is_trusted,
                file: None,
            });
        }
    }

    // Oldest -> newest for chat stream order
    items.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    Ok(items)
}

/// Publish a signed Web of Trust review for a specific BitTorrent infohash or Iroh hash.
pub async fn publish_review(
    client: &AppState,
    target_hash: &str,
    comment: String,
    score: i8,
) -> Result<ReviewItem, String> {
    let trimmed_comment = comment.trim().to_string();
    if trimmed_comment.is_empty() {
        return Err("Review comment cannot be empty".into());
    }
    let normalized_hash = extract_content_hash(target_hash);
    let score_clamped: i8 = if score < 0 { -1 } else { 1 };
    let score_str = if score_clamped < 0 { "-1" } else { "+1" };

    let tags = vec![
        Tag::custom(TagKind::from("i"), vec![normalized_hash]),
        Tag::custom(TagKind::from("t"), vec!["aeon-review".to_string()]),
        Tag::custom(TagKind::from("score"), vec![score_str.to_string()]),
    ];

    let builder = EventBuilder::text_note(trimmed_comment.clone(), tags);
    let event_id = client
        .nostr
        .send_event_builder(builder)
        .await
        .map_err(|e| e.to_string())?;

    let now = Timestamp::now().as_u64();
    let short_npub = if client.nostr_npub.len() > 16 {
        format!(
            "{}...{}",
            &client.nostr_npub[..10],
            &client.nostr_npub[client.nostr_npub.len() - 4..]
        )
    } else {
        client.nostr_npub.clone()
    };

    Ok(ReviewItem {
        id: event_id.to_hex(),
        author: "You (Signed)".to_string(),
        pubkey: short_npub,
        pubkey_hex: client.nostr_pubkey_hex.clone(),
        comment: trimmed_comment,
        score: score_clamped,
        created_at: now,
        is_trusted: true,
    })
}

/// Query signed Nostr reviews for a specific BitTorrent infohash or Iroh hash.
pub async fn query_reviews(client: &AppState, target_hash: &str) -> Result<Vec<ReviewItem>, String> {
    let normalized_hash = extract_content_hash(target_hash);
    let filter = Filter::new()
        .kind(Kind::TextNote)
        .custom_tag(SingleLetterTag::lowercase(Alphabet::I), vec![normalized_hash])
        .custom_tag(
            SingleLetterTag::lowercase(Alphabet::T),
            vec!["aeon-review".to_string()],
        )
        .limit(50);

    let timeout = std::time::Duration::from_secs(3);
    let events = client
        .nostr
        .get_events_of(vec![filter], EventSource::both(Some(timeout)))
        .await
        .unwrap_or_default();

    let trust_guard = client.trust.lock().unwrap_or_else(|e| e.into_inner());
    let mut reviews = Vec::new();
    let mut seen_ids = HashSet::new();

    for event in events {
        let ev_id = event.id.to_hex();
        if !seen_ids.insert(ev_id.clone()) {
            continue;
        }

        let pubkey_hex = event.pubkey.to_hex();
        if trust_guard.is_blocked(&pubkey_hex) {
            continue;
        }

        let is_self = pubkey_hex == client.nostr_pubkey_hex;
        let is_trusted = is_self || trust_guard.is_trusted(&pubkey_hex);
        let author = if is_self {
            "You (Signed)".to_string()
        } else if let Some(alias) = trust_guard.alias_for(&pubkey_hex) {
            format!("{} (WoT Verified)", alias)
        } else {
            "Nostr Reviewer".to_string()
        };

        let mut score: i8 = 1;
        for tag in event.tags.iter() {
            let v = tag.as_vec();
            if v.len() >= 2 && v[0] == "score" {
                if v[1].starts_with('-') {
                    score = -1;
                }
            }
        }

        reviews.push(ReviewItem {
            id: ev_id,
            author,
            pubkey: format_display_pubkey(&event.pubkey),
            pubkey_hex,
            comment: event.content.clone(),
            score,
            created_at: event.created_at.as_u64(),
            is_trusted,
        });
    }

    reviews.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(reviews)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_magnet_display_name_and_hash() {
        let magnet = "magnet:?xt=urn:btih:2D8144B7880597B6E6D3DFD63A9A9EFAE3F533D3&dn=Ubuntu+24.04%20Desktop.iso&tr=udp://tracker.opentrackr.org:1337";
        assert_eq!(
            extract_content_hash(magnet),
            "2d8144b7880597b6e6d3dfd63a9a9efae3f533d3"
        );
        assert_eq!(
            extract_magnet_display_name(magnet).as_deref(),
            Some("Ubuntu 24.04 Desktop.iso")
        );
    }
}
