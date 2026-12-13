"""Offline, deterministic lake-loop authoring; never reads user/application data.

Requires the already bundled Pillow/NumPy and a local ffmpeg with libx264.
Original composites and original PNG geometry are retained, never overwritten.
Every temporal term is an integer harmonic of one eight-second period.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "src" / "renderer" / "assets"
TAG = "offline-lake-loop-v2"
W, H, FPS, SECONDS = 1600, 668, 24, 8
N = FPS * SECONDS
START = round(H * .525)


def sha(file: Path) -> str:
    return hashlib.sha256(file.read_bytes()).hexdigest()


def smooth(a: float, b: float, values: np.ndarray) -> np.ndarray:
    t = np.clip((values - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def executable(name: str) -> str:
    supplied = os.environ.get("LAKE_LOOP_" + name.upper())
    candidate = supplied or shutil.which(name)
    if not candidate or not Path(candidate).is_file():
        raise RuntimeError(f"A local {name} is required; this script never downloads one")
    return str(Path(candidate).resolve())


class Lake:
    def __init__(self, day: bool):
        self.day = day
        self.source = ASSETS / ("floating-logo-lake-flow-day.webp" if day else "floating-logo-lake-flow.webp")
        self.provenance = Path(str(self.source) + ".json")
        self.logo = ASSETS / "dashboard-logo-reference.png"
        self.original = np.asarray(Image.open(self.source).convert("RGB").resize((W, H), Image.Resampling.LANCZOS)).copy()
        metadata = json.loads(self.provenance.read_text(encoding="utf-8"))
        placement = metadata["placement"]["logoCanvas"]
        scale_x, scale_y = W / metadata["output"]["width"], H / metadata["output"]["height"]
        lw, lh = round(placement["width"] * scale_x), round(placement["height"] * scale_y)
        mark = Image.open(self.logo).convert("RGB").resize((lw, lh), Image.Resampling.LANCZOS)
        light = np.max(np.asarray(mark), axis=2).astype(np.float32) / 255
        light = np.clip((light - .028) * 1.13, 0, 1)
        mask = Image.fromarray(np.round(np.clip(light * 5, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3.5))
        protected = Image.new("L", (W, H))
        protected.paste(mask, (round(placement["left"] * scale_x), round(placement["top"] * scale_y)))
        self.logo_mask = np.asarray(protected).astype(np.float32) / 255
        self.logo_light = self.logo_mask * np.clip((np.max(self.original, axis=2).astype(np.float32) - 65) / 190, 0, 1)
        # Only the lower lake is remapped. Mountains, sky, camera, crop and mark
        # geometry remain fixed; the existing filament alpha protects the mark.
        self.water = self.original[START:].astype(np.float32)
        self.y, self.x = np.mgrid[START:H, 0:W].astype(np.float32)
        self.depth = smooth(H * .525, H * .96, self.y)
        self.motion_mask = smooth(H * .525, H * .61, self.y) * (1 - self.logo_mask[START:])
        self.phase_x = self.x * .008 + self.y * .139
        self.phase_y = self.x * .024 - self.y * .071
        self.logo_phase = np.arange(W, dtype=np.float32)[None, :] * .012 - np.arange(H, dtype=np.float32)[:, None] * .017
        self.reflection_mask = smooth(H * .66, H * .73, self.y) * np.exp(-((self.x / W - .5) / .19) ** 2) * np.clip(1 - (self.y / H - .66) / .36, 0, 1)

    def frame(self, index: int) -> np.ndarray:
        # modulo makes the synthetic endpoint byte-identical; the encoded video
        # uses only [0,N), so there is no duplicated final-frame pause.
        phase = 2 * math.pi * ((index % N) / N)
        if index % N == 0:
            return self.original.copy()
        amp = .24 + .86 * self.depth
        dx = ((np.sin(self.phase_x + phase) - np.sin(self.phase_x)) * amp
              + (np.sin(self.y * .071 - 2 * phase) - np.sin(self.y * .071)) * (.15 + .35 * self.depth)) * self.motion_mask
        dy = (np.sin(self.phase_y - phase) - np.sin(self.phase_y)) * (.08 + .16 * self.depth) * self.motion_mask
        sx = np.clip(self.x + dx, 0, W - 1.001)
        sy = np.clip(self.y - START + dy, 0, H - START - 1.001)
        x0, y0 = sx.astype(np.int32), sy.astype(np.int32)
        fx, fy = (sx - x0)[..., None], (sy - y0)[..., None]
        upper = self.water[y0, x0] * (1 - fx) + self.water[y0, x0 + 1] * fx
        lower = self.water[y0 + 1, x0] * (1 - fx) + self.water[y0 + 1, x0 + 1] * fx
        moved = upper * (1 - fy) + lower * fy
        light = 1 + .018 * (np.sin(self.y * .16 + 2 * phase) - np.sin(self.y * .16)) * self.reflection_mask
        moved *= light[..., None]
        result = self.original.astype(np.float32)
        result[START:] = moved
        # A quiet light flow travels through the existing PNG's strands only;
        # no new mark, contour, logo rotation or camera movement is introduced.
        gain = 1 + .010 * (np.sin(self.logo_phase + phase) - np.sin(self.logo_phase)) * self.logo_light
        result *= gain[..., None]
        return np.clip(np.rint(result), 0, 255).astype(np.uint8)


def difference(first: np.ndarray, second: np.ndarray) -> dict:
    d = np.abs(first.astype(np.int16) - second.astype(np.int16))
    return {"mae_8bit": float(d.mean()), "p99_8bit": float(np.percentile(d, 99)), "max_8bit": int(d.max()), "changed_pixel_fraction": float(np.any(d != 0, axis=2).mean())}


def save_samples(lake: Lake, folder: Path) -> dict:
    folder.mkdir()
    samples = {"first": lake.frame(0), "quarter": lake.frame(N // 4), "middle": lake.frame(N // 2), "last": lake.frame(N - 1), "endpoint": lake.frame(N)}
    for label, pixels in samples.items():
        Image.fromarray(pixels).save(folder / (label + ".png"))
    contact = Image.new("RGB", (800 * 2, 360 * 2), "#111923")
    draw = ImageDraw.Draw(contact)
    for j, label in enumerate(["first", "quarter", "middle", "last"]):
        x, y = j % 2 * 800, j // 2 * 360
        contact.paste(Image.fromarray(samples[label]).resize((800, 334), Image.Resampling.LANCZOS), (x, y + 26))
        draw.text((x + 10, y + 8), f"{'DAY' if lake.day else 'NIGHT'} | {label} | 8 s / 24 fps", fill="white")
    contact.save(folder / "contactsheet.jpg", quality=92)
    delta = np.abs(samples["last"].astype(np.int16) - samples["first"].astype(np.int16))
    Image.fromarray(np.clip(delta * 12, 0, 255).astype(np.uint8)).save(folder / "seam-difference-x12.png")
    report = {
        "raw_period_endpoint_vs_first": difference(samples["endpoint"], samples["first"]),
        "raw_loop_step_last_to_first": difference(samples["last"], samples["first"]),
        "raw_adjacent_penultimate_to_last": difference(lake.frame(N - 2), samples["last"]),
        "raw_first_to_middle": difference(samples["first"], samples["middle"]),
        "stable_upper_sky_band_first_to_middle": difference(samples["first"][:round(H * .17)], samples["middle"][:round(H * .17)]),
        "limitations": "Frame/byte evidence only. A contact sheet does not establish playback smoothness, GPU cost or reduced-motion UI behavior.",
    }
    (folder / "raw-loop-evidence.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def decode_frame(ffmpeg: str, file: Path, index: int) -> np.ndarray:
    result = subprocess.run([ffmpeg, "-v", "error", "-i", str(file), "-vf", f"select=eq(n\\,{index})", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], check=True, capture_output=True)
    return np.frombuffer(result.stdout, dtype=np.uint8).reshape(H, W, 3).copy()


def render(lake: Lake, folder: Path, raw_evidence: dict) -> dict:
    ffmpeg, ffprobe = executable("ffmpeg"), executable("ffprobe")
    output = ASSETS / ("floating-logo-lake-loop-day.mp4" if lake.day else "floating-logo-lake-loop.mp4")
    if output.exists() or Path(str(output) + ".json").exists():
        raise RuntimeError(f"Existing loop retained; choose a new asset name before rebuilding: {output}")
    # Encode into the unique evidence directory first. Only a verified complete
    # file may be promoted into renderer assets, never a partial ffmpeg output.
    candidate = folder / output.name
    args = [ffmpeg, "-hide_banner", "-loglevel", "warning", "-nostdin", "-n", "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{W}x{H}", "-framerate", str(FPS), "-i", "pipe:0",
            "-an", "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-c:v", "libx264", "-preset", "slow", "-qp", "7", "-x264-params", "ipratio=1:pbratio=1:aq-mode=0", "-threads", "4", "-pix_fmt", "yuv420p", "-profile:v", "high", "-level:v", "4.1",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
            "-r", str(FPS), "-g", str(N), "-keyint_min", str(N), "-sc_threshold", "0", "-video_track_timescale", "24000", "-movflags", "+faststart", "-map_metadata", "-1", str(candidate)]
    started = time.monotonic()
    with (folder / "ffmpeg-encode.log").open("wb") as log:
        child = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log)
        try:
            for frame in range(N):
                child.stdin.write(lake.frame(frame).tobytes())
                if frame % 24 == 0:
                    print(json.dumps({"theme": "day" if lake.day else "night", "frame": frame, "total": N}), flush=True)
        finally:
            child.stdin.close()
        if child.wait() != 0:
            raise RuntimeError("Local ffmpeg failed; partial generated output retained for inspection")
    probe = json.loads(subprocess.run([ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(candidate)], check=True, capture_output=True, text=True).stdout)
    video = [item for item in probe["streams"] if item["codec_type"] == "video"]
    assert len(video) == 1 and video[0]["codec_name"] == "h264" and video[0]["pix_fmt"] == "yuv420p"
    assert not any(item["codec_type"] == "audio" for item in probe["streams"])
    assert video[0]["width"] == W and video[0]["height"] == H and int(video[0]["nb_frames"]) == N
    assert abs(float(probe["format"]["duration"]) - SECONDS) < .001
    assert candidate.stat().st_size <= 6 * 1024 * 1024, "Generated loop exceeds the declared 6 MiB ceiling"
    decoded = {"first": decode_frame(ffmpeg, candidate, 0), "middle": decode_frame(ffmpeg, candidate, N // 2), "penultimate": decode_frame(ffmpeg, candidate, N - 2), "last": decode_frame(ffmpeg, candidate, N - 1)}
    for label in ["first", "middle", "last"]:
        Image.fromarray(decoded[label]).save(folder / ("encoded-" + label + ".png"))
    contact = Image.new("RGB", (800 * 3, 360), "#111923")
    draw = ImageDraw.Draw(contact)
    for j, label in enumerate(["first", "middle", "last"]):
        contact.paste(Image.fromarray(decoded[label]).resize((800, 334), Image.Resampling.LANCZOS), (j * 800, 26))
        draw.text((j * 800 + 10, 8), f"DECODED {'DAY' if lake.day else 'NIGHT'} | {label}", fill="white")
    contact.save(folder / "encoded-contactsheet.jpg", quality=92)
    seam = difference(decoded["last"], decoded["first"])
    adjacent = difference(decoded["penultimate"], decoded["last"])
    if output.exists() or Path(str(output) + ".json").exists():
        raise RuntimeError("Asset target appeared during rendering; verified candidate retained without overwrite")
    shutil.copyfile(candidate, output)
    report = {
        "generator": TAG, "theme": "light" if lake.day else "dark", "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "method": "Offline deterministic CPU periodic water remap and original-PNG filament light modulation; existing static composite is the exact first frame before codec compression; no AI/API/network/GPU shader.",
        "sourceComposite": {"path": lake.source.relative_to(ROOT).as_posix(), "sha256": sha(lake.source)},
        "sourceProvenance": {"path": lake.provenance.relative_to(ROOT).as_posix(), "sha256": sha(lake.provenance)},
        "sourceLogo": {"path": lake.logo.relative_to(ROOT).as_posix(), "sha256": sha(lake.logo), "geometryPreserved": True},
        "output": {"path": output.relative_to(ROOT).as_posix(), "sha256": sha(output), "bytes": output.stat().st_size, "durationSeconds": SECONDS, "width": W, "height": H, "fps": FPS, "frames": N, "codec": "h264", "profile": video[0]["profile"], "pixelFormat": "yuv420p", "audioStreams": 0, "fastStart": True},
        "encoding": {"quantizer": 7, "equalIpBpQuantization": True, "adaptiveQuantization": False, "gopFrames": N, "preset": "slow", "reason": "One GOP and equal fixed quantization reduce compression-texture resets in a nearly static loop; decoded residual is measured, not assumed zero."},
        "loop": {"periodicPhase": "2*pi*(frameIndex % 192)/192; all temporal frequencies are integer harmonics", "duplicateFinalFrame": False, "rawEvidence": raw_evidence, "decodedLastToFirst": seam, "decodedPenultimateToLast": adjacent, "decodedSeamToAdjacentMaeRatio": seam["mae_8bit"] / max(.0001, adjacent["mae_8bit"]), "decodedFirstVsRawFirst": difference(decoded["first"], lake.frame(0))},
        "runtimeContract": ["Static WebP is the reduced-motion/failure/default fallback", "Stop nonessential video offscreen, on hidden document and when paused", "No sound or user generation channel", "Keep original camera/crop/logo composition and all business UI unchanged"],
        "verification": {"ffprobe": probe, "evidenceDirectory": folder.relative_to(ROOT).as_posix(), "renderSeconds": round(time.monotonic() - started, 2), "nativePlaybackReviewed": False, "macPlaybackTested": False, "uiReducedMotionCapture": False},
    }
    Path(str(output) + ".json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (folder / "verification.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"complete": True, "output": report["output"], "seam": report["loop"]["decodedLastToFirst"]}), flush=True)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--render", action="store_true", help="Encode new, never-overwritten final loops after generating the samples")
    parser.add_argument("--theme", choices=["day", "night", "both"], default="both")
    args = parser.parse_args()
    evidence = ROOT / "artifacts" / "lake-loop-20261214"
    evidence.mkdir(exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="render-" if args.render else "samples-", dir=evidence))
    print(json.dumps({"evidence": run.relative_to(ROOT).as_posix(), "network": False, "userDataAccess": False}), flush=True)
    for day in ([True, False] if args.theme == "both" else [args.theme == "day"]):
        lake = Lake(day)
        folder = run / ("day" if day else "night")
        raw = save_samples(lake, folder)
        if args.render:
            render(lake, folder, raw)
        else:
            print(json.dumps({"theme": "day" if day else "night", "rawEvidence": raw}), flush=True)


if __name__ == "__main__":
    main()
