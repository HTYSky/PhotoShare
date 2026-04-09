from __future__ import annotations

import io
import json
import logging
import re
import shutil
import subprocess
import tempfile
import uuid
from datetime import datetime
from pathlib import Path

import httpx
from dateutil import parser as date_parser
from PIL import ExifTags, Image, ImageOps
from qiniu import put_data
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.grouping import is_raw_ext
from app.media_kinds import is_video_ext
from app.models import Asset, PreviewStatus
from app.qiniu_client import file_url, upload_token

logger = logging.getLogger(__name__)

try:
    from pillow_heif import register_heif_opener

    register_heif_opener()
except Exception:  # pragma: no cover
    pass

try:
    import rawpy
except ImportError:
    rawpy = None

try:
    import exifread
except ImportError:
    exifread = None


def _canonical_asset(db: Session, asset: Asset) -> Asset:
    return db.execute(
        select(Asset)
        .where(Asset.original_key == asset.original_key)
        .order_by(Asset.created_at.asc())
        .limit(1)
    ).scalar_one()


def _sync_preview_row(db: Session, canonical: Asset) -> None:
    db.execute(
        update(Asset)
        .where(Asset.original_key == canonical.original_key)
        .values(
            preview_key=canonical.preview_key,
            thumb_key=canonical.thumb_key,
            preview_status=canonical.preview_status,
            preview_error=canonical.preview_error,
            exif_json=canonical.exif_json,
            latitude=canonical.latitude,
            longitude=canonical.longitude,
            captured_at=canonical.captured_at,
        )
    )
    db.commit()


def _run_exiftool(path: Path) -> dict | None:
    try:
        r = subprocess.run(
            # -charset UTF8：文件名含 @ 等特殊字符时更稳；CR3/HEIF 等依赖系统 ExifTool 版本
            ["exiftool", "-json", "-n", "-charset", "UTF8", str(path)],
            capture_output=True,
            text=True,
            timeout=180,
            check=False,
        )
        if r.returncode != 0 or not r.stdout.strip():
            if r.stderr:
                logger.debug("exiftool stderr: %s", r.stderr[:500])
            return None
        arr = json.loads(r.stdout)
        if isinstance(arr, list) and arr:
            return arr[0]
    except (FileNotFoundError, json.JSONDecodeError, subprocess.TimeoutExpired) as e:
        logger.warning("exiftool failed: %s", e)
    return None


def _get_meta_value(meta: dict, *candidates: str):
    for k in candidates:
        if k in meta and meta[k] not in (None, ""):
            return meta[k]
    # 兼容 ExifTool 可能返回的前缀键名，例如 EXIF:Make / Composite:GPSLatitude
    for k, v in meta.items():
        if v in (None, ""):
            continue
        for c in candidates:
            if k.endswith(f":{c}") or k == c:
                return v
    return None


def _parse_decimal_lat_lon_pair(text: str) -> tuple[float | None, float | None]:
    """解析 "37.12, -122.41" 或 ExifTool 输出的十进制度对。"""
    t = text.strip().replace("，", ",")
    m = re.match(r"^\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*$", t)
    if not m:
        return None, None
    try:
        return float(m.group(1)), float(m.group(2))
    except ValueError:
        return None, None


