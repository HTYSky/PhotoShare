from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.config import Settings, get_settings
from app.deps import CurrentUser
from app.schemas import LoginRequest, MeResponse

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _canonical_name(raw: str, allowed: list[str]) -> str | None:
    name = raw.strip()
    if not name:
        return None
    for a in allowed:
        if a.casefold() == name.casefold():
            return a
    return None


@router.post("/login")
def login(
    body: LoginRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
):
    allowed = settings.allowed_names_list
    if not allowed:
        raise HTTPException(status_code=500, detail="服务器未配置白名单")
    canon = _canonical_name(body.name, allowed)
    if canon is None:
        raise HTTPException(status_code=403, detail="姓名不在白名单")
    request.session["uploader_name"] = canon
    return {"ok": True, "name": canon}


@router.post("/logout")
def logout(request: Request):
    request.session.clear()
    return {"ok": True}


@router.get("/me", response_model=MeResponse)
def me(user: CurrentUser):
    return MeResponse(name=user)
