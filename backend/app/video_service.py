"""
视频预览：ffprobe 元数据 / 特性标签、ffmpeg 转码预览 MP4、WebP 封面缩略图。
"""
from __future__ import annotations

import json
import logging
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


def ffprobe_available() -> bool:
    """是否在 PATH 中能找到 ffprobe（随 ffmpeg 一并安装）。"""
    return shutil.which("ffprobe") is not None


def _run(cmd: list[str], timeout: int = 7200) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def ffprobe_json(path: Path) -> dict[str, Any] | None:
    try:
        r = _run(
            [
                "ffprobe",
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(path),
            ],
            timeout=600,
        )
        if r.returncode != 0 or not r.stdout.strip():
            logger.warning("ffprobe failed: %s", r.stderr[:500] if r.stderr else "")
            return None
        return json.loads(r.stdout)
    except (FileNotFoundError, json.JSONDecodeError, subprocess.TimeoutExpired) as e:
        logger.warning("ffprobe error: %s", e)
        return None


def _parse_iso6709(s: str) -> tuple[float | None, float | None]:
    """Apple QuickTime ISO6709: +48.857+002.351/ 或 +35.123-120.456/"""
    s = s.strip().split("/")[0]
    m = re.match(r"([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)", s)
    if not m:
        return None, None
    try:
        return float(m.group(1)), float(m.group(2))
    except ValueError:
        return None, None


def gps_from_ffprobe(probe: dict[str, Any]) -> tuple[float | None, float | None]:
    fmt = probe.get("format") or {}
    tags = fmt.get("tags") or {}
    if not isinstance(tags, dict):
        return None, None
    for key in (
        "location",
        "com.apple.quicktime.location.ISO6709",
        "com.apple.quicktime.location",
    ):
        v = tags.get(key)
        if v and isinstance(v, str):
            la, lo = _parse_iso6709(v)
            if la is not None and lo is not None:
                return la, lo
    # 部分设备
    lat = tags.get("gps_latitude") or tags.get("GPSLatitude")
    lon = tags.get("gps_longitude") or tags.get("GPSLongitude")
    if lat is not None and lon is not None:
        try:
            return float(lat), float(lon)
        except (TypeError, ValueError):
            pass
    return None, None


def _stream_dict(probe: dict[str, Any]) -> dict[str, Any]:
    streams = probe.get("streams") or []
    v = None
    a = None
    for s in streams:
        if not isinstance(s, dict):
            continue
        c = s.get("codec_type")
        if c == "video" and v is None:
            v = s
        elif c == "audio" and a is None:
            a = s
    return {"video": v, "audio": a}


def build_feature_tags(probe: dict[str, Any]) -> list[str]:
    """识别杜比视界、ProRes、HDR、10bit、HEVC 等，用于前端标签展示。"""
    tags: list[str] = []
    seen: set[str] = set()

    def add(label: str) -> None:
        if label and label not in seen:
            seen.add(label)
            tags.append(label)

    sd = _stream_dict(probe)
    vs = sd.get("video") or {}
    fmt = probe.get("format") or {}
    ftags = fmt.get("tags") or {}
    if not isinstance(ftags, dict):
        ftags = {}

    codec = (vs.get("codec_name") or "").lower()
    ctag = (vs.get("codec_tag_string") or "").lower()
    pix = (vs.get("pix_fmt") or "").lower()
    profile = (vs.get("profile") or "") + " " + (vs.get("codec_tag_string") or "")

    # 杜比视界：codec_tag / side_data
    if "dvhe" in ctag or "dvh1" in ctag or "dovi" in ctag or "dovi" in profile.lower():
        add("杜比视界")
        add("Dolby Vision")
    for s in probe.get("streams") or []:
        if not isinstance(s, dict):
            continue
        for side in s.get("side_data_list") or []:
            if not isinstance(side, dict):
                continue
            st = str(side.get("side_data_type") or "")
            if "DOVI" in st.upper() or "DOVI" in str(side).upper():
                add("杜比视界")
                add("Dolby Vision")
                break

    if codec == "prores" or "apcn" in ctag or "apch" in ctag or "ap4h" in ctag:
        add("Apple ProRes")
        pr = (vs.get("profile") or "").strip()
        if pr:
            add(f"ProRes {pr}")

    if codec in ("hevc", "h265"):
        add("HEVC / H.265")
    elif codec in ("h264", "avc"):
        add("H.264 / AVC")

    # HDR
    tr = (vs.get("color_transfer") or "").lower()
    space = (vs.get("color_space") or "").lower()
    if "smpte2084" in tr or "arib-std-b67" in tr:
        if "arib" in tr or "hlg" in pix:
            add("HDR (HLG)")
        else:
            add("HDR10 / PQ")
            add("HDR")
    elif "bt2020" in space and ("10" in pix or "12" in pix):
        add("广色域 / HDR")

    if "10le" in pix or "10be" in pix or pix.endswith("10"):
        add("10-bit")

    # 品牌容器提示（弱）
    major = str(ftags.get("major_brand") or "")
    if "qt" in major.lower():
        add("QuickTime")

    encoder = str(ftags.get("encoder") or "")
    if "nikon" in encoder.lower():
        add("Nikon")
    if "sony" in encoder.lower():
        add("Sony")
    if "samsung" in encoder.lower():
        add("Samsung")

    return tags


