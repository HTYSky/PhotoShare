"""SQLite 一次性迁移：为 assets 增加 content_hash，并去掉 original_key 的唯一约束（允许多条记录引用同一七牛对象）。"""

from __future__ import annotations

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine


def migrate_sqlite_assets(engine: Engine) -> None:
    url = str(engine.url)
    if not url.startswith("sqlite"):
        return

    insp = inspect(engine)
    if not insp.has_table("assets"):
        return

    cols = {c["name"] for c in insp.get_columns("assets")}
    ucs = insp.get_unique_constraints("assets")
    has_unique_ok = any(
        "original_key" in (u.get("column_names") or []) for u in ucs
    )
    need_rebuild = has_unique_ok or "content_hash" not in cols

    if not need_rebuild:
        return

    with engine.begin() as conn:
        conn.execute(text("PRAGMA foreign_keys=OFF"))
        conn.execute(text("ALTER TABLE assets RENAME TO assets_old"))
        conn.execute(
            text(
                """
                CREATE TABLE assets (
                    id TEXT NOT NULL,
                    original_key VARCHAR(1024) NOT NULL,
                    preview_key VARCHAR(1024),
                    thumb_key VARCHAR(1024),
                    original_filename VARCHAR(1024) NOT NULL,
                    stem_normalized VARCHAR(512) NOT NULL,
                    ext VARCHAR(32) NOT NULL,
                    mime VARCHAR(256),
                    file_size INTEGER NOT NULL,
                    uploader_name VARCHAR(128) NOT NULL,
                    batch_id VARCHAR(64) NOT NULL,
                    preview_status VARCHAR(16) NOT NULL,
                    preview_error TEXT,
                    exif_json TEXT,
                    latitude FLOAT,
                    longitude FLOAT,
                    captured_at TIMESTAMP,
                    photo_group_id TEXT,
                    created_at TIMESTAMP NOT NULL,
                    content_hash VARCHAR(64),
                    PRIMARY KEY (id),
                    FOREIGN KEY(photo_group_id) REFERENCES photo_groups (id)
                )
                """
            )
        )
        if "content_hash" in cols:
            conn.execute(
                text(
                    """
                    INSERT INTO assets (
                        id, original_key, preview_key, thumb_key, original_filename,
                        stem_normalized, ext, mime, file_size, uploader_name, batch_id,
                        preview_status, preview_error, exif_json, latitude, longitude,
                        captured_at, photo_group_id, created_at, content_hash
                    )
                    SELECT
                        id, original_key, preview_key, thumb_key, original_filename,
                        stem_normalized, ext, mime, file_size, uploader_name, batch_id,
                        preview_status, preview_error, exif_json, latitude, longitude,
                        captured_at, photo_group_id, created_at, content_hash
                    FROM assets_old
                    """
                )
            )
        else:
            conn.execute(
                text(
                    """
                    INSERT INTO assets (
                        id, original_key, preview_key, thumb_key, original_filename,
                        stem_normalized, ext, mime, file_size, uploader_name, batch_id,
                        preview_status, preview_error, exif_json, latitude, longitude,
                        captured_at, photo_group_id, created_at, content_hash
                    )
                    SELECT
                        id, original_key, preview_key, thumb_key, original_filename,
                        stem_normalized, ext, mime, file_size, uploader_name, batch_id,
                        preview_status, preview_error, exif_json, latitude, longitude,
                        captured_at, photo_group_id, created_at, NULL
                    FROM assets_old
                    """
                )
            )
        conn.execute(text("DROP TABLE assets_old"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_original_key ON assets (original_key)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_content_hash ON assets (content_hash)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_stem_normalized ON assets (stem_normalized)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_uploader_name ON assets (uploader_name)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_batch_id ON assets (batch_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_preview_status ON assets (preview_status)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_photo_group_id ON assets (photo_group_id)"))
        conn.execute(text("PRAGMA foreign_keys=ON"))


def migrate_sqlite_photo_groups(engine: Engine) -> None:
    """为 photo_groups 增加 display_rotation（SQLite 增量迁移）。"""
    url = str(engine.url)
    if not url.startswith("sqlite"):
        return
    insp = inspect(engine)
    if not insp.has_table("photo_groups"):
        return
    cols = {c["name"] for c in insp.get_columns("photo_groups")}
    if "display_rotation" in cols:
        return
    with engine.begin() as conn:
        conn.execute(
            text("ALTER TABLE photo_groups ADD COLUMN display_rotation INTEGER NOT NULL DEFAULT 0")
        )


def migrate_sqlite_photo_comments(engine: Engine) -> None:
    """创建 photo_comments 表（SQLite 增量迁移）。"""
    url = str(engine.url)
    if not url.startswith("sqlite"):
        return
    insp = inspect(engine)
    if insp.has_table("photo_comments"):
        return
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE photo_comments (
                    id TEXT NOT NULL,
                    photo_group_id TEXT NOT NULL,
                    author_name VARCHAR(128) NOT NULL,
                    body TEXT NOT NULL,
                    created_at TIMESTAMP NOT NULL,
                    PRIMARY KEY (id),
                    FOREIGN KEY(photo_group_id) REFERENCES photo_groups (id) ON DELETE CASCADE
                )
                """
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_photo_comments_photo_group_id ON photo_comments (photo_group_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_photo_comments_author_name ON photo_comments (author_name)"))
