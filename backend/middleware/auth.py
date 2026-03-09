import asyncio
import logging
import time

import httpx
import jwt
from fastapi import Depends, HTTPException, Request

from backend.config import Settings, get_settings

logger = logging.getLogger(__name__)

_jwks_cache: dict | None = None
_jwks_fetched_at: float = 0.0
_jwks_lock = asyncio.Lock()
_JWKS_TTL_SECONDS = 3600  # Re-fetch JWKS every hour (handles key rotation)


async def _get_jwks(settings: Settings, *, force: bool = False) -> dict:
    """Fetch and cache Clerk JWKS keys with TTL."""
    global _jwks_cache, _jwks_fetched_at

    now = time.monotonic()
    if not force and _jwks_cache and (now - _jwks_fetched_at) < _JWKS_TTL_SECONDS:
        return _jwks_cache

    async with _jwks_lock:
        # Double-check after acquiring lock (another coroutine may have refreshed)
        now = time.monotonic()
        if not force and _jwks_cache and (now - _jwks_fetched_at) < _JWKS_TTL_SECONDS:
            return _jwks_cache

        # Derive the JWKS URL from the Clerk publishable key or use configured URL
        jwks_url = settings.clerk_jwks_url
        if not jwks_url:
            pk = settings.clerk_publishable_key
            if pk.startswith("pk_test_") or pk.startswith("pk_live_"):
                import base64
                encoded = pk.split("_", 2)[2]
                padding = 4 - len(encoded) % 4
                if padding != 4:
                    encoded += "=" * padding
                try:
                    domain = base64.b64decode(encoded).decode("utf-8").rstrip("$")
                    jwks_url = f"https://{domain}/.well-known/jwks.json"
                except Exception:
                    raise HTTPException(status_code=500, detail="Failed to derive Clerk JWKS URL")
            else:
                raise HTTPException(status_code=500, detail="Invalid Clerk publishable key format")

        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(jwks_url)
            resp.raise_for_status()
            _jwks_cache = resp.json()
            _jwks_fetched_at = time.monotonic()

        logger.info("Fetched JWKS from %s", jwks_url)
        return _jwks_cache


async def get_current_user(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> str:
    """Extract and validate Clerk JWT, return user_id (sub claim)."""
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Authorization header")

    token = auth_header[7:]

    try:
        jwks_data = await _get_jwks(settings)
        unverified_header = jwt.get_unverified_header(token)
        kid = unverified_header.get("kid")

        signing_key = None
        for key_data in jwks_data.get("keys", []):
            if key_data.get("kid") == kid:
                signing_key = jwt.algorithms.RSAAlgorithm.from_jwk(key_data)
                break

        if not signing_key:
            # Key not found — might be rotated. Force JWKS refresh and retry once.
            jwks_data = await _get_jwks(settings, force=True)
            for key_data in jwks_data.get("keys", []):
                if key_data.get("kid") == kid:
                    signing_key = jwt.algorithms.RSAAlgorithm.from_jwk(key_data)
                    break

        if not signing_key:
            raise HTTPException(status_code=401, detail="Unable to find matching signing key")

        payload = jwt.decode(
            token,
            signing_key,
            algorithms=["RS256"],
            options={"verify_aud": False},
        )

        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=401, detail="Token missing user identifier")

        return user_id

    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token has expired")
    except jwt.InvalidTokenError as e:
        raise HTTPException(status_code=401, detail=f"Invalid token: {e}")
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Auth error: %s", e)
        raise HTTPException(status_code=401, detail="Authentication failed")