def captured_at_from_probe(probe: dict[str, Any]) -> str | None:
    fmt = probe.get("format") or {}
    tags = fmt.get("tags") or {}
    if not isinstance(tags, dict):
        return None
    for k in ("creation_time", "date", "com.apple.quicktime.creationdate"):
        v = tags.get(k)
        if v and isinstance(v, str) and v.strip():
            return v.strip()
    return None


def _int_bitrate(v: Any) -> int | None:
    if v is None or v == "":
        return None
    try:
        return int(round(float(str(v))))
    except (TypeError, ValueError):
        return None


def _fps_from_video_stream(vs: dict[str, Any]) -> float | None:
    s = vs.get("avg_frame_rate") or vs.get("r_frame_rate")
    if not s:
        return None
    s = str(s).strip()
    if not s or s in ("0/0", "0"):
        return None
    if "/" in s:
        a, b = s.split("/", 1)
        try:
            af, bf = float(a), float(b)
            return af / bf if bf != 0 else None
        except ValueError:
            return None
    try:
        return float(s)
    except ValueError:
        return None


def build_video_exif_json(probe: dict[str, Any]) -> dict[str, Any]:
    """写入 exif_json：与图片共用字段 + 视频专用键。"""
    sd = _stream_dict(probe)
    vs = sd.get("video") or {}
    au = sd.get("audio") or {}
    fmt = probe.get("format") or {}
    tags = fmt.get("tags") or {}
    duration = None
    try:
        d = float(fmt.get("duration") or 0)
        if d > 0:
            duration = round(d, 3)
    except (TypeError, ValueError):
        pass

    w = vs.get("width")
    h = vs.get("height")
    fps = _fps_from_video_stream(vs)
    v_br = _int_bitrate(vs.get("bit_rate"))
    a_br = _int_bitrate(au.get("bit_rate")) if au else None
    fmt_br = _int_bitrate(fmt.get("bit_rate"))

    out: dict[str, Any] = {
        "_photoshare_media": "video",
        "feature_tags": build_feature_tags(probe),
        "video_codec": vs.get("codec_name"),
        "video_profile": vs.get("profile"),
        "pixel_format": vs.get("pix_fmt"),
        "audio_codec": au.get("codec_name") if au else None,
        "width": w,
        "height": h,
        "duration_seconds": duration,
        "container_format": fmt.get("format_name"),
        "video_bit_rate": v_br,
        "audio_bit_rate": a_br,
        "format_bit_rate": fmt_br,
    }
    if fps is not None:
        out["fps"] = round(fps, 5)
    if w is not None:
        out["ImageWidth"] = int(w)
    if h is not None:
        out["ImageHeight"] = int(h)
    # 便于侧栏「相机」一行展示
    make = tags.get("com.apple.quicktime.make") if isinstance(tags, dict) else None
    model = tags.get("com.apple.quicktime.model") if isinstance(tags, dict) else None
    if make:
        out["Make"] = str(make)
    if model:
        out["Model"] = str(model)
    elif isinstance(tags, dict) and tags.get("encoder"):
        out["Model"] = str(tags.get("encoder"))[:200]

    return {k: v for k, v in out.items() if v is not None}


def probe_has_audio(probe: dict[str, Any]) -> bool:
    for s in probe.get("streams") or []:
        if isinstance(s, dict) and s.get("codec_type") == "audio":
            return True
    return False


def transcode_preview_mp4(
    src: Path,
    dst: Path,
    *,
    max_duration_seconds: float | None,
    max_width: int = 1920,
    has_audio: bool = True,
) -> None:
    """压缩为浏览器可播的 H.264 (+ AAC) MP4；过长时可截断预览。"""
    cmd: list[str] = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(src),
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "28",
        "-pix_fmt",
        "yuv420p",
        "-vf",
        f"scale='min({max_width},iw)':-2,format=yuv420p",
        "-movflags",
        "+faststart",
    ]
    if has_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "128k", "-ac", "2"])
    else:
        cmd.append("-an")
    if max_duration_seconds and max_duration_seconds > 0:
        cmd.extend(["-t", str(max_duration_seconds)])
    cmd.append(str(dst))
    r = _run(cmd, timeout=7200)
    if r.returncode != 0:
        raise RuntimeError(r.stderr[-2000:] if r.stderr else "ffmpeg 转码失败")


def extract_poster_webp(src: Path, dst: Path, *, duration_hint: float | None) -> None:
    """截取一帧为 WebP 缩略图（极短视频用靠前时间点）。"""
    if duration_hint is not None and duration_hint > 0:
        t = min(1.0, max(0.05, duration_hint * 0.15))
        ss = str(t)
    else:
        ss = "1"
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        ss,
        "-i",
        str(src),
        "-vframes",
        "1",
        "-f",
        "webp",
        "-quality",
        "82",
        str(dst),
    ]
    r = _run(cmd, timeout=300)
    if r.returncode != 0:
        raise RuntimeError(r.stderr[-1500:] if r.stderr else "ffmpeg 截取封面失败")
