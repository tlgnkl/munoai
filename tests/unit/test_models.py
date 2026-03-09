import pytest
from pydantic import ValidationError

from backend.models import (
    GenerateRequest,
    GenerationResult,
    GenerationVariant,
    HealthResponse,
    HistoryAlternative,
    HistoryItem,
    JobStatus,
)


class TestGenerateRequest:
    def test_valid_minimal(self):
        req = GenerateRequest(prompt="A chill lo-fi track")
        assert req.prompt == "A chill lo-fi track"
        assert req.duration == 10
        assert req.genre is None
        assert req.mood is None
        assert req.num_variations == 1
        assert req.model_quality == "large"
        assert req.enhance_prompt is True
        assert req.music_mode == "instrumental"

    def test_valid_full(self):
        req = GenerateRequest(
            prompt="Epic orchestral",
            duration=20,
            genre="cinematic",
            mood="energetic",
            num_variations=3,
            model_quality="medium",
            enhance_prompt=False,
            music_mode="instrumental",
        )
        assert req.duration == 20
        assert req.genre == "cinematic"
        assert req.num_variations == 3

    def test_empty_prompt_rejected(self):
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="")

    def test_prompt_too_long(self):
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="x" * 1001)

    def test_empty_genre_to_none(self):
        req = GenerateRequest(prompt="test", genre="")
        assert req.genre is None

    def test_empty_mood_to_none(self):
        req = GenerateRequest(prompt="test", mood="")
        assert req.mood is None

    def test_invalid_genre(self):
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="test", genre="reggaeton")

    def test_invalid_mood(self):
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="test", mood="angry")

    def test_duration_bounds(self):
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="test", duration=4)
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="test", duration=31)

    def test_num_variations_bounds(self):
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="test", num_variations=0)
        with pytest.raises(ValidationError):
            GenerateRequest(prompt="test", num_variations=4)

    def test_vocals_needs_lyrics_or_enhance(self):
        # Vocals without lyrics and without enhancement should fail
        with pytest.raises(ValidationError, match="Lyrics are required"):
            GenerateRequest(
                prompt="A pop song",
                music_mode="vocals",
                enhance_prompt=False,
            )

    def test_vocals_with_lyrics_ok(self):
        req = GenerateRequest(
            prompt="A pop song",
            music_mode="vocals",
            enhance_prompt=False,
            lyrics="[Verse]\nHello world",
        )
        assert req.lyrics == "[Verse]\nHello world"

    def test_vocals_with_enhance_ok(self):
        req = GenerateRequest(
            prompt="A pop song",
            music_mode="vocals",
            enhance_prompt=True,
        )
        assert req.music_mode == "vocals"

    def test_lyrics_max_length(self):
        with pytest.raises(ValidationError):
            GenerateRequest(
                prompt="test",
                music_mode="vocals",
                lyrics="x" * 3501,
            )


class TestJobStatus:
    def test_all_statuses(self):
        assert JobStatus.PENDING.value == "pending"
        assert JobStatus.ENHANCING_PROMPT.value == "enhancing_prompt"
        assert JobStatus.GENERATING.value == "generating"
        assert JobStatus.EVALUATING.value == "evaluating"
        assert JobStatus.COMPLETE.value == "complete"
        assert JobStatus.FAILED.value == "failed"


class TestGenerationVariant:
    def test_defaults(self):
        v = GenerationVariant(url="https://example.com/audio.mp3")
        assert v.score == 0.0
        assert v.reasoning == ""
        assert v.params == {}

    def test_full(self):
        v = GenerationVariant(
            url="https://example.com/audio.mp3",
            score=8.5,
            reasoning="Great match",
            params={"temperature": 1.0},
        )
        assert v.score == 8.5


class TestGenerationResult:
    def test_defaults(self):
        best = GenerationVariant(url="https://example.com/audio.mp3", score=8.0)
        r = GenerationResult(best=best)
        assert r.alternatives == []
        assert r.requested_variations == 1
        assert r.failed_count == 0


class TestHistoryItem:
    def test_minimal(self):
        item = HistoryItem(
            job_id="abc123",
            prompt="test",
            status=JobStatus.COMPLETE,
            created_at="2026-01-01T00:00:00Z",
        )
        assert item.result_url is None
        assert item.alternatives == []

    def test_with_alternatives(self):
        item = HistoryItem(
            job_id="abc123",
            prompt="test",
            status=JobStatus.COMPLETE,
            created_at="2026-01-01T00:00:00Z",
            alternatives=[
                HistoryAlternative(url="https://example.com/a.mp3", score=7.0, reasoning="Good"),
            ],
        )
        assert len(item.alternatives) == 1
        assert item.alternatives[0].score == 7.0


class TestHealthResponse:
    def test_defaults(self):
        h = HealthResponse()
        assert h.status == "ok"
        assert h.services == {}
