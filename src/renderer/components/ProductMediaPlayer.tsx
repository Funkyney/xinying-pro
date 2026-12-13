import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type AudioHTMLAttributes, type Ref, type VideoHTMLAttributes } from "react";
import { createReactPlayer } from "react-player/ReactPlayer";
import type { VideoElementProps } from "react-player/types";

// ReactPlayer 3.4 publicly exports ./* subpaths. Its real Player engine owns
// playback/volume/rate/events; limit its entries to native media, not providers
// that might fetch a remote SDK. Native entries retain exact opaque lease URLs.
// 3.4's Player intentionally filters attributes, so config.html carries the
// remaining accessibility/poster attributes to the actual native element.
const VideoElement = forwardRef<HTMLVideoElement, VideoElementProps>(function VideoElement({ config, ...managed }, ref) {
  return <video {...config as VideoHTMLAttributes<HTMLVideoElement>} {...managed} ref={ref} />;
});
const AudioElement = forwardRef<HTMLVideoElement, VideoElementProps>(function AudioElement({ config, ...managed }, ref) {
  // The upstream factory types its ref as HTMLVideoElement even for its own
  // audio fallback. Both expose the HTMLMediaElement interface used by Player.
  return <audio {...config as AudioHTMLAttributes<HTMLAudioElement>} {...managed as AudioHTMLAttributes<HTMLAudioElement>} ref={ref as Ref<HTMLAudioElement>} />;
});
const entry = (player: typeof VideoElement) => ({ key: "html", name: "Product native media", canPlay: () => true, player });
const VideoPlayer = createReactPlayer([entry(VideoElement)], entry(VideoElement));
const AudioPlayer = createReactPlayer([entry(AudioElement)], entry(AudioElement));

export interface ProductMediaPlayerProps extends Omit<VideoHTMLAttributes<HTMLVideoElement>, "src"> {
  src: string;
  kind: "video" | "audio";
  playing?: boolean;
  volume?: number;
  playbackRate?: number;
  onReady?(): void;
  onStart?: VideoElementProps["onPlay"];
}

/** Exact source in, native HTMLMediaElement ref out. Does not acquire a lease,
 * change URLs, transcode, download, probe, upload, or submit generation. */
export const ProductMediaPlayer = forwardRef<HTMLMediaElement, ProductMediaPlayerProps>(function ProductMediaPlayer({ kind, src, playing, volume, playbackRate, onReady, onStart, ...attributes }, forwardedRef) {
  const native = useRef<HTMLVideoElement | null>(null);
  const userPlayback = useRef({ volume: 1, rate: 1 });
  useImperativeHandle(forwardedRef, () => native.current!, [src, kind]);
  useLayoutEffect(() => {
    const element = native.current;
    return () => {
      // Release decoders and opaque token-backed requests before the owner
      // revokes its lease. The owner still performs the unchanged close IPC.
      if (element?.getAttribute("src")) { element.pause(); element.removeAttribute("src"); element.load(); }
    };
  }, [src, kind]);
  const Player = kind === "audio" ? AudioPlayer : VideoPlayer;
  return <Player key={`${kind}:${src}`} {...attributes} ref={native} src={src} playing={playing} volume={volume ?? userPlayback.current.volume} playbackRate={playbackRate ?? userPlayback.current.rate}
    onVolumeChange={event => { userPlayback.current.volume = event.currentTarget.volume; attributes.onVolumeChange?.(event); }}
    onRateChange={event => { userPlayback.current.rate = event.currentTarget.playbackRate; attributes.onRateChange?.(event); }}
    onReady={onReady} onStart={onStart} width={attributes.width ?? "100%"} height={attributes.height ?? (kind === "audio" ? 48 : "100%")}
    config={{ html: { ...attributes, "data-media-engine": "react-player", "data-media-kind": kind } }} />;
});
