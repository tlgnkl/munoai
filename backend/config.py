from functools import lru_cache

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    replicate_api_token: str = ""
    openrouter_api_key: str = ""
    openrouter_model: str = "anthropic/claude-sonnet-4"
    clerk_secret_key: str = ""
    clerk_publishable_key: str = ""
    cors_origins: str = "*"

    # Clerk JWKS endpoint (auto-derived from secret key domain)
    clerk_jwks_url: str = ""

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


@lru_cache
def get_settings() -> Settings:
    return Settings()
