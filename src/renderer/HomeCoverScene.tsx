import { useEffect, useRef, useState } from "react";
import { defaultHomeCoverState, type HomeCoverApi, type HomeCoverState, type HomeCoverTheme } from "../shared/home-cover";

export function homeCoverApi(): HomeCoverApi | undefined {
  return window.xinying?.homeCover;
}
/** Revision-ordered reads protect an import/change event from a stale get(). */
export function useHomeCoverConfiguration(api: HomeCoverApi | undefined) {
  const [state, setState] = useState<HomeCoverState | null>(null), [error, setError] = useState("");
  const mounted = useRef(false), sequence = useRef(0);
  const accept = (next: HomeCoverState) => {
    if (mounted.current && next?.schemaVersion === 1) setState(previous => !previous || next.revision >= previous.revision ? next : previous);
  };
  const reload = async () => {
    const current = ++sequence.current;
    try {
      if (!api) throw Error("当前窗口暂不支持本地封面设置");
      const next = await api.get(); if (mounted.current && current === sequence.current) { accept(next); setError(""); }
    } catch { if (mounted.current && current === sequence.current) setError("封面设置暂时无法读取，首页仍使用默认封面。请重试。"); }
  };
  useEffect(() => {
    mounted.current = true; setState(null); setError("");
    const off = api?.onChanged?.(accept); if (api) void reload();
    return () => { mounted.current = false; sequence.current++; off?.(); };
  }, [api]);
  return { state, error, reload, accept };
}

function customUrl(url: string | undefined): string | undefined {
  return url && /^xinying-home-cover:\/\/asset\/[a-f0-9-]{36}(?:\/poster)?$/.test(url) ? url : undefined;
}
function usePlaybackAllowed(active: boolean, api?: HomeCoverApi) {
  const [reduced, setReduced] = useState(() => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden"), [nativeVisible, setNativeVisible] = useState(true);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)"), update = () => setReduced(Boolean(query?.matches));
    update(); query?.addEventListener("change", update);
    const visibility = () => setVisible(document.visibilityState !== "hidden"); document.addEventListener("visibilitychange", visibility);
    const off = api?.onVisibility?.(setNativeVisible);
    return () => { query?.removeEventListener("change", update); document.removeEventListener("visibilitychange", visibility); off?.(); };
  }, [api]);
  return { reduced, play: active && visible && nativeVisible && !reduced,
    pausedReason: !active ? "当前页面未激活，已暂停" : !visible || !nativeVisible ? "窗口不可见，已暂停" : "动态封面已暂停" };
}

export interface HomeCoverPlaybackState {
  status: "static" | "loading" | "playing" | "paused" | "reduced" | "failed";
  reason: string;
}
export interface HomeCoverSceneProps {
  theme: HomeCoverTheme; state?: HomeCoverState | null; api?: HomeCoverApi;
  builtinImage: string; builtinLoop?: string; alt: string; className?: string;
  active?: boolean; width?: number; height?: number; onFallback?(): void;
  onPlaybackState?(state: HomeCoverPlaybackState): void;
}
/** Replaces only the original scene img, with the same class and box geometry. */
export function HomeCoverScene({ theme, state, api = homeCoverApi(), ...props }: HomeCoverSceneProps) {
  const loaded = useHomeCoverConfiguration(state ? undefined : api), current = state ?? loaded.state ?? defaultHomeCoverState();
  const choice = current[theme];
  // An explicit save/reset is a fresh playback attempt even when the default
  // URL and choice are unchanged; a previous decode failure must not latch it.
  return <SceneMedia key={`${theme}:${current.revision}:${choice.mode}:${choice.asset?.id ?? "builtin"}:${choice.dynamic}`} {...props} choice={choice} api={api} />;
}

