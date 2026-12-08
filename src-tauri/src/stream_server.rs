use axum::{
    body::Body,
    extract::{Path, State},
    response::IntoResponse,
    routing::get,
    Router,
};
use bytes::Bytes;
use http::{header, HeaderMap, HeaderValue, StatusCode};
use iroh_blobs::api::blobs::BlobStatus;
use iroh_blobs::store::fs::FsStore;
use iroh_blobs::Hash as IrohHash;
use librqbit::api::TorrentIdOrHash;
use std::io::SeekFrom;
use std::net::SocketAddr;
use std::str::FromStr;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::torrent::{mime_for_filename, TorrentEngine};
use crate::transfer::TransferState;

#[derive(Clone)]
struct StreamServerState {
    torrent: TorrentEngine,
    store: FsStore,
    transfers: Arc<Mutex<Vec<TransferState>>>,
}

/// Start a loopback-only (`127.0.0.1:0`) HTTP media streaming server for live BitTorrent
/// sequential streaming, on-the-fly `.srt -> .vtt` subtitle conversion, and Iroh blob playback.
pub async fn start_stream_server(
    torrent: TorrentEngine,
    store: FsStore,
    transfers: Arc<Mutex<Vec<TransferState>>>,
) -> anyhow::Result<u16> {
    let state = StreamServerState {
        torrent,
        store,
        transfers,
    };

    let app = Router::new()
        .route("/stream/torrent/{id}/{file_idx}", get(stream_torrent_file))
        .route("/subtitle/torrent/{id}/{file_idx}", get(stream_torrent_subtitle))
        .route("/stream/iroh/{hash}", get(stream_iroh_blob))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await?;
    let port = listener.local_addr()?.port();

    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    Ok(port)
}

fn parse_byte_range(headers: &HeaderMap, total_len: u64) -> Option<Result<(u64, u64), ()>> {
    let range_val = headers.get(header::RANGE)?.to_str().ok()?;
    let spec = range_val.strip_prefix("bytes=")?;
    let first_range = spec.split(',').next()?.trim();
    let (start_s, end_s) = first_range.split_once('-')?;

    if start_s.is_empty() {
        // Suffix range: bytes=-500
        let suffix = end_s.parse::<u64>().ok()?;
        if suffix == 0 || total_len == 0 {
            return Some(Err(()));
        }
        let start = total_len.saturating_sub(suffix);
        return Some(Ok((start, total_len)));
    }

    let start = start_s.parse::<u64>().ok()?;
    if start >= total_len {
        return Some(Err(()));
    }

    let end = if end_s.is_empty() {
        total_len
    } else {
        let inclusive_end = end_s.parse::<u64>().ok()?;
        (inclusive_end.saturating_add(1)).min(total_len)
    };

    if end <= start {
        return Some(Err(()));
    }

    Some(Ok((start, end)))
}

fn base_cors_headers(content_type: &'static str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Range, Content-Type"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Range, Content-Length, Accept-Ranges"),
    );
    headers
}

async fn stream_torrent_file(
    State(state): State<StreamServerState>,
    Path((id_str, file_idx)): Path<(String, usize)>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let Ok(tid) = TorrentIdOrHash::parse(&id_str) else {
        return (StatusCode::BAD_REQUEST, "Invalid torrent ID").into_response();
    };

    let mut stream = match state.torrent.api.api_stream(tid, file_idx).await {
        Ok(s) => s,
        Err(e) => {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                format!("Stream unavailable: {}", e),
            )
                .into_response();
        }
    };

    let total_len = stream.len();
    let mime = state
        .torrent
        .api
        .torrent_file_mime_type(tid, file_idx)
        .unwrap_or_else(|_| {
            state
                .torrent
                .get_media_files(&id_str)
                .into_iter()
                .find(|f| f.file_index == file_idx)
                .map(|f| mime_for_filename(&f.name.to_lowercase()))
                .unwrap_or("application/octet-stream")
        });

    let mut resp_headers = base_cors_headers(mime);

    let (status, reader): (StatusCode, Box<dyn AsyncRead + Send + Unpin>) =
        match parse_byte_range(&headers, total_len) {
            Some(Err(())) => {
                resp_headers.insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_maybe_shared(Bytes::from(format!("bytes */{}", total_len)))
                        .unwrap(),
                );
                return (StatusCode::RANGE_NOT_SATISFIABLE, resp_headers).into_response();
            }
            Some(Ok((start, end))) => {
                if let Err(e) = stream.seek(SeekFrom::Start(start)).await {
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Seek error: {}", e),
                    )
                        .into_response();
                }
                let to_take = end - start;
                resp_headers.insert(
                    header::CONTENT_LENGTH,
                    HeaderValue::from_maybe_shared(Bytes::from(to_take.to_string())).unwrap(),
                );
                resp_headers.insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_maybe_shared(Bytes::from(format!(
                        "bytes {}-{}/{}",
                        start,
                        end.saturating_sub(1),
                        total_len
                    )))
                    .unwrap(),
                );
                (StatusCode::PARTIAL_CONTENT, Box::new(stream.take(to_take)))
            }
            None => {
                resp_headers.insert(
                    header::CONTENT_LENGTH,
                    HeaderValue::from_maybe_shared(Bytes::from(total_len.to_string())).unwrap(),
                );
                (StatusCode::OK, Box::new(stream))
            }
        };

    let body = Body::from_stream(ReaderStream::with_capacity(reader, 65536));
    (status, resp_headers, body).into_response()
}

