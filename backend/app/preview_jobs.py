from __future__ import annotations

import uuid

from fastapi import BackgroundTasks

from app.db import SessionLocal
from app.preview_service import process_asset_preview


def schedule_asset_preview(background_tasks: BackgroundTasks, asset_id: uuid.UUID) -> None:
    def job() -> None:
        db = SessionLocal()
        try:
            process_asset_preview(db, asset_id)
        finally:
            db.close()

    background_tasks.add_task(job)
