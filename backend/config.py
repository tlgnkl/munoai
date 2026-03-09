import logging
from functools import lru_cache

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings

logger = logging.getLogger(__name__)


class Settings(BaseSettings):
    replicate_api_token: str = ""
    openrouter_api_key: str = ""
    openrouter_model: str = "anthropic/claude-sonnet-4"
    clerk_secret_key: str = ""
    clerk_publishable_key: str = ""
    cors_origins: str = ""

    # Clerk JWKS endpoint (auto-derived from publishable key domain)
    clerk_jwks_url: str = ""

    # Clerk issuer for JWT validation (auto-derived from publishable key)
    clerk_expected_issuer: str = ""

    # Rate limiting
    rate_limit_per_user: int = Field(default=10, ge=1)  # max generations per hour per user

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}

    @model_validator(mode="after")
    def warn_missing_keys(self) -> "Settings":
        missing = []
        if not self.replicate_api_token:
            missing.append("REPLICATE_API_TOKEN")
        if not self.openrouter_api_key:
            missing.append("OPENROUTER_API_KEY")
        if not self.clerk_publishable_key:
            missing.append("CLERK_PUBLISHABLE_KEY")
        if missing:
            logger.warning(
                "Missing required env vars: %s — API calls will fail until set",
                ", ".join(missing),
            )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
