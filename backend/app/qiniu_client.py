from __future__ import annotations

import time
from urllib.parse import quote

from qiniu import Auth, BucketManager

from app.config import Settings


def build_auth(settings: Settings) -> Auth | None:
    if not settings.qiniu_access_key or not settings.qiniu_secret_key:
        return None
    return Auth(settings.qiniu_access_key, settings.qiniu_secret_key)


def upload_token(settings: Settings, key: str, fsize_limit: int) -> str:
    auth = build_auth(settings)
    if auth is None:
        raise RuntimeError("Qiniu credentials not configured")
    # fsize_limit <= 0：不设置 fsizeLimit，由七牛/存储侧约束（便于超大 4K 等素材）
    policy = {"fsizeLimit": fsize_limit} if fsize_limit > 0 else None
    return auth.upload_token(settings.qiniu_bucket, key=key, expires=3600, policy=policy)


def private_url(settings: Settings, key: str, expires: int = 3600) -> str:
    """生成私有下载链接。可选将 deadline 按秒对齐，使同一 key 在一段时间内 URL 不变，便于浏览器缓存。"""
    auth = build_auth(settings)
    if auth is None:
        raise RuntimeError("Qiniu credentials not configured")
    domain = settings.qiniu_domain.rstrip("/")
    if domain.startswith("http://") or domain.startswith("https://"):
        url = f"{domain}/{quote(key)}"
    else:
        url = f"https://{domain}/{quote(key)}"
    now = int(time.time())
    align = int(getattr(settings, "qiniu_private_url_align_seconds", 0) or 0)
    if align > 0:
        min_deadline = now + expires
        # 将 deadline 向上取整到 align 的倍数：相邻请求在多数时间内得到相同 URL
        deadline = ((min_deadline + align - 1) // align) * align
    else:
        deadline = now + expires
    if "?" in url:
        url += "&"
    else:
        url += "?"
    url = f"{url}e={deadline}"
    token = auth.token(url)
    return f"{url}&token={token}"


def public_url(settings: Settings, key: str) -> str:
    domain = settings.qiniu_domain.rstrip("/")
    if domain.startswith("http://") or domain.startswith("https://"):
        return f"{domain}/{quote(key)}"
    return f"https://{domain}/{quote(key)}"


def file_url(settings: Settings, key: str, expires: int = 3600) -> str:
    if settings.qiniu_private:
        return private_url(settings, key, expires=expires)
    return public_url(settings, key)


def delete_file(settings: Settings, key: str) -> None:
    auth = build_auth(settings)
    if auth is None:
        raise RuntimeError("Qiniu credentials not configured")
    mgr = BucketManager(auth)
    ret, info = mgr.delete(settings.qiniu_bucket, key)
    # 七牛删除不存在对象时常见 612，视为幂等成功
    if info.status_code not in (200, 612):
        raise RuntimeError(f"Qiniu delete failed: {info.status_code} {info.text_body} {ret}")
