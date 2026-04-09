from __future__ import annotations

from app.config import Settings
from app.grouping import is_raw_ext
from app.media_kinds import media_type_for_ext
from app.models import Asset
from app.qiniu_client import file_url
from app.schemas import AssetOut


def capture_device_label(exif_json: dict | None) -> str | None:
    """与 preview 侧 _normalize_exif_meta 后的 Model / Make 对齐。"""
    if not exif_json:
        return None
    for key in ("Model", "Make"):
        v = exif_json.get(key)
        if v is None:
            continue
        s = str(v).strip()
        if s:
            return s
    return None


def asset_to_out(
    asset: Asset,
    settings: Settings,
    *,
    include_exif: bool = True,
    url_ttl: int = 1800,
) -> AssetOut:
    thumb_url = None
    preview_url = None
    if asset.thumb_key:
        thumb_url = file_url(settings, asset.thumb_key, expires=url_ttl)
    if asset.preview_key:
        preview_url = file_url(settings, asset.preview_key, expires=url_ttl)
    ext = asset.ext if asset.ext.startswith(".") else f".{asset.ext}"
    return AssetOut(
        id=asset.id,
        original_filename=asset.original_filename,
        ext=asset.ext,
        file_size=asset.file_size,
        content_hash=asset.content_hash,
        uploader_name=asset.uploader_name,
        batch_id=asset.batch_id,
        preview_status=asset.preview_status,
        preview_error=asset.preview_error,
        latitude=asset.latitude,
        longitude=asset.longitude,
        captured_at=asset.captured_at,
        exif_json=asset.exif_json if include_exif else None,
        capture_device=capture_device_label(asset.exif_json),
        thumb_url=thumb_url,
        preview_url=preview_url,
        is_raw=is_raw_ext(asset.ext),
        media_type=media_type_for_ext(asset.ext),
        photo_group_id=asset.photo_group_id,
    )