function SceneMedia({ choice, api, builtinImage, builtinLoop, alt, className = "floating-home-scene", active = true, width = 2400, height = 1000, onFallback, onPlaybackState }: Omit<HomeCoverSceneProps, "theme" | "state"> & { choice: HomeCoverState["light"] }) {
  const playback = usePlaybackAllowed(active, api), video = useRef<HTMLVideoElement>(null), [videoFailure, setVideoFailure] = useState(""), [imageFailed, setImageFailed] = useState(false), [inView, setInView] = useState(true);
  const [nativePlayback, setNativePlayback] = useState<{ source: string; status: "loading" | "playing" | "paused" }>({ source: "", status: "loading" });
  const playbackListener = useRef(onPlaybackState), lastPlayback = useRef("");
  playbackListener.current = onPlaybackState;
  const custom = choice.mode === "custom" ? choice.asset : null;
  const poster = customUrl(custom?.posterUrl), customSource = customUrl(custom?.url);
  const dynamic = choice.dynamic && choice.mode !== "builtin-static";
  const videoSource = !videoFailure && dynamic && !playback.reduced ? custom?.kind === "video" ? customSource : !custom ? builtinLoop : undefined : undefined;
  // Animated WebP/APNG still enter as images. Freeze them to the decoded poster
  // whenever motion is disabled or the window/page is not visible, just as video.
  const imageSource = imageFailed ? builtinImage : custom ? custom.kind === "image" && dynamic && playback.play ? customSource ?? builtinImage : poster ?? builtinImage : builtinImage;
  useEffect(() => {
    const node = video.current; if (!node) return;
    let current = true, pending = false, interruptedRetries = 0;
    let retry: number | undefined;
    const fail = (error: unknown) => {
      pending = false; if (!current || video.current !== node) return;
      if (error && typeof error === "object" && "name" in error && error.name === "AbortError") {
        // pause/load/visibility can interrupt play without a decoding failure.
        // Retry once in this visible epoch, never spin or latch static forever.
        if (interruptedRetries++ === 0) retry = window.setTimeout(attempt, 0);
        return;
      }
      setVideoFailure(error && typeof error === "object" && "name" in error && error.name === "NotAllowedError"
        ? "系统阻止自动播放，已显示静态封面" : "动态封面无法播放，已显示静态封面"); onFallback?.();
    };
    const attempt = () => {
      if (!current || video.current !== node || !playback.play || !inView || pending) return;
      node.muted = true;
      if (!node.paused && !node.ended) return;
      pending = true;
      setNativePlayback(previous => previous.source === videoSource && previous.status === "loading" ? previous : { source: videoSource ?? "", status: "loading" });
      try { void Promise.resolve(node.play()).then(() => { pending = false; }, fail); } catch (error) { fail(error); }
    };
    if (playback.play && inView) {
      node.addEventListener("loadeddata", attempt); node.addEventListener("canplay", attempt); attempt();
    } else {
      node.pause(); setNativePlayback({ source: videoSource ?? "", status: "paused" });
    }
    return () => {
      current = false; if (retry !== undefined) window.clearTimeout(retry);
      node.removeEventListener("loadeddata", attempt); node.removeEventListener("canplay", attempt); node.pause();
    };
  }, [videoSource, playback.play, inView]);
  useEffect(() => {
    const node = video.current; if (!node) return;
    let observing = true;
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (observing && video.current === node) setInView(entries.some(entry => entry.isIntersecting));
    });
    observer?.observe(node);
    // React owns src. Clearing it here also clears the NEW source on a reused
    // element, or the still-mounted source during StrictMode effect replay.
    // Pause/disconnect releases active work; DOM removal releases the source.
    return () => { observing = false; observer?.disconnect(); node.pause(); };
  }, [videoSource]);
  let playbackState: HomeCoverPlaybackState;
  if (!dynamic) playbackState = { status: "static", reason: "动态封面已关闭" };
  else if (playback.reduced) playbackState = { status: "reduced", reason: "系统已启用减少动态效果，显示静态画面" };
  else if (videoFailure || imageFailed) playbackState = { status: "failed", reason: videoFailure || "封面读取失败，已使用默认画面" };
  else if (!videoSource) playbackState = { status: "static", reason: custom ? "当前使用图片封面" : "当前没有可播放的动态封面" };
  else if (!playback.play || !inView) playbackState = { status: "paused", reason: !inView ? "封面未进入可视区域，已暂停" : playback.pausedReason };
  else if (nativePlayback.source === videoSource && nativePlayback.status === "playing") playbackState = { status: "playing", reason: "动态封面正在播放" };
  else if (nativePlayback.source === videoSource && nativePlayback.status === "paused") playbackState = { status: "paused", reason: "动态封面已暂停，等待继续播放" };
  else playbackState = { status: "loading", reason: "正在载入动态封面" };
  useEffect(() => {
    const key = `${playbackState.status}:${playbackState.reason}`;
    if (!playbackListener.current) { lastPlayback.current = ""; return; }
    if (lastPlayback.current !== key) { lastPlayback.current = key; playbackListener.current(playbackState); }
  }, [playbackState.status, playbackState.reason, Boolean(onPlaybackState)]);
  const phase = (status: "loading" | "playing" | "paused") => setNativePlayback(previous => previous.source === videoSource && previous.status === status ? previous : { source: videoSource ?? "", status });
  const style = { objectPosition: `${choice.position.x}% ${choice.position.y}%` };
  return videoSource ? <video ref={video} className={className} src={videoSource} poster={poster ?? builtinImage} width={width} height={height} style={style}
    autoPlay={playback.play && inView} muted loop playsInline preload="metadata" aria-label={alt}
    onPlaying={() => { if (playback.play && inView) phase("playing"); }} onTimeUpdate={event => { if (playback.play && inView && !event.currentTarget.paused && !event.currentTarget.ended && event.currentTarget.currentTime > 0) phase("playing"); }}
    onLoadStart={() => phase("loading")} onWaiting={() => phase("loading")} onPause={event => { if (event.currentTarget.paused) phase("paused"); }}
    onError={event => { if (event.currentTarget.error?.code === 1) phase("paused"); else { setVideoFailure("动态封面读取或解码失败，已显示静态封面"); onFallback?.(); } }} />
    : <img className={className} src={imageSource} alt={alt} width={width} height={height} style={style} decoding="async" fetchPriority="high"
      onError={() => { if (!imageFailed) { setImageFailed(true); onFallback?.(); } }} />;
}
