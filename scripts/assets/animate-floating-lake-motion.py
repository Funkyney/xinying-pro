"""Visible, offline lake motion v3. Original stills/v2 loops are never replaced.

This is a local motion-design composite, not AI-generated footage. A stationary
camera, original PNG silhouette, shoreline and boats stay fixed. Only water and
filament illumination move. All time terms are integer harmonics of eight seconds.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import math
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SPEC = importlib.util.spec_from_file_location("lake_v2", Path(__file__).with_name("animate-floating-lake-loop.py"))
v2 = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(v2)
ROOT, ASSETS = v2.ROOT, v2.ASSETS
W, H, FPS, SECONDS, N, START = v2.W, v2.H, v2.FPS, v2.SECONDS, v2.N, v2.START


class VisibleLake(v2.Lake):
    def __init__(self, day: bool):
        super().__init__(day)
        meta = json.loads(self.provenance.read_text(encoding="utf-8"))
        placement = meta["placement"]["logoCanvas"]
        sx, sy = W / meta["output"]["width"], H / meta["output"]["height"]
        mark = Image.open(self.logo).convert("RGB").resize((round(placement["width"] * sx), round(placement["height"] * sy)), Image.Resampling.LANCZOS)
        raw = np.asarray(mark).astype(np.float32)
        light = np.clip((raw.max(axis=2) / 255 - .028) * 1.13, 0, 1)
        # True continuous strands, not a filled-in icon: light travels through
        # the supplied PNG, while its silhouette and empty interior do not move.
        strands = Image.fromarray(np.round(np.clip(light ** .55 * 1.12, 0, 1) * 255).astype(np.uint8))
        coverage = Image.new("L", (W, H))
        coverage.paste(strands, (round(placement["left"] * sx), round(placement["top"] * sy)))
        self.strands = np.asarray(coverage).astype(np.float32) / 255
        yy, xx = np.mgrid[:H, :W].astype(np.float32)
        self.strand_phase = np.arctan2((yy - H * .435) * 1.05, xx - W * .5)
        self.filament = self.strands * np.clip((self.original.max(axis=2).astype(np.float32) - 38) / 180, 0, 1)
        soft = coverage.filter(ImageFilter.GaussianBlur(6))
        self.filament_halo = np.asarray(soft).astype(np.float32) / 255

        # These are masks in the unmodified 2400x1000 source photograph.
        # Keep hulls, oars and people rigid; soft edges avoid a still-water seam.
        boats = Image.new("L", (W, H))
        draw = ImageDraw.Draw(boats)
        polygons = [
            [(650, 725), (810, 710), (810, 677), (857, 677), (864, 697), (922, 684), (934, 656), (988, 661), (991, 696), (1040, 697), (1035, 751), (948, 780), (849, 808), (718, 804), (700, 761), (650, 750)],
            [(154, 533), (287, 531), (287, 560), (154, 563)],
            [(1184, 521), (1240, 520), (1244, 542), (1184, 543)],
            [(1067, 550), (1092, 540), (1160, 549), (1166, 581), (1067, 586)],
            [(1660, 549), (1741, 548), (1749, 586), (1660, 591)],
        ]
        for polygon in polygons:
            draw.polygon([(round(x * sx), round(y * sy)) for x, y in polygon], fill=255)
        boats = boats.filter(ImageFilter.GaussianBlur(4.5))
        self.boat_mask = np.asarray(boats).astype(np.float32) / 255
        self.water_gate = v2.smooth(H * .538, H * .61, self.y) * (1 - self.logo_mask[START:]) * (1 - self.boat_mask[START:])
        self.reflection_gate = v2.smooth(H * .666, H * .705, self.y) * np.exp(-((self.x / W - .50) / .16) ** 4) * np.clip((1 - self.y / H) / .30, 0, 1)
        self.water_detail = np.clip((self.water.max(axis=2) - self.water.min(axis=2)) / 100, .15, 1)

    def frame(self, index: int) -> np.ndarray:
        phase = 2 * math.pi * ((index % N) / N)
        # Broad slow drift + shorter travelling capillary waves; never transform
        # the camera, terrain or whole image. Depth grows toward the foreground.
        dx = ((1.1 + 4.1 * self.depth) * np.sin(self.y * .105 + self.x * .004 - 2 * phase)
              + (0.35 + 1.15 * self.depth) * np.sin(self.y * .245 - self.x * .009 - 3 * phase)) * self.water_gate
        dy = ((.45 + 1.15 * self.depth) * np.sin(self.y * .13 + self.x * .006 - 2 * phase)
              + .32 * np.sin(self.x * .024 - self.y * .07 - 3 * phase)) * self.water_gate
        # Broader horizontal bands break the mirrored mark like real ripples;
        # its top stays anchored at the original logo's waterline.
        dx += 3.8 * np.sin(self.y * .28 - 2 * phase) * self.reflection_gate * self.water_gate
        sx = np.clip(self.x + dx, 0, W - 1.001)
        sy = np.clip(self.y - START + dy, 0, H - START - 1.001)
        x0, y0 = sx.astype(np.int32), sy.astype(np.int32)
        fx, fy = (sx - x0)[..., None], (sy - y0)[..., None]
        upper = self.water[y0, x0] * (1 - fx) + self.water[y0, x0 + 1] * fx
        lower = self.water[y0 + 1, x0] * (1 - fx) + self.water[y0 + 1, x0 + 1] * fx
        moved = upper * (1 - fy) + lower * fy
        ripple = (np.sin(self.y * .193 + self.x * .009 - 2 * phase)
                  + .45 * np.sin(self.y * .361 - self.x * .018 - 3 * phase))
        # Local light catches the actual photographed ripples; never a uniform
        # whole-frame brightness pulse. More restrained in bright daylight.
        glint = (4.3 if self.day else 2.6) * ripple * (.25 + .75 * self.depth) * self.water_gate * self.water_detail
        moved += glint[..., None] * np.array([.80, .96, 1.0], dtype=np.float32)
        reflection = 1 + .12 * np.sin(self.y * .21 - 2 * phase) * self.reflection_gate * self.water_gate
        moved *= reflection[..., None]
        result = self.original.astype(np.float32)
        result[START:] = moved
        # Two travelling highlights reveal the light-ribbon strands. The mark
        # does NOT rotate: only luminance follows its original loop contour.
        crest = np.exp((np.cos(self.strand_phase - phase) - 1) * 6)
        second = np.exp((np.cos(self.strand_phase - phase + math.pi) - 1) * 10)
        # Daylight retains the previously approved pearl-white base. The local
        # halo carries the moving peak even where a strand's white core clips.
        baseline, peak, secondary = (-.10, .40, .12) if self.day else (-.20, .45, .18)
        filament_gain = 1 + (baseline + peak * crest + secondary * second) * self.filament
        result *= filament_gain[..., None]
        if self.day:
            result += (10 * self.filament_halo * (crest + .3 * second))[..., None] * np.array([.85, .96, 1], dtype=np.float32)
        return np.clip(np.rint(result), 0, 255).astype(np.uint8)


def samples(lake: VisibleLake, folder: Path) -> dict:
    folder.mkdir()
    frames = {"first": lake.frame(0), "quarter": lake.frame(N // 4), "middle": lake.frame(N // 2), "last": lake.frame(N - 1), "endpoint": lake.frame(N)}
    for name, pixels in frames.items():
        Image.fromarray(pixels).save(folder / (name + ".png"))
    # Full-period preview at 12fps (640px), no inter-frame palette changes.
    preview = [Image.fromarray(lake.frame(i)).resize((640, 267), Image.Resampling.LANCZOS) for i in range(0, N, 2)]
    palette = Image.new("RGB", (640 * 4, 267))
    for j in range(4):
        palette.paste(preview[j * 24], (640 * j, 0))
    palette = palette.quantize(colors=192)
    indexed = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in preview]
    indexed[0].save(folder / "motion-preview.gif", save_all=True, append_images=indexed[1:], duration=83, loop=0, optimize=False, disposal=1)
    indexed[0].save(folder / "motion-preview-3s.gif", save_all=True, append_images=indexed[1:36], duration=83, loop=0, optimize=False, disposal=1)
    contact = Image.new("RGB", (1280, 590), "#151b24")
    draw = ImageDraw.Draw(contact)
    for i, name in enumerate(["first", "quarter", "middle", "last"]):
        x, y = (i % 2) * 640, (i // 2) * 295
        contact.paste(Image.fromarray(frames[name]).resize((640, 267), Image.Resampling.LANCZOS), (x, y + 26))
        draw.text((x + 12, y + 8), f"{'DAY' if lake.day else 'NIGHT'} visible motion | {name}", fill="white")
    contact.save(folder / "contactsheet.jpg", quality=92)
    rois = {"lake": (slice(round(H * .72), round(H * .95)), slice(round(W * .69), round(W * .93))),
            "logo": (slice(round(H * .19), round(H * .65)), slice(round(W * .34), round(W * .64))),
            "sky": (slice(0, round(H * .16)), slice(0, W)),
            "foreground_boat_core": (slice(round(H * .728), round(H * .755)), slice(round(W * .329), round(W * .407)))}
    report = {
        "periodEndpointVsFirst": v2.difference(frames["endpoint"], frames["first"]),
        "lastToFirst": v2.difference(frames["last"], frames["first"]),
        "penultimateToLast": v2.difference(lake.frame(N - 2), frames["last"]),
        "firstToMiddle": v2.difference(frames["first"], frames["middle"]),
        "regionFirstToQuarter": {name: v2.difference(frames["first"][roi], frames["quarter"][roi]) for name, roi in rois.items()},
        "previewWidth": 640,
        "limitations": "Pixel differences prove motion, not beauty or native rendering smoothness. Visual/native review still required.",
    }
    (folder / "raw-motion-evidence.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def render(lake: VisibleLake, folder: Path, evidence: dict) -> dict:
    ffmpeg, ffprobe = v2.executable("ffmpeg"), v2.executable("ffprobe")
    name = f"floating-logo-lake-motion-{'day' if lake.day else 'night'}.mp4"
    output = ASSETS / name
    metadata_path = Path(str(output) + ".json")
    if output.exists() or metadata_path.exists():
        raise RuntimeError("Existing generated assets retained; use a new filename for any iteration")
    candidate = folder / name
    args = [ffmpeg, "-hide_banner", "-loglevel", "warning", "-nostdin", "-n", "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{W}x{H}", "-framerate", str(FPS), "-i", "pipe:0",
            "-an", "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-c:v", "libx264", "-preset", "slow", "-qp", "12", "-x264-params", "ipratio=1:pbratio=1:aq-mode=0", "-threads", "4", "-pix_fmt", "yuv420p", "-profile:v", "high", "-level:v", "4.1",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv", "-r", str(FPS), "-g", str(N), "-keyint_min", str(N), "-sc_threshold", "0", "-video_track_timescale", "24000", "-movflags", "+faststart", "-map_metadata", "-1", str(candidate)]
    started = time.monotonic()
    with (folder / "encode.log").open("wb") as log:
        child = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log)
        try:
            for i in range(N):
                child.stdin.write(lake.frame(i).tobytes())
                if i % FPS == 0:
                    print(json.dumps({"theme": "day" if lake.day else "night", "frame": i, "total": N}), flush=True)
        finally:
            child.stdin.close()
        if child.wait() != 0:
            raise RuntimeError("Local encoding failed; incomplete candidate retained in evidence, not promoted")
    probe = json.loads(subprocess.run([ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(candidate)], check=True, capture_output=True, text=True).stdout)
    videos = [s for s in probe["streams"] if s["codec_type"] == "video"]
    assert len(videos) == 1 and len(probe["streams"]) == 1
    video = videos[0]
    assert video["codec_name"] == "h264" and video["pix_fmt"] == "yuv420p"
    assert video["width"] == W and video["height"] == H and int(video["nb_frames"]) == N
    assert abs(float(probe["format"]["duration"]) - SECONDS) < .001
    assert candidate.stat().st_size <= 8 * 1024 * 1024
    decoded = {label: v2.decode_frame(ffmpeg, candidate, i) for label, i in [("first", 0), ("quarter", N // 4), ("last", N - 1), ("penultimate", N - 2)]}
    report = {
        "generator": "offline-visible-lake-motion-v3", "theme": "light" if lake.day else "dark", "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "method": "Local periodic photographed-water remap, local glints, anchored reflection ripples and travelling illumination on original PNG strands. No AI/API/network.",
        "sourceComposite": {"path": lake.source.relative_to(ROOT).as_posix(), "sha256": v2.sha(lake.source)},
        "sourceLogo": {"path": lake.logo.relative_to(ROOT).as_posix(), "sha256": v2.sha(lake.logo), "geometryPreserved": True},
        "output": {"path": output.relative_to(ROOT).as_posix(), "sha256": v2.sha(candidate), "bytes": candidate.stat().st_size, "width": W, "height": H, "fps": FPS, "frames": N, "durationSeconds": SECONDS, "codec": "h264", "pixelFormat": "yuv420p", "audioStreams": 0, "fastStart": True},
        "motion": {"rawEvidence": evidence, "periodicTime": "All temporal harmonics are integer multiples of 2*pi*(index % 192)/192; no duplicated final frame", "encodedLastToFirst": v2.difference(decoded["last"], decoded["first"]), "encodedPenultimateToLast": v2.difference(decoded["penultimate"], decoded["last"]), "encodedFirstToQuarter": v2.difference(decoded["first"], decoded["quarter"])},
        "invariants": ["Original stills and v2 MP4s retained", "No whole-frame camera/scale/translation", "PNG silhouette does not rotate or morph", "Sky, terrain and shoreline fixed", "Soft masks protect photographed people/boats from water distortion", "Static still remains reduced-motion/error fallback"],
        "verification": {"evidenceDirectory": folder.relative_to(ROOT).as_posix(), "renderSeconds": round(time.monotonic() - started, 2), "nativePlaybackReviewed": False, "macPlaybackTested": False, "ffprobe": probe},
    }
    if output.exists() or metadata_path.exists():
        raise RuntimeError("Asset path appeared during rendering; verified candidate retained without overwrite")
    shutil.copyfile(candidate, output)
    metadata_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (folder / "verification.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"complete": True, "output": report["output"], "motion": report["motion"]}), flush=True)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--render", action="store_true")
    parser.add_argument("--theme", choices=["day", "night", "both"], default="both")
    args = parser.parse_args()
    evidence = ROOT / "artifacts" / "visible-lake-motion-20261214"
    evidence.mkdir(exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="render-" if args.render else "samples-", dir=evidence))
    print(json.dumps({"evidence": run.relative_to(ROOT).as_posix(), "network": False, "userDataAccess": False}), flush=True)
    for day in ([True, False] if args.theme == "both" else [args.theme == "day"]):
        lake = VisibleLake(day)
        folder = run / ("day" if day else "night")
        raw = samples(lake, folder)
        if args.render:
            render(lake, folder, raw)
        else:
            print(json.dumps({"theme": "day" if day else "night", "evidence": raw}), flush=True)


if __name__ == "__main__":
    main()
