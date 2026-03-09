import os

import pytest

# Set test env vars before importing any backend code
os.environ.setdefault("REPLICATE_API_TOKEN", "test-replicate-token")
os.environ.setdefault("OPENROUTER_API_KEY", "test-openrouter-key")
os.environ.setdefault("CLERK_PUBLISHABLE_KEY", "pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk")
os.environ.setdefault("CLERK_SECRET_KEY", "sk_test_xxxx")
os.environ.setdefault("CORS_ORIGINS", "")


@pytest.fixture
def mock_settings():
    """Return test settings without touching real .env."""
    from backend.config import Settings

    return Settings(
        replicate_api_token="test-replicate-token",
        openrouter_api_key="test-openrouter-key",
        clerk_publishable_key="pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk",
        clerk_secret_key="sk_test_xxxx",
        cors_origins="",
    )


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
def job_store():
    """Clean job store for each test."""
    from backend.services import job_manager

    job_manager._jobs.clear()
    yield job_manager._jobs
    job_manager._jobs.clear()


@pytest.fixture
def sample_variations():
    return [
        {"url": "https://example.com/audio1.mp3", "params": {"temperature": 1.0, "top_k": 250}},
        {"url": "https://example.com/audio2.mp3", "params": {"temperature": 0.8, "top_k": 150}},
    ]
