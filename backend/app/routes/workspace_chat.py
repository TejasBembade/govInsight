from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from ..auth import limiter
from ..database import get_db
from ..services.ai.dataset_chat import answer_dataset

router = APIRouter()


class Message(BaseModel):
    role: Literal['user', 'assistant']
    content: str = Field(max_length=4000)


class DatasetQuestion(BaseModel):
    dataset_id: str = Field(min_length=1, max_length=100)
    tracking_token: Optional[str] = Field(default=None, max_length=150)
    question: str = Field(min_length=2, max_length=2000)
    history: List[Message] = Field(default_factory=list, max_length=12)


@router.post('/assistant')
def assistant(body: DatasetQuestion, request: Request, db: Session = Depends(get_db)):
    limiter.check(request, 'dataset-assistant', 20)
    return answer_dataset(db, body.dataset_id, body.tracking_token, body.question.strip(), [m.model_dump() for m in body.history])