def _parse_gps(meta: dict) -> tuple[float | None, float | None]:
    """从 EXIF / QuickTime / Composite / 手机 HEIC 等合并后的元数据解析 WGS84 经纬度。"""
    lat = _get_meta_value(
        meta,
        "GPSLatitude",
        "Composite:GPSLatitude",
        "Latitude",
        "GeoLatitude",
    )
    lon = _get_meta_value(
        meta,
        "GPSLongitude",
        "Composite:GPSLongitude",
        "Longitude",
        "GeoLongitude",
    )
    lat_ref = str(
        _get_meta_value(meta, "GPSLatitudeRef", "Composite:GPSLatitudeRef") or ""
    ).upper()
    lon_ref = str(
        _get_meta_value(meta, "GPSLongitudeRef", "Composite:GPSLongitudeRef") or ""
    ).upper()

    def _to_float(v):
        try:
            return float(v)
        except Exception:
            pass
        s = str(v)
        nums = []
        cur = ""
        for ch in s:
            if ch.isdigit() or ch in ".-":
                cur += ch
            else:
                if cur:
                    nums.append(cur)
                    cur = ""
        if cur:
            nums.append(cur)
        try:
            vals = [float(x) for x in nums[:3]]
            if not vals:
                return None
            if len(vals) == 1:
                return vals[0]
            if len(vals) == 2:
                return vals[0] + vals[1] / 60.0
            return vals[0] + vals[1] / 60.0 + vals[2] / 3600.0
        except Exception:
            return None

    try:
        la = _to_float(lat) if lat is not None else None
        lo = _to_float(lon) if lon is not None else None
        if la is not None and lat_ref.startswith("S"):
            la = -abs(la)
        if lo is not None and lon_ref.startswith("W"):
            lo = -abs(lo)

        if la is None or lo is None:
            pos = _get_meta_value(meta, "GPSPosition", "GPSCoordinates", "Composite:GPSPosition")
            if pos is not None:
                a, b = _parse_decimal_lat_lon_pair(str(pos))
                if a is not None and b is not None:
                    # 北半球 lat 多在 [-90,90]，东经 lon 在中国约 70–140
                    if abs(a) <= 90 and abs(b) <= 180:
                        la, lo = a, b
                    elif abs(b) <= 90 and abs(a) <= 180:
                        la, lo = b, a

        if la is not None and lo is not None:
            return la, lo
    except (TypeError, ValueError):
        pass
    return None, None


def _parse_captured_at(meta: dict) -> datetime | None:
    for k in (
        "DateTimeOriginal",
        "SubSecDateTimeOriginal",
        "CreateDate",
        "MediaCreateDate",
        "ContentCreateDate",
        "TrackCreateDate",
        "QuickTime:CreateDate",
        "QuickTime:CreationDate",
        "DateTime",
        "FileModifyDate",
    ):
        v = _get_meta_value(meta, k)
        if v:
            try:
                return date_parser.parse(str(v))
            except (ValueError, TypeError):
                continue
    return None


def _dms_to_deg(v):
    # Pillow GPS 可能是 tuple[(num,den), ...] 或 IFDRational
    try:
        if isinstance(v, (list, tuple)) and len(v) == 3:
            def _rat(x):
                if isinstance(x, (list, tuple)) and len(x) == 2:
                    return float(x[0]) / float(x[1]) if float(x[1]) != 0 else 0.0
                return float(x)

            d = _rat(v[0])
            m = _rat(v[1])
            s = _rat(v[2])
            return d + m / 60.0 + s / 3600.0
        return float(v)
    except Exception:
        return None


def _pil_image_exif_dict(im: Image.Image) -> dict:
    """从已打开的 Pillow 图像读取 EXIF（含 GPS），键名为 TAGS 字符串。"""
    out: dict = {}
    exif = im.getexif()
    if exif:
        for tag, val in exif.items():
            name = ExifTags.TAGS.get(tag, str(tag))
            out[name] = val
        gps = exif.get_ifd(0x8825) if hasattr(exif, "get_ifd") else None
        if gps:
            gps_named = {ExifTags.GPSTAGS.get(k, str(k)): v for k, v in gps.items()}
            lat = _dms_to_deg(gps_named.get("GPSLatitude"))
            lon = _dms_to_deg(gps_named.get("GPSLongitude"))
            if lat is not None and str(gps_named.get("GPSLatitudeRef", "N")).upper().startswith("S"):
                lat = -lat
            if lon is not None and str(gps_named.get("GPSLongitudeRef", "E")).upper().startswith("W"):
                lon = -lon
            if lat is not None:
                out["GPSLatitude"] = lat
            if lon is not None:
                out["GPSLongitude"] = lon
    return out


