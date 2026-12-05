from contextlib import asynccontextmanager
import logging
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session
from .auth import hash_password, issue_token, limiter, verify_password
from .config import settings
from .database import Base, engine, get_db, SessionLocal
from .models import Administrator, Scheme
from .routes import ai, analytics, ingestion, workspace, workspace_chat

CATALOG = [
    ('MGNREGA', 'Rural development', 'Mahatma Gandhi National Rural Employment Guarantee Act: rural wage employment.'),
    ('PMAY', 'Housing', 'Pradhan Mantri Awas Yojana: housing assistance. Sources may distinguish urban and rural components.'),
    ('Swachh Bharat Mission', 'Sanitation', 'Sanitation and waste management programmes; retain source component definitions.'),
    ('PM-KISAN', 'Agriculture', 'Pradhan Mantri Kisan Samman Nidhi: income support for eligible farmer families.'),
    ('Jal Jeevan Mission', 'Water', 'Rural household tap water connections and service delivery.'),
]


def initialize_database():
    Base.metadata.create_all(engine)
    for folder in ('uploads', 'documents', 'boundaries'):
        (settings.data_dir / folder).mkdir(parents=True, exist_ok=True)
    with SessionLocal() as db:
        for name, category, description in CATALOG:
            if not db.query(Scheme).filter(Scheme.name == name).first():
                db.add(Scheme(name=name, category=category, description=description))
        if settings.admin_password:
            admin = db.query(Administrator).filter(Administrator.username == settings.admin_username).first()
            if not admin:
                db.add(Administrator(username=settings.admin_username, password_hash=hash_password(settings.admin_password)))
            elif not verify_password(settings.admin_password, admin.password_hash):
                admin.password_hash = hash_password(settings.admin_password)
        db.commit()


@asynccontextmanager
async def lifespan(app):
    initialize_database()
    yield


app = FastAPI(title='GovInsight', version='1.0.0', lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(',') if o.strip()],
                   allow_credentials=False, allow_methods=['GET', 'POST'], allow_headers=['Authorization', 'Content-Type'])
app.include_router(workspace.router, prefix='/api')
app.include_router(workspace_chat.router, prefix='/api/workspace', tags=['Dataset assistant'])
# Retain protected publication APIs for stored records; the compact UI uses only the CSV workspace.
app.include_router(ingestion.router, prefix='/api', tags=['Dataset ingestion'], include_in_schema=False)
app.include_router(analytics.router, prefix='/api', tags=['Analytics'], include_in_schema=False)
app.include_router(ai.router, prefix='/api', tags=['Assistant and insights'], include_in_schema=False)
(settings.data_dir / 'boundaries').mkdir(exist_ok=True)
app.mount('/boundaries', StaticFiles(directory=str(settings.data_dir / 'boundaries')), name='boundaries')


@app.middleware('http')
async def response_headers(request, call_next):
    response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    if request.url.path.startswith(('/api/admin', '/api/submissions', '/api/workspace')) or request.url.path == '/api/auth/login':
        response.headers['Cache-Control'] = 'no-store'
    return response


@app.exception_handler(IntegrityError)
async def integrity_error(request, exc):
    return JSONResponse(status_code=409, content={'detail': 'The record conflicts with existing data. Refresh and review the submission.'})


@app.exception_handler(SQLAlchemyError)
async def database_error(request, exc):
    logging.getLogger('govinsight').error('Database operation failed: %s', type(exc).__name__)
    return JSONResponse(status_code=500, content={'detail': 'Database operation failed. No partial import was published.'})


@app.exception_handler(Exception)
async def unexpected_error(request, exc):
    logging.getLogger('govinsight').exception('Unhandled server error')
    return JSONResponse(status_code=500, content={'detail': 'An unexpected server error occurred. Check the backend logs.'})


@app.get('/api/health')
def health():
    return {'status': 'ok', 'llm_configured': bool(settings.gemini_api_key), 'admin_configured': bool(settings.admin_password)}


class Login(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=256)


@app.post('/api/auth/login', include_in_schema=False)
def login(body: Login, request: Request, db: Session = Depends(get_db)):
    limiter.check(request, 'login', 10, 300)
    admin = db.query(Administrator).filter(Administrator.username == body.username).first()
    if not admin or not verify_password(body.password, admin.password_hash):
        raise HTTPException(401, 'Incorrect administrator username or password.')
    return {'access_token': issue_token(admin), 'token_type': 'bearer'}
