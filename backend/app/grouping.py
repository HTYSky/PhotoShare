import uuid
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.media_kinds import primary_sort_key
from app.models import Asset, PhotoGroup


RAW_EXTENSIONS = frozenset(
    {
        # Canon / 通用
        ".cr2",
        ".cr3",
        # 索尼 α / Cyber-shot：ARW 为主，早期 SRF/SR2
        ".arw",
        ".srf",
        ".sr2",
        # 美能达 DiMAGE 等（索尼收购前机身，LibRaw 可读）
        ".mrw",
        # 尼康：NEF（单反/微单）、NRW（部分 Coolpix）
        ".nef",
        ".nrw",
        # 其它常见 RAW（与设备上传归组、预览管线一致）
        ".dng",
        ".orf",
        ".raf",
        ".rw2",
        ".pef",
        ".3fr",
    }
)


def normalize_stem(filename: str) -> str:
    return Path(filename).stem.lower()


def is_raw_ext(ext: str) -> bool:
    e = ext.lower() if ext.startswith(".") else f".{ext.lower()}"
    return e in RAW_EXTENSIONS


def assign_asset_to_group(db: Session, asset: Asset) -> PhotoGroup:
    stem = asset.stem_normalized
    batch = asset.batch_id
    uploader = asset.uploader_name

    q = select(PhotoGroup).where(
        PhotoGroup.batch_id == batch,
        PhotoGroup.uploader_name == uploader,
        PhotoGroup.stem_normalized == stem,
    )
    group = db.execute(q).scalar_one_or_none()
    if group is None:
        group = PhotoGroup(
            id=uuid.uuid4(),
            batch_id=batch,
            uploader_name=uploader,
            stem_normalized=stem,
            primary_asset_id=None,
        )
        db.add(group)
        db.flush()

    asset.photo_group_id = group.id
    db.flush()
    _recompute_primary(db, group)
    return group


def _recompute_primary(db: Session, group: PhotoGroup) -> None:
    assets = list(
        db.execute(select(Asset).where(Asset.photo_group_id == group.id).order_by(Asset.created_at)).scalars()
    )
    if not assets:
        group.primary_asset_id = None
        return

    def score(a: Asset) -> tuple[int, float]:
        # 越小越优先：普通图 < RAW < 视频；同档按上传先后
        tier, _ = primary_sort_key(a.ext if a.ext else "")
        ts = a.created_at.timestamp() if a.created_at else 0.0
        return (tier, ts)

    primary = min(assets, key=score)
    group.primary_asset_id = primary.id