def _extract_meta_with_pillow(path: Path) -> dict:
    try:
        with Image.open(path) as im:
            return _pil_image_exif_dict(im)
    except Exception:
        return {}


def _extract_meta_from_raw_embedded_thumb(path: Path, ext: str) -> dict:
    """
    CR3 等 RAW：exifread 无法解析；Pillow 无法直接打开容器。
    从内嵌 JPEG 缩略图读取部分 EXIF（无 exiftool 时至少有机型等；完整参数仍依赖 ExifTool）。
    """
    ext_l = ext.lower().lstrip(".")
    if not is_raw_ext(f".{ext_l}"):
        return {}
    if rawpy is None:
        return {}
    try:
        with rawpy.imread(str(path)) as raw:
            try:
                thumb = raw.extract_thumb()
            except (rawpy.LibRawNoThumbnailError, rawpy.LibRawUnsupportedThumbnailError):
                return {}
            if thumb is None or thumb.format != rawpy.ThumbFormat.JPEG:
                return {}
            im = Image.open(io.BytesIO(thumb.data))
            return _pil_image_exif_dict(im)
    except Exception:
        return {}


def _scalarize_exif(v):
    if v is None:
        return None
    while isinstance(v, (list, tuple)) and len(v) == 1:
        v = v[0]
    return v


def _coerce_float_maybe(v) -> float | None:
    v = _scalarize_exif(v)
    if v is None:
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    if "/" in s and s.count("/") == 1:
        a, b = s.split("/", 1)
        try:
            return float(a.strip()) / float(b.strip()) if float(b.strip()) != 0 else None
        except ValueError:
            return None
    try:
        return float(s)
    except ValueError:
        return None


def _apex_to_f_number(av: float) -> float:
    """EXIF ApertureValue（APEX）→ f 值：F = 2^(Av/2)。"""
    return float(2.0 ** (av / 2.0))


def _normalize_exif_meta(meta: dict) -> dict:
    """
    合并 ExifTool / Pillow / 内嵌缩略图后，写入前端使用的统一键名（Model、FNumber、ISO 等）。
    """
    if not meta:
        return {}
    out = dict(meta)

    mk = _get_meta_value(out, "Make", "Manufacturer")
    m = _get_meta_value(out, "Model", "CameraModelName", "UniqueCameraModel")
    if m is not None or mk is not None:
        ms = str(_scalarize_exif(m)).strip() if m is not None else ""
        mks = str(_scalarize_exif(mk)).strip() if mk is not None else ""
        if ms and mks and mks.lower() not in ms.lower():
            out["Model"] = f"{mks} {ms}".strip()
        elif ms:
            out["Model"] = ms
        elif mks:
            out["Model"] = mks

    lens = _get_meta_value(out, "LensModel", "Lens", "LensID", "LensType")
    if lens is not None:
        out["LensModel"] = str(_scalarize_exif(lens)).strip()

    iso = _get_meta_value(out, "ISO", "ISOSpeedRatings", "PhotographicSensitivity", "RecommendedExposureIndex", "BaseISO", "CameraISO")
    if iso is not None:
        iso_v = _scalarize_exif(iso)
        if isinstance(iso_v, (list, tuple)) and iso_v:
            iso_v = iso_v[0]
        if iso_v is not None and str(iso_v).strip() != "":
            out["ISO"] = iso_v

    # 优先使用 Composite 的人类可读快门（如 1/125），其次为数值秒
    et = _get_meta_value(out, "ShutterSpeed", "ExposureTime", "TargetExposureTime")
    if et is not None:
        out["ExposureTime"] = str(et).strip()

    fl = _get_meta_value(out, "FocalLength", "FocalLengthIn35mmFormat", "FocalLength35efl")
    if fl is not None:
        out["FocalLength"] = str(_scalarize_exif(fl)).strip()

    fn = _get_meta_value(out, "FNumber", "Aperture")
    fn_f = _coerce_float_maybe(fn) if fn is not None else None
    if fn_f is not None and 0.5 < fn_f < 512:
        out["FNumber"] = int(fn_f) if abs(fn_f - round(fn_f)) < 1e-6 else round(fn_f, 2)
    else:
        av = _get_meta_value(out, "ApertureValue")
        av_f = _coerce_float_maybe(av) if av is not None else None
        if av_f is not None and 0.5 < av_f < 30:
            guess = _apex_to_f_number(av_f)
            if 0.7 < guess < 512:
                out["FNumber"] = round(guess, 2)

    return out


