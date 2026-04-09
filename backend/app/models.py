import enum
import uuid
from datetime import datetime

from sqlalchemy import DateTime, Enum, Float, ForeignKey, Integer, JSON, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class PreviewStatus(str, enum.Enum):
    pending = "pending"
    processing = "processing"
    ready = "ready"
    failed = "failed"


class PhotoGroup(Base):
    __tablename__ = "photo_groups"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    batch_id: Mapped[str] = mapped_column(String(64), index=True)
    uploader_name: Mapped[str] = mapped_column(String(128), index=True)
    stem_normalized: Mapped[str] = mapped_column(String(512), index=True)
    primary_asset_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    # 预览展示旋转（仅影响前端展示，不重新编码原图/缩略图）；0/90/180/270
    display_rotation: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=datetime.utcnow)

    assets: Mapped[list["Asset"]] = relationship("Asset", back_populates="group")
    comments: Mapped[list["PhotoComment"]] = relationship(
        "PhotoComment", back_populates="group", cascade="all, delete-orphan"
    )


class PhotoComment(Base):
    __tablename__ = "photo_comments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    photo_group_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("photo_groups.id", ondelete="CASCADE"), index=True
    )
    author_name: Mapped[str] = mapped_column(String(128), index=True)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=datetime.utcnow)

    group: Mapped["PhotoGroup"] = relationship("PhotoGroup", back_populates="comments")


class Asset(Base):
    __tablename__ = "assets"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # 多条 Asset 可指向同一七牛对象（内容去重后复用）
    original_key: Mapped[str] = mapped_column(String(1024), index=True)
    preview_key: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    thumb_key: Mapped[str | None] = mapped_column(String(1024), nullable=True)

    original_filename: Mapped[str] = mapped_column(String(1024))
    stem_normalized: Mapped[str] = mapped_column(String(512), index=True)
    ext: Mapped[str] = mapped_column(String(32))
    mime: Mapped[str | None] = mapped_column(String(256), nullable=True)
    file_size: Mapped[int] = mapped_column(Integer, default=0)
    content_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)

    uploader_name: Mapped[str] = mapped_column(String(128), index=True)
    batch_id: Mapped[str] = mapped_column(String(64), index=True)

    preview_status: Mapped[PreviewStatus] = mapped_column(
        Enum(PreviewStatus, values_callable=lambda x: [e.value for e in x]),
        default=PreviewStatus.pending,
        index=True,
    )
    preview_error: Mapped[str | None] = mapped_column(Text, nullable=True)

    exif_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    photo_group_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("photo_groups.id"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=datetime.utcnow)

    group: Mapped["PhotoGroup | None"] = relationship("PhotoGroup", back_populates="assets")
