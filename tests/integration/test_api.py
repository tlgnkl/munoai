from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from backend.middleware.auth import get_current_user


@pytest.fixture
async def client():
    """Create a test client with mocked auth and DB."""
    with patch("backend.main.init_db", new_callable=AsyncMock):
        from backend.main import app

        # Override the auth dependency for all tests by default (no auth)
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as ac:
            yield ac


@pytest.fixture
def authed_client(client):
    """Apply auth override to the app for authenticated requests."""
    from backend.main import app

    async def fake_user():
        return "test_user_123"

    app.dependency_overrides[get_current_user] = fake_user
    yield client
    app.dependency_overrides.pop(get_current_user, None)


@pytest.fixture(autouse=True)
def clean_jobs():
    from backend.services import job_manager

    job_manager._jobs.clear()
    yield
    job_manager._jobs.clear()


class TestHealthEndpoint:
    async def test_health_ok(self, client):
        resp = await client.get("/api/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert "services" in data


class TestConfigEndpoint:
    async def test_returns_publishable_key(self, client):
        resp = await client.get("/api/config")
        assert resp.status_code == 200
        assert "clerk_publishable_key" in resp.json()


class TestGenerateEndpoint:
    @patch("backend.main._launch_pipeline")
    async def test_requires_auth(self, mock_launch, client):
        resp = await client.post("/api/generate", json={"prompt": "test"})
        assert resp.status_code == 401

    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    @patch("backend.main._launch_pipeline")
    async def test_creates_job(self, mock_launch, mock_db_count, authed_client):
        resp = await authed_client.post("/api/generate", json={"prompt": "A chill lo-fi track"})
        assert resp.status_code == 200
        data = resp.json()
        assert "job_id" in data
        assert data["status"] == "pending"
        assert data["prompt"] == "A chill lo-fi track"
        mock_launch.assert_called_once()

    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    @patch("backend.main._launch_pipeline")
    async def test_validates_empty_prompt(self, mock_launch, mock_db_count, authed_client):
        resp = await authed_client.post("/api/generate", json={"prompt": ""})
        assert resp.status_code == 422

    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    @patch("backend.main._launch_pipeline")
    async def test_validates_invalid_genre(self, mock_launch, mock_db_count, authed_client):
        resp = await authed_client.post("/api/generate", json={"prompt": "test", "genre": "reggaeton"})
        assert resp.status_code == 422


class TestJobEndpoint:
    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    @patch("backend.main._launch_pipeline")
    async def test_get_job(self, mock_launch, mock_db_count, authed_client):
        resp = await authed_client.post("/api/generate", json={"prompt": "test"})
        job_id = resp.json()["job_id"]

        resp = await authed_client.get(f"/api/jobs/{job_id}")
        assert resp.status_code == 200
        assert resp.json()["job_id"] == job_id

    async def test_get_job_requires_auth(self, client):
        resp = await client.get("/api/jobs/fake123")
        assert resp.status_code == 401

    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    @patch("backend.main._launch_pipeline")
    async def test_get_nonexistent_job(self, mock_launch, mock_db_count, authed_client):
        resp = await authed_client.get("/api/jobs/nonexistent")
        assert resp.status_code == 404


class TestCancelEndpoint:
    @patch("backend.services.job_manager.count_user_recent_jobs", new_callable=AsyncMock, return_value=0)
    @patch("backend.services.job_manager.save_job", new_callable=AsyncMock)
    @patch("backend.main._launch_pipeline")
    async def test_cancel_job(self, mock_launch, mock_save, mock_db_count, authed_client):
        resp = await authed_client.post("/api/generate", json={"prompt": "test"})
        job_id = resp.json()["job_id"]

        resp = await authed_client.post(f"/api/jobs/{job_id}/cancel")
        assert resp.status_code == 200
        assert resp.json()["status"] == "cancelled"

    async def test_cancel_requires_auth(self, client):
        resp = await client.post("/api/jobs/fake123/cancel")
        assert resp.status_code == 401


class TestHistoryEndpoint:
    @patch("backend.services.job_manager.get_user_history", new_callable=AsyncMock)
    async def test_get_history(self, mock_history, authed_client):
        mock_history.return_value = []
        resp = await authed_client.get("/api/history")
        assert resp.status_code == 200
        assert isinstance(resp.json(), list)

    async def test_history_requires_auth(self, client):
        resp = await client.get("/api/history")
        assert resp.status_code == 401


class TestPricingEndpoint:
    async def test_pricing_returns_all_sections(self, client):
        resp = await client.get("/api/pricing")
        assert resp.status_code == 200
        data = resp.json()
        assert "vocals" in data
        assert "instrumental" in data
        assert "llm" in data

    async def test_pricing_vocals_fields(self, client):
        resp = await client.get("/api/pricing")
        data = resp.json()
        assert "replicate_cost" in data["vocals"]
        assert "model_name" in data["vocals"]

    async def test_pricing_instrumental_fields(self, client):
        resp = await client.get("/api/pricing")
        data = resp.json()
        assert "gpu_base_seconds" in data["instrumental"]
        assert "cost_per_gpu_second" in data["instrumental"]


class TestSecurityHeaders:
    async def test_csp_header(self, client):
        resp = await client.get("/api/health")
        assert "Content-Security-Policy" in resp.headers
        assert "default-src 'self'" in resp.headers["Content-Security-Policy"]

    async def test_xframe_header(self, client):
        resp = await client.get("/api/health")
        assert resp.headers.get("X-Frame-Options") == "DENY"

    async def test_nosniff_header(self, client):
        resp = await client.get("/api/health")
        assert resp.headers.get("X-Content-Type-Options") == "nosniff"

    async def test_referrer_policy(self, client):
        resp = await client.get("/api/health")
        assert resp.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
