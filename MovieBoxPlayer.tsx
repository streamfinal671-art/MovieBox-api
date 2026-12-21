import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";

const MB_BACKEND = "https://nova-moviebox-backend.onrender.com";

interface StreamInfo {
  success: boolean;
  streamUrl: string;
  resolution: number;
  ext: string;
  error?: string;
}

export default function MovieBoxPlayer({ subjectId }: { subjectId: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [season, setSeason] = useState(0);
  const [episode, setEpisode] = useState(0);
  const [res, setRes] = useState(1080);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [info, setInfo] = useState<StreamInfo | null>(null);

  async function loadStream() {
    setLoading(true);
    setStatus("Fetching stream...");
    setInfo(null);

    try {
      const url = `${MB_BACKEND}/api/moviebox/stream/${subjectId}?se=${season}&ep=${episode}&res=${res}`;
      const r = await fetch(url);
      const data = await r.json();

      if (!r.ok || !data.success) {
        setStatus(data.error || "Stream not available");
        setLoading(false);
        return;
      }

      setInfo(data);
      setStatus(`Stream ready (${data.resolution}p)`);
      play(data.streamUrl, data.ext);
    } catch (e: any) {
      setStatus("Network error: " + e.message);
    } finally {
      setLoading(false);
    }
  }

  function play(url: string, ext: string) {
    const v = videoRef.current;
    if (!v) return;

    if (ext === "m3u8" && Hls.isSupported()) {
      const hls = new Hls();
      hls.loadSource(url);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => {}));
    } else {
      v.src = url;
      v.play().catch(() => {});
    }
  }

  useEffect(() => {
    // Auto-load when subjectId changes (movies: se=0, ep=0)
    if (subjectId) loadStream();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId]);

  return (
    <div className="w-full max-w-4xl mx-auto space-y-3 text-white">
      <div className="flex gap-2 items-end flex-wrap">
        <div>
          <label className="text-xs text-slate-400 block">Season</label>
          <input
            type="number"
            value={season}
            onChange={(e) => setSeason(Number(e.target.value))}
            className="bg-slate-800 border border-slate-700 rounded px-2 py-1 w-20"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400 block">Episode</label>
          <input
            type="number"
            value={episode}
            onChange={(e) => setEpisode(Number(e.target.value))}
            className="bg-slate-800 border border-slate-700 rounded px-2 py-1 w-20"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400 block">Resolution</label>
          <select
            value={res}
            onChange={(e) => setRes(Number(e.target.value))}
            className="bg-slate-800 border border-slate-700 rounded px-2 py-1"
          >
            <option value={1080}>1080p</option>
            <option value={720}>720p</option>
            <option value={480}>480p</option>
            <option value={360}>360p</option>
          </select>
        </div>
        <button
          onClick={loadStream}
          disabled={loading}
          className="bg-emerald-500 text-black px-4 py-2 rounded font-bold disabled:opacity-50"
        >
          {loading ? "Loading..." : "Play"}
        </button>
      </div>

      <div className="w-full aspect-video bg-black rounded-xl overflow-hidden">
        <video ref={videoRef} controls className="w-full h-full" playsInline />
      </div>

      <p className="text-sm text-emerald-400">{status}</p>

      {info?.success && (
        <a
          href={info.streamUrl}
          download={`movie_${info.resolution}p.mp4`}
          className="inline-block bg-yellow-500 text-black px-4 py-2 rounded font-bold"
        >
          Download {info.resolution}p MP4
        </a>
      )}
    </div>
  );
}
