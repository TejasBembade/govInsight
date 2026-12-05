from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(ROOT / '.env'), extra='ignore')
    database_url: str = 'sqlite:///./data/govinsight.db'
    admin_username: str = 'admin'
    admin_password: str = ''
    session_secret: str = ''
    cors_origins: str = 'http://localhost:5173,http://127.0.0.1:5173'
    gemini_api_key: str = ''
    gemini_model: str = 'gemini-3.5-flash-lite'
    max_upload_bytes: int = 10 * 1024 * 1024
    max_rows: int = 50000
    max_excel_uncompressed_bytes: int = 50 * 1024 * 1024
    low_utilization_threshold: float = 60.0
    large_gap_threshold: float = 0.4
    unusual_change_threshold: float = 0.5
    regional_disparity_threshold: float = 30.0

    @property
    def data_dir(self) -> Path:
        return ROOT / 'data'

    @property
    def llm_api_key(self) -> str:
        return self.gemini_api_key

    @property
    def llm_model(self) -> str:
        return self.gemini_model


settings = Settings()
