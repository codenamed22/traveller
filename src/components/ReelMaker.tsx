"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, Download, Pause, Play } from "lucide-react";
import { drawFrame, reelWorld, type ReelWorld } from "@/lib/reel-draw";
import { parseTravelList } from "@/lib/reel-parse";
import { cityIndex, findCity, resolveLegs, type CityIndex, type CityRow } from "@/lib/reel-places";
import { defaultReelTitle, type SavedReel } from "@/lib/reel-store";
import { formatKm, frameAt, modeLabel, reelSize, reelTimeline, type ReelTimeline } from "@/lib/reel-timeline";
import { makeReelVideo, VideoUnsupportedError } from "@/lib/reel-video";
import { saveFile } from "@/lib/save-file";

const example = "Hyderabad to Tokyo flight\nTokyo to Osaka train\nOsaka to Kyoto bus and back\nOsaka to Hyderabad flight";

type Video = { state: "idle" } | { state: "making"; percent: number } | { state: "ready"; blob: Blob; timeline: ReelTimeline; filename: string };

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

async function save(body: { title: string; text: string; revision: number }) {
  const response = await fetch("/api/reel", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Saving failed.");
  return data as { revision: number };
}

// A year of trips, typed or pasted one per line, played as a globe with each leg drawn in turn.
export function ReelMaker({ saved, canSave }: { saved: SavedReel | null; canSave: boolean }) {
  const [title, setTitle] = useState(saved?.title ?? defaultReelTitle());
  const [text, setText] = useState(saved?.text ?? "");
  const [revision, setRevision] = useState(saved?.revision ?? 0);
  const [savedFor, setSavedFor] = useState(() => JSON.stringify({ title: saved?.title ?? defaultReelTitle(), text: saved?.text ?? "" }));
  const [error, setError] = useState("");
  const [index, setIndex] = useState<CityIndex | null>(null);
  const [world, setWorld] = useState<ReelWorld | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const saving = useRef(false);
  const playedTo = useRef(0);
  const [video, setVideo] = useState<Video>({ state: "idle" });
  const [videoError, setVideoError] = useState("");
  const making = useRef<AbortController | null>(null);
  useEffect(() => () => making.current?.abort(), []);

  // The city list, the world's outlines and the font the captions use, once.
  useEffect(() => {
    let live = true;
    Promise.all([
      fetch("/reel-cities.json").then((response) => { if (!response.ok) throw new Error("cities"); return response.json() as Promise<CityRow[]>; }),
      ...["coarse", "fine"].map((level) => fetch(`/reel-world-${level}.json`).then((response) => { if (!response.ok) throw new Error("world"); return response.json() as Promise<unknown>; })),
      ...[400, 500, 600].map((weight) => document.fonts?.load(`${weight} 40px "IBM Plex Sans"`)),
    ]).then(([rows, coarse, fine]) => {
      if (!live) return;
      setIndex(cityIndex(rows as CityRow[]));
      setWorld(reelWorld(coarse, fine));
    }).catch(() => { if (live) setLoadFailed(true); });
    return () => { live = false; };
  }, []);

  const parsed = useMemo(() => parseTravelList(text), [text]);
  const resolved = useMemo(() => index ? resolveLegs(parsed.legs, (name) => findCity(index, name)) : { legs: [], notes: [] }, [index, parsed]);
  const timeline = useMemo(() => reelTimeline(title.trim(), resolved.legs), [title, resolved.legs]);
  const notes = useMemo(() => [...parsed.notes, ...resolved.notes].sort((a, b) => a.line - b.line), [parsed.notes, resolved.notes]);
  const shown = Math.min(time, timeline.duration);
  useEffect(() => { playedTo.current = shown; }, [shown]);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (context && world) drawFrame(context, world, timeline, frameAt(timeline, shown));
  }, [world, timeline, shown]);

  // Plays on from where the preview is, at real speed, and stops at the end.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const startedAt = performance.now() - playedTo.current * 1000;
    const step = (now: number) => {
      const next = (now - startedAt) / 1000;
      if (next >= timeline.duration) { setTime(timeline.duration); setPlaying(false); return; }
      setTime(next);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, timeline.duration]);

  // Saved a moment after the last change, as trips are.
  const snapshot = JSON.stringify({ title, text });
  useEffect(() => {
    if (!canSave || snapshot === savedFor) return;
    const timer = setTimeout(async () => {
      if (saving.current) return;
      saving.current = true;
      try {
        const response = await save({ title, text, revision });
        setRevision(response.revision); setSavedFor(snapshot); setError("");
      } catch (cause) {
        setError(cause instanceof TypeError ? "Not saved: no connection. It's saved when you're back online." : cause instanceof Error ? cause.message : "Saving failed.");
      } finally { saving.current = false; }
    }, 1500);
    return () => clearTimeout(timer);
  }, [canSave, snapshot, savedFor, title, text, revision]);

  const play = () => {
    if (playing) { setPlaying(false); return; }
    if (shown >= timeline.duration) { setTime(0); playedTo.current = 0; }
    setPlaying(true);
  };

  // Made once for what the preview shows; saved again as it is until the list or title changes.
  const saveVideo = async () => {
    if (!world) return;
    if (video.state === "ready" && video.timeline === timeline) { await saveFile(video.blob, "video/mp4", video.filename); return; }
    const filename = `${title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "travel-reel"}.mp4`;
    const controller = new AbortController();
    making.current = controller;
    setPlaying(false); setVideoError(""); setVideo({ state: "making", percent: 0 });
    let blob: Blob;
    try {
      let shown = 0;
      blob = await makeReelVideo(world, timeline, { signal: controller.signal, onProgress: (share) => {
        const percent = Math.floor(share * 100);
        if (percent !== shown) { shown = percent; setVideo({ state: "making", percent }); }
      } });
    } catch (cause) {
      setVideo({ state: "idle" });
      if (!controller.signal.aborted) setVideoError(cause instanceof VideoUnsupportedError ? "Video saving needs a newer browser." : "The video couldn't be made.");
      return;
    } finally { if (making.current === controller) making.current = null; }
    setVideo({ state: "ready", blob, timeline, filename });
    await saveFile(blob, "video/mp4", filename);
  };

  return <main className="reel-page">
    <header className="shared-heading"><Link className="brand" href="/"><span className="brand-mark"><Compass size={23} /></span>traveller<span className="brand-dot">.</span></Link><Link className="text-button" href="/">Back to planner</Link></header>
    <h1>Travel reel</h1>
    <div className="reel-layout">
      <section className="reel-editor" aria-label="Trips">
        <label className="field">Title<input value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} /></label>
        <label className="field">Your trips, one per line<textarea value={text} rows={12} maxLength={20_000} placeholder={example} spellCheck={false} onChange={(event) => setText(event.target.value)} /></label>
        {error && <p className="notice error" role="alert">{error}</p>}
        {notes.length > 0 && <ul className="reel-notes" aria-label="Lines to check">{notes.map((note) => <li key={`${note.line}:${note.text}`}>{note.text}</li>)}</ul>}
        {resolved.legs.length > 0 && <>
          <h2>{resolved.legs.length === 1 ? "1 leg" : `${resolved.legs.length} legs`}</h2>
          <ol className="reel-legs">{resolved.legs.map((leg, position) => <li key={position}><strong>{leg.from.name} → {leg.to.name}</strong><span>{modeLabel[leg.mode]} · {formatKm(leg.km)}</span></li>)}</ol>
        </>}
      </section>
      <section className="reel-preview" aria-label="Preview">
        {loadFailed ? <p className="notice error" role="alert">The map couldn&apos;t load. Reload the page to try again.</p>
          : <canvas ref={canvas} width={reelSize.width} height={reelSize.height} role="img" aria-label="Reel preview" className={world ? "" : "loading"} />}
        <div className="reel-controls">
          <button className="button primary small" disabled={!world || video.state === "making"} onClick={play}>{playing ? <Pause size={15} /> : <Play size={15} />}{playing ? "Pause" : "Play"}</button>
          <input type="range" aria-label="Time" min={0} max={timeline.duration} step={0.01} value={shown} disabled={!world} onChange={(event) => { setPlaying(false); setTime(Number(event.target.value)); }} />
          <span className="reel-clock">{clock(shown)} / {clock(timeline.duration)}</span>
        </div>
        <div className="reel-save">
          {video.state === "making"
            ? <><span role="status">Making video… {video.percent}%</span><button className="text-button" onClick={() => making.current?.abort()}>Cancel</button></>
            : <button className="button secondary small" disabled={!world || !resolved.legs.length} onClick={() => void saveVideo()}><Download size={15} />{video.state === "ready" && video.timeline === timeline ? "Save again" : "Save video"}</button>}
        </div>
        {videoError && <p className="notice error" role="alert">{videoError}</p>}
        <p className="quiet reel-credit">Map: Natural Earth · Cities: GeoNames (CC BY 4.0)</p>
      </section>
    </div>
  </main>;
}
