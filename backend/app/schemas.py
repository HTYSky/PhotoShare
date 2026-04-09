from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models import PreviewStatus


class LoginRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)


class MeResponse(BaseModel):
    name: str


class UploadTokenRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=1024)
    batch_id: str = Field(min_length=1, max_length=64)
    file_size: int = Field(ge=1)


class UploadTokenResponse(BaseModel):
    key: str
    token: str
    domain: str
    bucket: str
    upload_url: str = "https://up.qiniup.com"
    region: str = "z0"


def _norm_sha256(v: str) -> str:
    h = v.strip().lower()
    if len(h) != 64 or any(c not in "0123456789abcdef" for c in h):
        raise ValueError("content_sha256 须为 64 位十六进制")
    return h


class UploadCheckRequest(BaseModel):
    content_sha256: str = Field(min_length=64, max_length=64)
    file_size: int = Field(ge=1)

    @field_validator("content_sha256")
    @classmethod
    def v_hash(cls, v: str) -> str:
        return _norm_sha256(v)


class UploadCheckResponse(BaseModel):
    duplicate: bool
    source_asset_id: uuid.UUID | None = None


class UploadCloneRequest(BaseModel):
    source_asset_id: uuid.UUID
    content_sha256: str = Field(min_length=64, max_length=64)
    file_size: int = Field(ge=1)
    filename: str = Field(min_length=1, max_length=1024)
    batch_id: str = Field(min_length=1, max_length=64)

    @field_validator("content_sha256")
    @classmethod
    def v_hash(cls, v: str) -> str:
        return _norm_sha256(v)


class UploadCompleteRequest(BaseModel):
    key: str
    filename: str = Field(min_length=1, max_length=1024)
    batch_id: str = Field(min_length=1, max_length=64)
    file_size: int = Field(ge=0)
    mime: str | None = None
    content_sha256: str = Field(min_length=64, max_length=64)

    @field_validator("content_sha256")
    @classmethod
    def v_hash(cls, v: str) -> str:
        return _norm_sha256(v)


class UploadCompleteResponse(BaseModel):
    asset_id: uuid.UUID


class AssetOut(BaseModel):
    id: uuid.UUID
    original_filename: str
    ext: str
    file_size: int
    content_hash: str | None = None
    uploader_name: str
    batch_id: str
    preview_status: PreviewStatus
    preview_error: str | None
    latitude: float | None
    longitude: float | None
    captured_at: datetime | None
    exif_json: dict[str, Any] | None = None
    capture_device: str | None = Field(
        default=None,
        description="由 EXIF 提取的机型展示名（Model 或 Make），列表接口也会返回",
    )
    thumb_url: str | None = None
    preview_url: str | None = None
    is_raw: bool
    """image 或 video，由扩展名推断。"""
    media_type: Literal["image", "video"] = Field(default="image")
    photo_group_id: uuid.UUID | None

    model_config = ConfigDict(from_attributes=True)


class PhotoGroupOut(BaseModel):
    id: uuid.UUID
    batch_id: str
    uploader_name: str
    stem_normalized: str
    primary_asset_id: uuid.UUID | None
    member_asset_ids: list[uuid.UUID]
    has_raw_member: bool = False
    has_live_photo_bundle: bool = Field(
        default=False,
        description="同 stem 下既有静图又有视频（如 iPhone 实况、三星动态照片）",
    )
    display_rotation: int = 0
    format_tags: list[str] = Field(default_factory=list)
    device_tags: list[str] = Field(
        default_factory=list,
        description="组内各资产去重后的拍摄设备标签（EXIF）",
    )
    created_at: datetime
    primary: AssetOut


class GroupRotationUpdate(BaseModel):
    display_rotation: int = Field(..., ge=0, lt=360)

    @field_validator("display_rotation")
    @classmethod
    def v_rotation(cls, v: int) -> int:
        if v not in (0, 90, 180, 270):
            raise ValueError("display_rotation 须为 0、90、180 或 270")
        return v


class CommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


class CommentOut(BaseModel):
    id: uuid.UUID
    photo_group_id: uuid.UUID
    author_name: str
    body: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class DownloadRequest(BaseModel):
    group_ids: list[uuid.UUID] = Field(default_factory=list)
    asset_ids: list[uuid.UUID] = Field(default_factory=list)
    format: Literal["all", "jpeg_only", "raw_only", "original"] = "all"
    """若为非空，仅打包扩展名在此列表内的资产（大写、无点，如 CR3、MOV）；与 format 同时存在时以此为准。"""
    include_extensions: list[str] | None = None


class BulkAssetDeleteRequest(BaseModel):
    group_ids: list[uuid.UUID] = Field(default_factory=list)
    asset_ids: list[uuid.UUID] = Field(default_factory=list)