def _merge_exif_sources(path: Path, ext: str) -> dict | None:
    """多路合并：后写入的源覆盖前者；ExifTool 最后写入，优先于其它来源。"""
    thumb = _extract_meta_from_raw_embedded_thumb(path, ext)
    er = _extract_meta_with_exifread(path)
    pil = _extract_meta_with_pillow(path)
    exo = _run_exiftool(path) or {}
    merged: dict = {}
    for layer in (thumb, er, pil, exo):
        if layer:
            merged.update(layer)
    if not merged:
        return None
    return _normalize_exif_meta(merged)


def _extract_meta_with_exifread(path: Path) -> dict:
    if exifread is None:
        return {}
    out: dict = {}
    try:
        with path.open("rb") as f:
            tags = exifread.process_file(f, details=False, strict=False)
        if not tags:
            return {}

        def pick(*keys: str):
            for k in keys:
                v = tags.get(k)
                if v is not None and str(v) != "":
                    return str(v)
            return None

        pairs = {
            "Make": pick("Image Make"),
            "Model": pick("Image Model"),
            "LensModel": pick("EXIF LensModel"),
            "FNumber": pick("EXIF FNumber"),
            "FocalLength": pick("EXIF FocalLength"),
            "ExposureTime": pick("EXIF ExposureTime"),
            "ISO": pick("EXIF ISOSpeedRatings", "EXIF PhotographicSensitivity"),
            "DateTimeOriginal": pick("EXIF DateTimeOriginal", "Image DateTime"),
            "ImageWidth": pick("EXIF ExifImageWidth", "Image ImageWidth"),
            "ImageHeight": pick("EXIF ExifImageLength", "Image ImageLength"),
            "GPSLatitude": pick("GPS GPSLatitude"),
            "GPSLongitude": pick("GPS GPSLongitude"),
            "GPSLatitudeRef": pick("GPS GPSLatitudeRef"),
            "GPSLongitudeRef": pick("GPS GPSLongitudeRef"),
        }
        for k, v in pairs.items():
            if v:
                out[k] = v
    except Exception:
        return {}
    return out


def _load_image_for_preview(path: Path, ext: str) -> Image.Image:
    ext_l = ext.lower().lstrip(".")
    if is_raw_ext(f".{ext_l}"):
        if rawpy is None:
            raise RuntimeError("rawpy not available")
        with rawpy.imread(str(path)) as raw:
            thumb = None
            try:
                thumb = raw.extract_thumb()
            except (rawpy.LibRawNoThumbnailError, rawpy.LibRawUnsupportedThumbnailError):
                thumb = None
            if thumb is not None:
                if thumb.format == rawpy.ThumbFormat.JPEG:
                    return Image.open(io.BytesIO(thumb.data)).convert("RGB")
                if thumb.format == rawpy.ThumbFormat.BITMAP:
                    return Image.fromarray(thumb.data).convert("RGB")
            rgb = raw.postprocess(
                use_camera_wb=True,
                no_auto_bright=False,
                output_bps=8,
                half_size=True,
                use_auto_wb=False,
            )
            return Image.fromarray(rgb).convert("RGB")
    im = Image.open(path)
    im = ImageOps.exif_transpose(im)
    return im.convert("RGB")