async fn stream_torrent_subtitle(
    State(state): State<StreamServerState>,
    Path((id_str, file_idx)): Path<(String, usize)>,
) -> impl IntoResponse {
    let Ok(tid) = TorrentIdOrHash::parse(&id_str) else {
        return (StatusCode::BAD_REQUEST, "Invalid torrent ID").into_response();
    };

    let stream = match state.torrent.api.api_stream(tid, file_idx).await {
        Ok(s) => s,
        Err(e) => {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                format!("Subtitle stream unavailable: {}", e),
            )
                .into_response();
        }
    };

    // Cap subtitle read at 8 MB for safety
    let mut raw = Vec::new();
    if let Err(e) = stream.take(8 * 1024 * 1024).read_to_end(&mut raw).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Subtitle read error: {}", e),
        )
            .into_response();
    }

    let text = String::from_utf8_lossy(&raw);
    let vtt = srt_to_vtt(&text);
    let headers = base_cors_headers("text/vtt; charset=utf-8");
    (StatusCode::OK, headers, vtt).into_response()
}

async fn stream_iroh_blob(
    State(state): State<StreamServerState>,
    Path(hash_str): Path<String>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let Ok(hash) = IrohHash::from_str(&hash_str) else {
        return (StatusCode::BAD_REQUEST, "Invalid Iroh blob hash").into_response();
    };

    let total_len = match state.store.blobs().status(hash).await {
        Ok(BlobStatus::Complete { size }) => size,
        _ => return (StatusCode::NOT_FOUND, "Blob not found or incomplete").into_response(),
    };

    let mime = {
        let guard = state.transfers.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .iter()
            .find(|t| t.hash == hash_str)
            .map(|t| mime_for_filename(&t.name.to_lowercase()))
            .unwrap_or("application/octet-stream")
    };

    let mut reader = state.store.blobs().reader(hash);
    let mut resp_headers = base_cors_headers(mime);

    let (status, boxed): (StatusCode, Box<dyn AsyncRead + Send + Unpin>) =
        match parse_byte_range(&headers, total_len) {
            Some(Err(())) => {
                resp_headers.insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_maybe_shared(Bytes::from(format!("bytes */{}", total_len)))
                        .unwrap(),
                );
                return (StatusCode::RANGE_NOT_SATISFIABLE, resp_headers).into_response();
            }
            Some(Ok((start, end))) => {
                if let Err(e) = reader.seek(SeekFrom::Start(start)).await {
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Seek error: {}", e),
                    )
                        .into_response();
                }
                let to_take = end - start;
                resp_headers.insert(
                    header::CONTENT_LENGTH,
                    HeaderValue::from_maybe_shared(Bytes::from(to_take.to_string())).unwrap(),
                );
                resp_headers.insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_maybe_shared(Bytes::from(format!(
                        "bytes {}-{}/{}",
                        start,
                        end.saturating_sub(1),
                        total_len
                    )))
                    .unwrap(),
                );
                (StatusCode::PARTIAL_CONTENT, Box::new(reader.take(to_take)))
            }
            None => {
                resp_headers.insert(
                    header::CONTENT_LENGTH,
                    HeaderValue::from_maybe_shared(Bytes::from(total_len.to_string())).unwrap(),
                );
                (StatusCode::OK, Box::new(reader))
            }
        };

    let body = Body::from_stream(ReaderStream::with_capacity(boxed, 65536));
    (status, resp_headers, body).into_response()
}

/// Convert SubRip (`.srt`) subtitle content into HTML5-compatible `WEBVTT`.
/// Passes existing `WEBVTT` files through cleanly.
pub fn srt_to_vtt(input: &str) -> String {
    let cleaned = input.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    if cleaned.trim_start().starts_with("WEBVTT") {
        return cleaned;
    }

    let mut out = String::with_capacity(cleaned.len() + 16);
    out.push_str("WEBVTT\n\n");

    for line in cleaned.lines() {
        if line.contains("-->") {
            let converted: String = line
                .split("-->")
                .map(|part| part.trim().replace(',', "."))
                .collect::<Vec<_>>()
                .join(" --> ");
            out.push_str(&converted);
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_srt_to_vtt_conversion() {
        let srt = "\u{feff}1\r\n00:00:01,500 --> 00:00:04,250\r\nHello world!\r\n\r\n2\r\n00:00:05,000 --> 00:00:08,100\r\nLine two\r\n";
        let vtt = srt_to_vtt(srt);
        assert!(vtt.starts_with("WEBVTT\n\n"));
        assert!(vtt.contains("00:00:01.500 --> 00:00:04.250"));
        assert!(vtt.contains("00:00:05.000 --> 00:00:08.100"));
        assert!(vtt.contains("Hello world!"));
    }

    #[test]
    fn test_parse_byte_range() {
        let mut headers = HeaderMap::new();
        headers.insert(header::RANGE, HeaderValue::from_static("bytes=0-1023"));
        assert_eq!(parse_byte_range(&headers, 4096), Some(Ok((0, 1024))));

        headers.insert(header::RANGE, HeaderValue::from_static("bytes=1000-"));
        assert_eq!(parse_byte_range(&headers, 4096), Some(Ok((1000, 4096))));

        headers.insert(header::RANGE, HeaderValue::from_static("bytes=5000-6000"));
        assert_eq!(parse_byte_range(&headers, 4096), Some(Err(())));
    }
}
