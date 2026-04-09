from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from app.deps import CurrentUser, DbSession
from app.models import PhotoComment, PhotoGroup
from app.schemas import CommentCreate, CommentOut

router = APIRouter(prefix="/api", tags=["comments"])


@router.get("/groups/{group_id}/comments", response_model=list[CommentOut])
def list_comments(group_id: uuid.UUID, user: CurrentUser, db: DbSession):
    g = db.get(PhotoGroup, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="分组不存在")
    rows = list(
        db.execute(
            select(PhotoComment)
            .where(PhotoComment.photo_group_id == group_id)
            .order_by(PhotoComment.created_at.asc())
        )
        .scalars()
        .all()
    )
    return rows


@router.post("/groups/{group_id}/comments", response_model=CommentOut)
def create_comment(
    group_id: uuid.UUID,
    body: CommentCreate,
    user: CurrentUser,
    db: DbSession,
):
    g = db.get(PhotoGroup, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="分组不存在")
    text = body.body.strip()
    if not text:
        raise HTTPException(status_code=400, detail="评论不能为空")
    c = PhotoComment(
        photo_group_id=group_id,
        author_name=user,
        body=text,
    )
    db.add(c)
    db.commit()
    db.refresh(c)
    return CommentOut.model_validate(c)


@router.delete("/comments/{comment_id}")
def delete_comment(comment_id: uuid.UUID, user: CurrentUser, db: DbSession):
    c = db.get(PhotoComment, comment_id)
    if c is None:
        raise HTTPException(status_code=404, detail="评论不存在")
    if c.author_name.casefold() != user.casefold():
        raise HTTPException(status_code=403, detail="只能删除自己的评论")
    db.delete(c)
    db.commit()
    return {"ok": True}
