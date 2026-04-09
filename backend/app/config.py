from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "sqlite:///./photoshare.db"
    session_secret: str = "change-me-in-production-use-long-random-string"
    allowed_names: str = "Alice,Bob,Carol,Dave"

    qiniu_access_key: str = ""
    qiniu_secret_key: str = ""
    qiniu_bucket: str = ""
    qiniu_domain: str = ""  # CDN domain, e.g. cdn.example.com (no scheme)
    qiniu_upload_url: str = "https://up.qiniup.com"
    # 与存储区域一致，供前端 qiniu-js 分片/断点上传：z0 华东 z1 华北 z2 华南 na0 北美 as0 东南亚
    qiniu_region: str = "z0"
    qiniu_private: bool = True
    # 私有下载签名 deadline 对齐（秒）。>0 时同一资源在约一个对齐周期内 URL 不变，便于浏览器/ CDN 缓存；0 表示不对齐（与七牛 SDK 默认一致，几乎每次请求 URL 都不同）
    qiniu_private_url_align_seconds: int = 600

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    preview_max_edge: int = 2880
    thumb_max_edge: int = 480
    # 写入七牛上传策略 fsizeLimit；默认 500MB。不设上限：在 .env 中设为 0 或负数，则不在策略中限制单文件大小（仍受七牛与存储空间约束）
    upload_max_bytes: int = 500 * 1024 * 1024
    # 视频转码预览：0 表示仅受 hard_cap 限制；>0 时再缩短（节省时间与空间）
    video_preview_max_seconds: int = 0
    video_preview_hard_cap_seconds: int = 7200  # 最长转码时长（秒），防止极长素材占满 CPU

    @property
    def allowed_names_list(self) -> list[str]:
        raw = self.allowed_names.strip()
        if not raw:
            return []
        if raw.startswith("["):
            import json

            try:
                data = json.loads(raw)
                if isinstance(data, list):
                    return [str(x).strip() for x in data if str(x).strip()]
            except json.JSONDecodeError:
                pass
        return [p.strip() for p in raw.split(",") if p.strip()]

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
