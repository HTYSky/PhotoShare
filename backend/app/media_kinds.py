"""图片 / 视频扩展名与主图选择策略。"""

from __future__ import annotations

from typing import Literal

# 常见相机/手机/无人机视频（含 iPhone MOV/HEVC、尼康/索尼/三星 MP4/MXF 等）
VIDEO_EXTENSIONS = frozenset(
    {
        "mp4",
        "mov",
        "m4v",
        "webm",
        "mkv",
        "avi",
        "mpg",
        "mpeg",
        "wmv",
        "flv",
        "3gp",
        "3g2",
        "ts",
        "mts",
        "m2ts",
        "mxf",
        "insv",  # Insta360 等
        "lrf",  # 部分索尼代理
    }
)


def is_video_ext(ext: str) -> bool:
    e = ext.lower().lstrip(".")
    return e in VIDEO_EXTENSIONS


def media_type_for_ext(ext: str) -> Literal["image", "video"]:
    if is_video_ext(ext):
        return "video"
    return "image"


def primary_sort_key(ext: str) -> tuple[int, int]:
    """
    主图排序：普通图片优先于 RAW，再优先于视频（同 stem 下更像「照片」做主图）。
    元组越小越优先。
    """
    if is_video_ext(ext):
        return (2, 0)
    # 避免与 grouping 模块循环引用
    from app.grouping import is_raw_ext

    if is_raw_ext(ext):
        return (1, 0)
    return (0, 0)
