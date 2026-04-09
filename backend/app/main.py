from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware

from app.config import get_settings
from app.db import Base, engine
from app.routers import assets, auth, comments, download, groups, upload
from app.sqlite_migrate import migrate_sqlite_assets, migrate_sqlite_photo_groups, migrate_sqlite_photo_comments


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    Base.metadata.create_all(bind=engine)
    migrate_sqlite_assets(engine)
    migrate_sqlite_photo_groups(engine)
    migrate_sqlite_photo_comments(engine)
    app = FastAPI(title="PhotoShare API", lifespan=lifespan)
    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.session_secret,
        same_site="lax",
        https_only=False,
        max_age=14 * 24 * 3600,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(auth.router)
    app.include_router(upload.router)
    app.include_router(groups.router)
    app.include_router(comments.router)
    app.include_router(assets.router)
    app.include_router(download.router)
    return app


app = create_app()
