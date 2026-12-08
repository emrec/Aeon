import { useState, useEffect, useRef } from "react";
import {
  X,
  Play,
  Pause,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Subtitles,
  Gauge,
  Film,
  Music,
  Sparkles,
  RotateCcw,
  Loader2,
} from "lucide-react";
import { MediaStreamSource } from "../types";

interface MediaPlayerProps {
  media: MediaStreamSource | null;
  onClose: () => void;
}

export function MediaPlayer({ media, onClose }: MediaPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isPip, setIsPip] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [selectedSubtitleIndex, setSelectedSubtitleIndex] = useState<number>(-1);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [streamStatus, setStreamStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const subtitles = media?.subtitles || [];
  const isAudioOnly = Boolean(media?.isAudio);

  useEffect(() => {
    if (!media) return;
    setIsPlaying(true);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);
    setStreamStatus("loading");
    setErrorDetail(null);
    setSelectedSubtitleIndex(media.subtitles && media.subtitles.length > 0 ? 0 : -1);
  }, [media]);

  // Sync volume, muted, and playbackRate onto native media element
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.volume = volume;
    el.muted = isMuted;
    el.playbackRate = playbackRate;
  }, [volume, isMuted, playbackRate, streamStatus, media]);

  // Sync active WebVTT subtitle track
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !el.textTracks) return;
    for (let i = 0; i < el.textTracks.length; i++) {
      el.textTracks[i].mode = i === selectedSubtitleIndex ? "showing" : "disabled";
    }
  }, [selectedSubtitleIndex, streamStatus, subtitles.length]);

  // Keyboard shortcuts when player is open (Space = play/pause, M = mute, Esc = minimize/close)
  useEffect(() => {
    if (!media) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      if (e.code === "Space") {
        e.preventDefault();
        const el = videoRef.current;
        if (!el) return;
        if (el.paused) {
          el.play().catch(() => {});
        } else {
          el.pause();
        }
      } else if (e.key === "m" || e.key === "M") {
        setIsMuted((m) => !m);
      } else if (e.key === "Escape") {
        if (!isPip) setIsPip(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [media, isPip]);

  if (!media) return null;

  const streamUrl =
    reloadNonce > 0
      ? `${media.url}${media.url.includes("?") ? "&" : "?"}r=${reloadNonce}`
      : media.url;

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setCurrentTime(val);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
    }
  };

  const handleRetry = () => {
    setStreamStatus("loading");
    setErrorDetail(null);
    setReloadNonce((n) => n + 1);
  };

  const formatTime = (secs: number) => {
    if (!isFinite(secs) || secs < 0) return "0:00";
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = Math.floor(secs % 60);
    if (h > 0) {
      return `${h}:${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
    }
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  const changeSpeed = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
    setShowSpeedMenu(false);
  };

  return (
    <div
      className={`fixed z-50 transition-all duration-300 ${
        isPip
          ? "bottom-6 right-6 w-[420px] rounded-2xl shadow-2xl border border-slate-800 bg-slate-950/95 backdrop-blur-xl overflow-hidden"
          : "inset-6 rounded-3xl shadow-2xl border border-slate-850 bg-slate-950/98 backdrop-blur-2xl flex flex-col overflow-hidden"
      }`}
    >
      {/* Top Media Bar */}
      <div className="px-4 py-2.5 bg-slate-900/70 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-blue-600/20 text-blue-400 flex items-center justify-center shrink-0 border border-blue-500/30">
            {isAudioOnly ? <Music size={13} /> : <Film size={13} />}
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-bold text-slate-200 truncate" title={media.title}>
              {media.title}
            </h4>
            <div className="flex items-center gap-2 text-[10px] text-slate-400">
              <span className="text-amber-400 font-semibold">{media.protocol} HTTP Range</span>
              <span>•</span>
              <span className="text-emerald-400 flex items-center gap-1">
                <Sparkles size={10} /> Sequential Piece Stream
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setIsPip(!isPip)}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            title={isPip ? "Expand to Full Window" : "Minimize to Floating PiP"}
          >
            {isPip ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
          </button>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-red-500/20 hover:text-red-400 transition-colors cursor-pointer"
            title="Close Player"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Video / Audio Canvas */}
      <div
        onClick={togglePlay}
        className={`relative bg-black flex items-center justify-center cursor-pointer ${
          isPip ? "h-56" : "flex-1 min-h-0"
        }`}
      >
        <video
          key={`${media.id}-${reloadNonce}`}
          ref={videoRef}
          src={streamUrl}
          crossOrigin="anonymous"
          autoPlay
          playsInline
          muted={isMuted}
          className={`w-full h-full object-contain ${
            streamStatus === "ready" && !isAudioOnly ? "block" : "hidden"
          }`}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (isFinite(v.duration)) {
              setDuration(v.duration);
            }
            v.volume = volume;
            v.playbackRate = playbackRate;
            setStreamStatus("ready");
            setErrorDetail(null);
          }}
          onCanPlay={() => {
            setStreamStatus("ready");
            setErrorDetail(null);
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            setCurrentTime(v.currentTime);
            if (v.buffered.length > 0 && v.duration > 0) {
              const end = v.buffered.end(v.buffered.length - 1);
              setBufferedPercent(Math.min(100, Math.round((end / v.duration) * 100)));
            }
          }}
          onError={() => {
            setStreamStatus("error");
            setIsPlaying(false);
            setErrorDetail(
              "Waiting for initial swarm pieces or unsupported codec in WebView. Click Retry once pieces buffer."
            );
          }}
        >
          {subtitles.map((sub, idx) => (
            <track
              key={sub.src}
              kind="subtitles"
              label={sub.label}
              src={sub.src}
              default={idx === selectedSubtitleIndex}
            />
          ))}
        </video>

        {/* Audio-only visualization */}
        {streamStatus === "ready" && isAudioOnly && (
          <div className="absolute inset-0 bg-gradient-to-br from-slate-950 via-blue-950/30 to-slate-950 flex flex-col items-center justify-center p-6 text-center">
            <div className="w-16 h-16 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shadow-2xl mb-3">
              <Music size={28} className={isPlaying ? "animate-pulse" : ""} />
            </div>
            <p className="text-xs font-semibold text-slate-200 max-w-xs truncate">{media.title}</p>
            <span className="text-[10px] text-slate-400 mt-1 font-mono">
              {isPlaying ? "Playing Audio Stream" : "Paused"}
            </span>
          </div>
        )}

        {/* Loading / Buffering Overlay */}
        {streamStatus === "loading" && (
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-900/60 to-slate-950/80 flex flex-col items-center justify-center p-4 text-center">
            <Loader2 size={30} className="text-blue-400 animate-spin mb-3" />
            <span className="text-xs font-semibold text-slate-200">
              Buffering sequential pieces from {media.protocol}...
            </span>
            <span className="text-[10px] text-slate-500 mt-1">
              Prioritizing header & playback chunks automatically
            </span>
          </div>
        )}

        {/* Error / Retry Overlay */}
        {streamStatus === "error" && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-0 bg-slate-950/95 flex flex-col items-center justify-center p-5 text-center"
          >
            <Film size={26} className="text-amber-400 mb-2" />
            <p className="text-xs font-semibold text-slate-200">Stream Not Ready Yet</p>
            <p className="text-[11px] text-slate-400 mt-1 max-w-xs leading-relaxed">
              {errorDetail}
            </p>
            <button
              onClick={handleRetry}
              className="mt-3 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={12} /> Retry Stream
            </button>
          </div>
        )}
      </div>

      {/* Bottom Playback Controls */}
      <div className="p-3.5 bg-slate-900/80 border-t border-slate-850 flex flex-col gap-2">
        {/* Seek Bar with Buffer Visualizer */}
        <div className="space-y-1">
          <div className="relative w-full h-2 bg-slate-800 rounded-full overflow-hidden flex items-center">
            <div
              className="absolute left-0 top-0 bottom-0 bg-slate-600/70 transition-all duration-300"
              style={{ width: `${bufferedPercent}%` }}
            />
            <div
              className="absolute left-0 top-0 bottom-0 bg-blue-500 rounded-full"
              style={{ width: `${duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%` }}
            />
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={currentTime}
              onChange={handleSeek}
              disabled={duration <= 0}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>{formatTime(currentTime)}</span>
            <span className="text-slate-500 font-sans">
              Buffered {Math.round(bufferedPercent)}% ({media.protocol})
            </span>
            <span>{duration > 0 ? formatTime(duration) : "--:--"}</span>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-2">
            <button
              onClick={togglePlay}
              className="w-8 h-8 rounded-xl bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shadow-lg shadow-blue-600/20 glow-blue transition-all cursor-pointer"
              title="Play / Pause (Space)"
            >
              {isPlaying ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
            </button>

            {/* Volume */}
            <div className="flex items-center gap-1.5 text-slate-400 ml-1">
              <button
                onClick={() => setIsMuted((m) => !m)}
                className="hover:text-white cursor-pointer"
                title="Mute / Unmute (M)"
              >
                {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setVolume(val);
                  setIsMuted(false);
                }}
                className="w-16 h-1 bg-slate-800 rounded-lg accent-blue-500 cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-400">
            {/* Speed Selector */}
            <div className="relative">
              <button
                onClick={() => setShowSpeedMenu(!showSpeedMenu)}
                className="px-2 py-1 bg-slate-800/80 hover:bg-slate-800 text-slate-300 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Gauge size={12} />
                <span>{playbackRate}x</span>
              </button>

              {showSpeedMenu && (
                <div className="absolute bottom-full right-0 mb-1.5 p-1 bg-slate-900 border border-slate-800 rounded-xl shadow-xl space-y-0.5 z-50">
                  {[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((rate) => (
                    <button
                      key={rate}
                      onClick={() => changeSpeed(rate)}
                      className={`w-full px-3 py-1 text-left text-xs rounded-lg transition-colors cursor-pointer ${
                        playbackRate === rate ? "bg-blue-600 text-white font-bold" : "text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Real Torrent Subtitles */}
            <div className="flex items-center gap-1">
              <Subtitles size={13} className="text-slate-400" />
              <select
                value={selectedSubtitleIndex}
                onChange={(e) => setSelectedSubtitleIndex(parseInt(e.target.value, 10))}
                disabled={subtitles.length === 0}
                className="bg-slate-800/80 text-slate-300 text-[11px] font-semibold rounded-lg px-2 py-1 border-none focus:outline-none cursor-pointer disabled:opacity-50 max-w-[110px]"
              >
                <option value={-1}>{subtitles.length > 0 ? "Subtitles: Off" : "No Subtitles"}</option>
                {subtitles.map((sub, idx) => (
                  <option key={sub.src} value={idx}>
                    {sub.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
