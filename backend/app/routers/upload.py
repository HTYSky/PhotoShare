from __future__ import annotations

import re
import uuid
from pathlib import Path
from urllib.parse import urlparse

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import select

from app.config import Settings, get_settings
from app.deps import CurrentUser, DbSession
from app.grouping import assign_asset_to_group, normalize_stem
from app.models import Asset, PreviewStatus
from app.preview_jobs import schedule_asset_preview
from app.preview_service import resolve_canonical_asset_id
from app.qiniu_client import upload_token
from app.schemas import (
    UploadCheckRequest,
    UploadCheckResponse,
    UploadCloneRequest,
    UploadCompleteRequest,
    UploadCompleteResponse,
    UploadTokenRequest,
    UploadTokenResponse,
)

router = APIRouter(prefix="/api/upload", tags=["upload"])


def _safe_filename(name: str) -> str:
    base = name.split("/")[-1].split("\\")[-1]
    cleaned = re.sub(r"[^a-zA-Z0-9._\-]", "_", base)
    return cleaned[:240] or "file"


def _infer_region(upload_url: str, configured_region: str) -> str:
    if configured_region:
        return configured_region
    host = urlparse(upload_url).hostname or ""
    host = host.lower()
    if "up-z1." in host:
        return "z1"
    if "up-z2." in host:
        return "z2"
    if "up-na0." in host:
        return "na0"
    if "up-as0." in host:
        return "as0"
    if "up-cn-east-2." in host:
        return "cn-east-2"
    return "z0"


def _clone_asset_from_source(
    db,
    *,
    user: str,
    filename: str,
    batch_id: str,
    src: Asset,
) -> Asset:
    ext = Path(filename).suffix
    if ext:
        ext_norm = ext[1:].lower() if ext.startswith(".") else ext.lower()
    else:
        ext_norm = src.ext

    asset = Asset(
        original_key=src.original_key,
        preview_key=src.preview_key,
        thumb_key=src.thumb_key,
        original_filename=filename,
        stem_normalized=normalize_stem(filename),
        ext=ext_norm,
        mime=src.mime,
        file_size=src.file_size,
        content_hash=src.content_hash,
        uploader_name=user,
        batch_id=batch_id.strip(),
        preview_status=src.preview_status,
        preview_error=src.preview_error,
        exif_json=src.exif_json,
        latitude=src.latitude,
        longitude=src.longitude,
        captured_at=src.captured_at,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    assign_asset_to_group(db, asset)
    db.commit()
    return asset


@router.post("/check", response_model=UploadCheckResponse)
def upload_check(body: UploadCheckRequest, user: CurrentUser, db: DbSession):
    # 仅与「当前用户」已有资产比内容（SHA256+大小）；不同用户同名文件、同内容隔离，各自可存一份
    row = db.execute(
        select(Asset)
        .where(
            Asset.content_hash == body.content_sha256,
            Asset.file_size == body.file_size,
            Asset.uploader_name == user,
        )
        .order_by(Asset.created_at.asc())
        .limit(1)
    ).scalar_one_or_none()
    if row is None:
        return UploadCheckResponse(duplicate=False, source_asset_id=None)
    return UploadCheckResponse(duplicate=True, source_asset_id=row.id)


@router.post("/clone", response_model=UploadCompleteResponse)
def upload_clone(body: UploadCloneRequest, user: CurrentUser, db: DbSession):
    src = db.get(Asset, body.source_asset_id)
    if src is None:
        raise HTTPException(status_code=404, detail="源记录不存在")
    if not src.content_hash or src.content_hash != body.content_sha256:
        raise HTTPException(status_code=400, detail="文件哈希与源记录不一致")
    if src.file_size != body.file_size:
        raise HTTPException(status_code=400, detail="文件大小与源记录不一致")

    new = _clone_asset_from_source(db, user=user, filename=body.filename, batch_id=body.batch_id, src=src)
    # 与首条共用同一七牛对象：不重复调度预览；若源仍在处理中，由 canonical 任务完成后统一同步
    return UploadCompleteResponse(asset_id=new.id)


@router.post("/token", response_model=UploadTokenResponse)
def issue_token(
    body: UploadTokenRequest,
    user: CurrentUser,
    settings: Settings = Depends(get_settings),
):
    if not settings.qiniu_bucket:
        raise HTTPException(status_code=500, detail="七牛未配置")
    limit = settings.upload_max_bytes
    if limit > 0 and body.file_size > limit:
        raise HTTPException(
            status_code=413,
            detail="文件大小超过当前 UPLOAD_MAX_BYTES，请在环境变量中提高该值，或设为 0 关闭单文件上限（仍受存储与七牛约束）",
        )
    uid = uuid.uuid4()
    safe = _safe_filename(body.filename)
    key = f"originals/{uid}/{safe}"
    try:
        token = upload_token(settings, key, limit)
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e)) from e
    return UploadTokenResponse(
        key=key,
        token=token,
        domain=settings.qiniu_domain,
        bucket=settings.qiniu_bucket,
        upload_url=settings.qiniu_upload_url,
        region=_infer_region(settings.qiniu_upload_url, settings.qiniu_region),
    )


@router.post("/complete", response_model=UploadCompleteResponse)
def upload_complete(
    body: UploadCompleteRequest,
    user: CurrentUser,
    db: DbSession,
    bg: BackgroundTasks,
    settings: Settings = Depends(get_settings),
):
    if not body.key.startswith("originals/"):
        raise HTTPException(status_code=400, detail="无效的存储路径")
    segments = body.key.split("/")
    if len(segments) < 3:
        raise HTTPException(status_code=400, detail="无效的存储路径")

    existing_key = db.execute(select(Asset).where(Asset.original_key == body.key)).scalars().first()
    if existing_key is not None:
        if existing_key.content_hash == body.content_sha256:
            return UploadCompleteResponse(asset_id=existing_key.id)
        raise HTTPException(status_code=409, detail="该存储键已被其它文件占用")

    dup_content = db.execute(
        select(Asset)
        .where(
            Asset.content_hash == body.content_sha256,
            Asset.file_size == body.file_size,
            Asset.uploader_name == user,
        )
        .order_by(Asset.created_at.asc())
        .limit(1)
    ).scalar_one_or_none()
    if dup_content is not None:
        raise HTTPException(
            status_code=409,
            detail="相同内容的文件已在您的库中，请使用「跳过上传 / 克隆」流程，勿重复直传",
        )

    ext = Path(body.filename).suffix
    if ext:
        ext_norm = ext[1:].lower() if ext.startswith(".") else ext.lower()
    else:
        ext_norm = ""

    asset = Asset(
        original_key=body.key,
        original_filename=body.filename,
        stem_normalized=normalize_stem(body.filename),
        ext=ext_norm,
        mime=body.mime,
        file_size=body.file_size,
        content_hash=body.content_sha256,
        uploader_name=user,
        batch_id=body.batch_id.strip(),
        preview_status=PreviewStatus.pending,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    assign_asset_to_group(db, asset)
    db.commit()
    schedule_asset_preview(bg, asset.id)
    return UploadCompleteResponse(asset_id=asset.id)
