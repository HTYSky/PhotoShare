from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy import select, update

from app.config import Settings, get_settings
from app.deps import CurrentUser, DbSession
from app.models import Asset, PreviewStatus
from app.preview_jobs import schedule_asset_preview
from app.preview_service import resolve_canonical_asset_id
from app.qiniu_client import delete_file
from app.schemas import AssetOut, BulkAssetDeleteRequest
from app.serialize import asset_to_out

router = APIRouter(prefix="/api/assets", tags=["assets"])


@router.get("", response_model=list[AssetOut])
def list_assets(user: CurrentUser, db: DbSession, settings: Settings = Depends(get_settings)):
    rows = list(db.execute(select(Asset).order_by(Asset.created_at.desc())).scalars().all())
    return [asset_to_out(a, settings, include_exif=False) for a in rows]


@router.get("/{asset_id}", response_model=AssetOut)
def get_asset(
    asset_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    settings: Settings = Depends(get_settings),
):
    asset = db.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    return asset_to_out(asset, settings, include_exif=True)


@router.post("/{asset_id}/retry-preview")
def retry_preview(
    asset_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    bg: BackgroundTasks,
):
    asset = db.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    db.execute(
        update(Asset)
        .where(Asset.original_key == asset.original_key)
        .values(
            preview_status=PreviewStatus.pending,
            preview_error=None,
            preview_key=None,
            thumb_key=None,
        )
    )
    db.commit()
    cid = resolve_canonical_asset_id(db, asset_id)
    schedule_asset_preview(bg, cid)
    return {"ok": True}


@router.delete("/{asset_id}")
def delete_asset(
    asset_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    settings: Settings = Depends(get_settings),
):
    asset = db.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)

    original_key = asset.original_key
    preview_key = asset.preview_key
    thumb_key = asset.thumb_key
    db.delete(asset)
    db.commit()

    remaining_same_original = db.execute(
        select(Asset.id).where(Asset.original_key == original_key).limit(1)
    ).scalar_one_or_none()
    if remaining_same_original is None:
        try:
            delete_file(settings, original_key)
        except Exception:
            pass
        if preview_key:
            try:
                delete_file(settings, preview_key)
            except Exception:
                pass
        if thumb_key:
            try:
                delete_file(settings, thumb_key)
            except Exception:
                pass

    return {"ok": True}


@router.post("/bulk-delete")
def bulk_delete_assets(
    body: BulkAssetDeleteRequest,
    user: CurrentUser,
    db: DbSession,
    settings: Settings = Depends(get_settings),
):
    ids: set[uuid.UUID] = set(body.asset_ids)
    if body.group_ids:
        from app.models import PhotoGroup

        for gid in body.group_ids:
            g = db.get(PhotoGroup, gid)
            if g is None:
                continue
            rows = db.execute(select(Asset.id).where(Asset.photo_group_id == g.id)).scalars().all()
            ids.update(rows)

    deleted = 0
    for aid in ids:
        a = db.get(Asset, aid)
        if not a:
            continue
        original_key = a.original_key
        preview_key = a.preview_key
        thumb_key = a.thumb_key
        db.delete(a)
        db.commit()
        deleted += 1

        remaining_same_original = db.execute(
            select(Asset.id).where(Asset.original_key == original_key).limit(1)
        ).scalar_one_or_none()
        if remaining_same_original is None:
            try:
                delete_file(settings, original_key)
            except Exception:
                pass
            if preview_key:
                try:
                    delete_file(settings, preview_key)
                except Exception:
                    pass
            if thumb_key:
                try:
                    delete_file(settings, thumb_key)
                except Exception:
                    pass

    return {"ok": True, "deleted": deleted}
