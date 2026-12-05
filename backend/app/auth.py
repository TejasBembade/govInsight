import base64
import hashlib
import hmac
import json
import secrets
import time
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session
from .config import settings
from .database import get_db
from .models import Administrator

security = HTTPBearer(auto_error=False)


def hash_password(password):
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), salt.encode(), 310000)
    return f'{salt}${digest.hex()}'


def verify_password(password, stored):
    salt, digest = stored.split('$', 1)
    actual = hashlib.pbkdf2_hmac('sha256', password.encode(), salt.encode(), 310000).hex()
    return hmac.compare_digest(actual, digest)


def session_secret():
    if settings.session_secret:
        return settings.session_secret.encode()
    path = settings.data_dir / '.session-secret'
    if not path.exists():
        try:
            with path.open('x') as handle:
                handle.write(secrets.token_hex(32))
            path.chmod(0o600)
        except FileExistsError:
            pass
    return path.read_bytes()


def issue_token(admin):
    payload = base64.urlsafe_b64encode(json.dumps({'id': admin.id, 'exp': int(time.time()) + 8 * 3600}).encode()).rstrip(b'=')
    signature = hmac.new(session_secret(), payload, hashlib.sha256).hexdigest()
    return payload.decode() + '.' + signature


def require_admin(credentials: HTTPAuthorizationCredentials = Depends(security), db: Session = Depends(get_db)):
    try:
        payload, signature = credentials.credentials.split('.')
        if not hmac.compare_digest(hmac.new(session_secret(), payload.encode(), hashlib.sha256).hexdigest(), signature):
            raise ValueError()
        data = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4)))
        admin = db.get(Administrator, int(data['id']))
        if data['exp'] <= time.time() or not admin:
            raise ValueError()
        return admin
    except (AttributeError, ValueError, KeyError, TypeError):
        raise HTTPException(401, 'Administrator authentication required', headers={'WWW-Authenticate': 'Bearer'})


class RateLimiter:
    """Bounded, per-process limiter suitable for this local single-worker MVP."""
    def __init__(self):
        self.requests = {}

    def check(self, request: Request, action: str, limit: int, window: int = 60):
        ip = request.client.host if request.client else 'local'
        key = (ip, action)
        now = time.monotonic()
        if key not in self.requests and len(self.requests) >= 10000:
            self.requests = {k: v for k, v in self.requests.items() if v and v[-1] > now - 3600}
            if len(self.requests) >= 10000:
                raise HTTPException(429, 'Request capacity reached. Please try again shortly.')
        times = [t for t in self.requests.get(key, []) if t > now - window]
        if len(times) >= limit:
            raise HTTPException(429, 'Too many requests. Please try again shortly.', headers={'Retry-After': str(window)})
        self.requests[key] = times + [now]


limiter = RateLimiter()