def _resize_max_edge(im: Image.Image, max_edge: int) -> Image.Image:
    w, h = im.size
    m = max(w, h)
    if m <= max_edge:
        return im
    scale = max_edge / m
    nw, nh = int(w * scale), int(h * scale)
    return im.resize((nw, nh), Image.Resampling.LANCZOS)


def _encode_webp(im: Image.Image, quality: int = 93) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="WEBP", quality=quality, method=6)
    return buf.getvalue()


def _download_original(settings: Settings, asset: Asset, dest: Path) -> None:
    url = file_url(settings, asset.original_key, expires=7200)
    with httpx.Client(timeout=600.0, follow_redirects=True) as client:
        with client.stream("GET", url) as r:
            r.raise_for_status()
            with dest.open("wb") as f:
                for chunk in r.iter_bytes(chunk_size=1024 * 1024):
                    f.write(chunk)


def _qiniu_put_bytes(settings: Settings, key: str, data: bytes, mime: str = "image/webp") -> None:
    token = upload_token(settings, key, len(data) + 1024)
    ret, info = put_data(token, key, data, mime_type=mime)
    if info.status_code != 200:
        raise RuntimeError(f"Qiniu upload failed: {info.text_body} {ret}")


def _run_video_preview_pipeline(db: Session, settings: Settings, canonical: Asset, tmp: Path) -> None:
    from app import video_service as vs

    if not vs.ffprobe_available():
        raise RuntimeError(
            "未检测到 ffprobe：请在运行后端的环境中安装 ffmpeg（含 ffprobe）。"
            "Debian/Ubuntu: sudo apt install ffmpeg；macOS: brew install ffmpeg。"
            "使用 Docker 部署时请采用项目 backend/Dockerfile 构建的镜像。"
        )
    probe = vs.ffprobe_json(tmp)
    if not probe:
        raise RuntimeError(
            "ffprobe 无法解析此视频（文件可能损坏、为空或容器/编码不受当前 ffmpeg 支持）。"
            "若本机已安装 ffmpeg，可尝试用 ffprobe 对该文件自检。"
        )

    exif = vs.build_video_exif_json(probe)
    la, lo = vs.gps_from_ffprobe(probe)
    cap_s = vs.captured_at_from_probe(probe)
    cap_dt: datetime | None = None
    if cap_s:
        try:
            cap_dt = date_parser.parse(cap_s)
        except (ValueError, TypeError):
            cap_dt = None

    fmt = probe.get("format") or {}
    fdur: float | None = None
    try:
        d = float(fmt.get("duration") or 0)
        if d > 0:
            fdur = d
    except (TypeError, ValueError):
        fdur = None

    max_t: float | None = None
    if fdur is not None:
        max_t = fdur
        if settings.video_preview_hard_cap_seconds and settings.video_preview_hard_cap_seconds > 0:
            max_t = min(max_t, float(settings.video_preview_hard_cap_seconds))
        if settings.video_preview_max_seconds and settings.video_preview_max_seconds > 0:
            max_t = min(max_t, float(settings.video_preview_max_seconds))
    elif settings.video_preview_max_seconds and settings.video_preview_max_seconds > 0:
        max_t = float(settings.video_preview_max_seconds)

    has_audio = vs.probe_has_audio(probe)
    enc_dir = tempfile.mkdtemp()
    try:
        mp4_path = Path(enc_dir) / "view.mp4"
        webp_path = Path(enc_dir) / "thumb.webp"
        vs.transcode_preview_mp4(
            tmp,
            mp4_path,
            max_duration_seconds=max_t,
            has_audio=has_audio,
        )
        vs.extract_poster_webp(tmp, webp_path, duration_hint=fdur)

        pv = mp4_path.read_bytes()
        th = webp_path.read_bytes()

        view_key = f"previews/{canonical.id}/view.mp4"
        thumb_key = f"previews/{canonical.id}/thumb.webp"
        _qiniu_put_bytes(settings, view_key, pv, mime="video/mp4")
        _qiniu_put_bytes(settings, thumb_key, th, mime="image/webp")

        canonical.exif_json = exif
        canonical.latitude = la
        canonical.longitude = lo
        if cap_dt:
            canonical.captured_at = cap_dt
        canonical.preview_key = view_key
        canonical.thumb_key = thumb_key
        canonical.preview_status = PreviewStatus.ready
        canonical.preview_error = None
        db.commit()
        _sync_preview_row(db, canonical)
    finally:
        shutil.rmtree(enc_dir, ignore_errors=True)


