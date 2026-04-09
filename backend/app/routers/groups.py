from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select

from app.config import Settings, get_settings
from app.deps import CurrentUser, DbSession
from app.grouping import is_raw_ext
from app.media_kinds import is_video_ext
from app.models import Asset, PhotoGroup
from app.schemas import GroupRotationUpdate, PhotoGroupOut
from app.serialize import asset_to_out, capture_device_label

router = APIRouter(prefix="/api", tags=["groups"])


def _primary_asset(db, group: PhotoGroup) -> Asset | None:
    assets = list(db.execute(select(Asset).where(Asset.photo_group_id == group.id)).scalars().all())
    if not assets:
        return None
    if group.primary_asset_id:
        for a in assets:
            if a.id == group.primary_asset_id:
                return a
    return assets[0]


def _format_tags(assets: list[Asset]) -> list[str]:
    """去重后的扩展名标签，如 CR2、JPG；RAW 类型优先排在前面。"""
    seen: set[str] = set()
    items: list[tuple[int, str]] = []
    for a in assets:
        e = (a.ext or "").strip().lower().lstrip(".")
        if not e:
            continue
        lab = e.upper()
        if lab in seen:
            continue
        seen.add(lab)
        items.append((0 if is_raw_ext(a.ext) else 1, lab))
    items.sort(key=lambda x: (x[0], x[1]))
    return [lab for _, lab in items]


def _has_live_photo_bundle(assets: list[Asset]) -> bool:
    """实况 / 动态照片：同组内同时存在视频与至少一个非视频资产（静图或 RAW 等）。"""
    if len(assets) < 2:
        return False
    has_video = any(is_video_ext(a.ext) for a in assets)
    has_still = any(not is_video_ext(a.ext) for a in assets)
    return has_video and has_still


def _device_tags(assets: list[Asset]) -> list[str]:
    """去重后的拍摄设备名（与资产 EXIF 中 Model/Make 一致）。"""
    seen: set[str] = set()
    out: list[str] = []
    for a in assets:
        lab = capture_device_label(a.exif_json)
        if not lab or lab in seen:
            continue
        seen.add(lab)
        out.append(lab)
    out.sort(key=lambda x: x.casefold())
    return out


def _group_to_out(
    db: DbSession,
    g: PhotoGroup,
    settings: Settings,
    *,
    include_exif_primary: bool = False,
) -> PhotoGroupOut | None:
    assets = list(db.execute(select(Asset).where(Asset.photo_group_id == g.id)).scalars().all())
    primary = _primary_asset(db, g)
    if primary is None:
        return None
    member_ids = [a.id for a in assets]
    has_raw_member = any(is_raw_ext(a.ext) for a in assets)
    has_live_photo_bundle = _has_live_photo_bundle(assets)
    rot = int(g.display_rotation or 0)
    if rot not in (0, 90, 180, 270):
        rot = 0
    return PhotoGroupOut(
        id=g.id,
        batch_id=g.batch_id,
        uploader_name=g.uploader_name,
        stem_normalized=g.stem_normalized,
        primary_asset_id=g.primary_asset_id,
        member_asset_ids=member_ids,
        has_raw_member=has_raw_member,
        has_live_photo_bundle=has_live_photo_bundle,
        display_rotation=rot,
        format_tags=_format_tags(assets),
        device_tags=_device_tags(assets),
        created_at=g.created_at,
        primary=asset_to_out(primary, settings, include_exif=include_exif_primary),
    )


@router.get("/groups", response_model=list[PhotoGroupOut])
def list_groups(user: CurrentUser, db: DbSession, settings: Settings = Depends(get_settings)):
    groups = list(db.execute(select(PhotoGroup).order_by(PhotoGroup.created_at.desc())).scalars().all())
    out: list[PhotoGroupOut] = []
    for g in groups:
        row = _group_to_out(db, g, settings, include_exif_primary=False)
        if row is not None:
            out.append(row)
    return out


@router.patch("/groups/{group_id}/rotation", response_model=PhotoGroupOut)
def patch_group_rotation(
    group_id: uuid.UUID,
    body: GroupRotationUpdate,
    user: CurrentUser,
    db: DbSession,
    settings: Settings = Depends(get_settings),
):
    g = db.get(PhotoGroup, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="分组不存在")
    g.display_rotation = body.display_rotation
    db.commit()
    db.refresh(g)
    row = _group_to_out(db, g, settings, include_exif_primary=False)
    if row is None:
        raise HTTPException(status_code=404, detail="分组无资产")
    return row
