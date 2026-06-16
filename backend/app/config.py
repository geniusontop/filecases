from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "FileCases"
    database_url: str = Field(
        default="postgresql+psycopg://filecases:filecases@db:5432/filecases"
    )
    secret_key: str = Field(default="change-me-in-production")
    access_token_expire_minutes: int = 60 * 8
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    storage_dir: Path = Path("/app/storage")
    max_upload_mb: int = 20
    admin_email: str = "admin@filecases.local"
    admin_password: str = "Admin12345!"
    admin_name: str = "System Administrator"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