def process_asset_preview(db: Session, asset_id: uuid.UUID) -> None:
    settings = get_settings()
    asset = db.get(Asset, asset_id)
    if asset is None:
        return

    canonical = _canonical_asset(db, asset)

    if asset.id != canonical.id:
        db.refresh(canonical)
        if canonical.preview_status == PreviewStatus.ready:
            _sync_preview_row(db, canonical)
        elif canonical.preview_status == PreviewStatus.failed:
            db.execute(
                update(Asset)
                .where(Asset.original_key == canonical.original_key)
                .values(
                    preview_status=PreviewStatus.failed,
                    preview_error=canonical.preview_error,
                )
            )
            db.commit()
        return

    if canonical.preview_status == PreviewStatus.ready:
        return

    canonical.preview_status = PreviewStatus.processing
    canonical.preview_error = None
    db.commit()

    work_dir = tempfile.mkdtemp()
    tmp = Path(work_dir) / "original.bin"
    try:
        _download_original(settings, canonical, tmp)

        if is_video_ext(canonical.ext):
            _run_video_preview_pipeline(db, settings, canonical, tmp)
            return

        meta = _merge_exif_sources(tmp, canonical.ext)
        if meta:
            canonical.exif_json = meta
            la, lo = _parse_gps(meta)
            canonical.latitude = la
            canonical.longitude = lo
            cap = _parse_captured_at(meta)
            if cap:
                canonical.captured_at = cap
            db.commit()

        im = _load_image_for_preview(tmp, canonical.ext)
        im = ImageOps.exif_transpose(im)
        # 与展示方向一致的像素尺寸（供灯箱「尺寸」一行）
        merged_exif = dict(canonical.exif_json or {})
        merged_exif["ImageWidth"] = im.width
        merged_exif["ImageHeight"] = im.height
        canonical.exif_json = merged_exif

        full = _resize_max_edge(im, settings.preview_max_edge)
        thumb = _resize_max_edge(im.copy(), settings.thumb_max_edge)

        view_key = f"previews/{canonical.id}/view.webp"
        thumb_key = f"previews/{canonical.id}/thumb.webp"

        _qiniu_put_bytes(settings, view_key, _encode_webp(full, 93))
        _qiniu_put_bytes(settings, thumb_key, _encode_webp(thumb, 90))

        canonical.preview_key = view_key
        canonical.thumb_key = thumb_key
        canonical.preview_status = PreviewStatus.ready
        canonical.preview_error = None
        db.commit()
        _sync_preview_row(db, canonical)
    except Exception as e:  # pragma: no cover
        logger.exception("preview failed for %s", asset_id)
        db.refresh(canonical)
        canonical.preview_status = PreviewStatus.failed
        canonical.preview_error = str(e)[:2000]
        db.commit()
        _sync_preview_row(db, canonical)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def resolve_canonical_asset_id(db: Session, asset_id: uuid.UUID) -> uuid.UUID:
    a = db.get(Asset, asset_id)
    if a is None:
        return asset_id
    return db.execute(
        select(Asset.id)
        .where(Asset.original_key == a.original_key)
        .order_by(Asset.created_at.asc())
        .limit(1)
    ).scalar_one()
