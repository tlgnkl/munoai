import base64
import time
from unittest.mock import AsyncMock, MagicMock, patch

import jwt as pyjwt
import pytest
from fastapi import HTTPException

from backend.middleware.auth import _derive_clerk_domain, _get_issuer, get_current_user


class TestDeriveClerkDomain:
    def test_valid_test_key(self):
        # pk_test_ + base64("test.clerk.accounts.dev$")
        encoded = base64.b64encode(b"test.clerk.accounts.dev$").decode().rstrip("=")
        pk = f"pk_test_{encoded}"
        domain = _derive_clerk_domain(pk)
        assert domain == "test.clerk.accounts.dev"

    def test_valid_live_key(self):
        encoded = base64.b64encode(b"live.clerk.accounts.dev$").decode().rstrip("=")
        pk = f"pk_live_{encoded}"
        domain = _derive_clerk_domain(pk)
        assert domain == "live.clerk.accounts.dev"

    def test_invalid_prefix(self):
        with pytest.raises(ValueError, match="Invalid Clerk publishable key format"):
            _derive_clerk_domain("sk_test_xxx")

    def test_empty_key(self):
        with pytest.raises(ValueError):
            _derive_clerk_domain("")


class TestGetIssuer:
    def test_explicit_issuer(self):
        settings = MagicMock()
        settings.clerk_expected_issuer = "https://custom.clerk.dev"
        result = _get_issuer(settings)
        assert result == "https://custom.clerk.dev"

    def test_derived_from_pk(self):
        settings = MagicMock()
        settings.clerk_expected_issuer = ""
        encoded = base64.b64encode(b"test.clerk.accounts.dev$").decode().rstrip("=")
        settings.clerk_publishable_key = f"pk_test_{encoded}"
        result = _get_issuer(settings)
        assert result == "https://test.clerk.accounts.dev"

    def test_invalid_pk_returns_empty(self):
        settings = MagicMock()
        settings.clerk_expected_issuer = ""
        settings.clerk_publishable_key = "invalid"
        result = _get_issuer(settings)
        assert result == ""


class TestGetCurrentUser:
    def _make_request(self, auth_value: str) -> MagicMock:
        request = MagicMock()
        request.headers = {"Authorization": auth_value} if auth_value else {}
        return request

    async def test_missing_auth_header(self):
        request = self._make_request("")

        with pytest.raises(HTTPException) as exc_info:
            await get_current_user(request, MagicMock())
        assert exc_info.value.status_code == 401
        assert "Missing" in exc_info.value.detail

    async def test_invalid_bearer_format(self):
        request = self._make_request("Basic abc123")

        with pytest.raises(HTTPException) as exc_info:
            await get_current_user(request, MagicMock())
        assert exc_info.value.status_code == 401

    @patch("backend.middleware.auth._get_jwks", new_callable=AsyncMock)
    async def test_expired_token(self, mock_jwks):
        from cryptography.hazmat.backends import default_backend
        from cryptography.hazmat.primitives.asymmetric import rsa

        # Generate a test RSA key pair
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048, backend=default_backend())
        public_key = private_key.public_key()

        # Create expired token
        token = pyjwt.encode(
            {"sub": "user_123", "exp": int(time.time()) - 3600, "iss": "https://test.clerk.dev"},
            private_key,
            algorithm="RS256",
            headers={"kid": "test-key-id"},
        )

        # Mock JWKS response
        jwk_dict = pyjwt.algorithms.RSAAlgorithm.to_jwk(public_key, as_dict=True)
        jwk_dict["kid"] = "test-key-id"
        mock_jwks.return_value = {"keys": [jwk_dict]}

        request = self._make_request(f"Bearer {token}")

        settings = MagicMock()
        settings.clerk_expected_issuer = ""
        settings.clerk_publishable_key = "invalid"

        with pytest.raises(HTTPException) as exc_info:
            await get_current_user(request, settings)
        assert exc_info.value.status_code == 401
        assert "expired" in exc_info.value.detail.lower()

    @patch("backend.middleware.auth._get_jwks", new_callable=AsyncMock)
    async def test_missing_kid(self, mock_jwks):
        mock_jwks.return_value = {"keys": [{"kid": "other-key"}]}

        request = self._make_request(
            "Bearer eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiIsImtpZCI6InRlc3Qta2V5In0.eyJzdWIiOiJ1c2VyXzEyMyJ9.fake"
        )

        settings = MagicMock()

        with pytest.raises(HTTPException) as exc_info:
            await get_current_user(request, settings)
        assert exc_info.value.status_code == 401

    @patch("backend.middleware.auth._get_issuer", return_value="https://test.clerk.dev")
    @patch("backend.middleware.auth._get_jwks", new_callable=AsyncMock)
    async def test_valid_token(self, mock_jwks, mock_issuer):
        from cryptography.hazmat.backends import default_backend
        from cryptography.hazmat.primitives.asymmetric import rsa

        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048, backend=default_backend())
        public_key = private_key.public_key()

        token = pyjwt.encode(
            {"sub": "user_123", "exp": int(time.time()) + 3600, "iss": "https://test.clerk.dev"},
            private_key,
            algorithm="RS256",
            headers={"kid": "test-key-id"},
        )

        jwk_dict = pyjwt.algorithms.RSAAlgorithm.to_jwk(public_key, as_dict=True)
        jwk_dict["kid"] = "test-key-id"
        mock_jwks.return_value = {"keys": [jwk_dict]}

        request = self._make_request(f"Bearer {token}")
        settings = MagicMock()
        settings.clerk_expected_issuer = "https://test.clerk.dev"

        user_id = await get_current_user(request, settings)
        assert user_id == "user_123"
