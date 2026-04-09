from __future__ import annotations

import os
import tempfile
import uuid
import zipfile

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from sqlalchemy import select

from app.config import Settings, get_settings
from app.deps import CurrentUser, DbSession
from app.grouping import is_raw_ext
from app.models import Asset, PhotoGroup
from app.qiniu_client import file_url
from app.schemas import DownloadRequest

router = APIRouter(prefix="/api/download", tags=["download"])


def _expand_ids(db, body: DownloadRequest) -> list[uuid.UUID]:
    ids: set[uuid.UUID] = set(body.asset_ids)
    for gid in body.group_ids:
        g = db.get(PhotoGroup, gid)
        if g is None:
            continue
        rows = db.execute(select(Asset).where(Asset.photo_group_id == g.id)).scalars().all()
        for a in rows:
            ids.add(a.id)
    return list(ids)


def _norm_ext(e: str) -> str:
    x = (e or "").strip().lower().lstrip(".")
    return x.upper() if x else ""


def _include_by_format(asset: Asset, fmt: str) -> bool:
    raw = is_raw_ext(asset.ext)
    if fmt in ("all", "original"):
        return True
    if fmt == "raw_only":
        return raw
    if fmt == "jpeg_only":
        return not raw
    return True


def _include_asset(asset: Asset, body: DownloadRequest) -> bool:
    inc = body.include_extensions
    if inc is not None and len(inc) > 0:
        allowed = {_norm_ext(x) for x in inc}
        return _norm_ext(asset.ext) in allowed
    return _include_by_format(asset, body.format)


def _arc_name(asset: Asset) -> str:
    safe = asset.original_filename.replace("/", "_").replace("\\", "_")
    return f"{asset.uploader_name}_{asset.id.hex[:8]}_{safe}"


@router.post("/zip")
def download_zip(
    body: DownloadRequest,
    user: CurrentUser,
    db: DbSession,
    settings: Settings = Depends(get_settings),
):
    ids = _expand_ids(db, body)
    if not ids:
        raise HTTPException(status_code=400, detail="请选择要下载的照片或分组")
    assets: list[Asset] = []
    for aid in ids:
        a = db.get(Asset, aid)
        if a and _include_asset(a, body):
            assets.append(a)
    if not assets:
        raise HTTPException(status_code=400, detail="没有符合所选格式的文件")

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".zip")
    tmp_path = tmp.name
    tmp.close()

    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:
            with httpx.Client(timeout=600.0, follow_redirects=True) as client:
                for asset in assets:
                    url = file_url(settings, asset.original_key, expires=7200)
                    r = client.get(url)
                    r.raise_for_status()
                    zf.writestr(_arc_name(asset), r.content)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    def _unlink_tmp() -> None:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass

    return FileResponse(
        tmp_path,
        media_type="application/zip",
        filename="photoshare-download.zip",
        background=BackgroundTask(_unlink_tmp),
    )
