from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.db import get_db


DbSession = Annotated[Session, Depends(get_db)]


def require_user(request: Request, settings: Annotated[Settings, Depends(get_settings)]) -> str:
    name = request.session.get("uploader_name")
    if not name or not isinstance(name, str):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="未登录")
    allowed = settings.allowed_names_list
    if not any(a.casefold() == name.casefold() for a in allowed):
        request.session.clear()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="不在白名单")
    return name


CurrentUser = Annotated[str, Depends(require_user)]
