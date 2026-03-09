from datetime import datetime
from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

GENRES = Literal[
    "jazz",
    "lo-fi",
    "classical",
    "electronic",
    "ambient",
    "rock",
    "hip-hop",
    "pop",
    "folk",
    "cinematic",
]
MOODS = Literal[
    "happy",
    "sad",
    "relaxing",
    "energetic",
    "dark",
    "uplifting",
    "mysterious",
    "romantic",
]
MUSIC_MODES = Literal["instrumental", "vocals"]


class JobStatus(str, Enum):
    PENDING = "pending"
    ENHANCING_PROMPT = "enhancing_prompt"
    GENERATING = "generating"
    EVALUATING = "evaluating"
    COMPLETE = "complete"
    FAILED = "failed"


MODEL_QUALITY = Literal["large", "medium"]


class GenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1000)
    lyrics: Optional[str] = Field(default=None, max_length=3500)
    music_mode: MUSIC_MODES = "instrumental"
    duration: int = Field(default=10, ge=5, le=30)
    genre: Optional[GENRES] = None
    mood: Optional[MOODS] = None
    num_variations: int = Field(default=1, ge=1, le=3)
    model_quality: MODEL_QUALITY = "large"
    enhance_prompt: bool = True

    @field_validator("genre", "mood", mode="before")
    @classmethod
    def empty_str_to_none(cls, v: str | None) -> str | None:
        return v or None

    @model_validator(mode="after")
    def vocals_needs_enhance_or_lyrics(self) -> "GenerateRequest":
        """Vocals without lyrics AND without enhancement would send empty lyrics to MiniMax."""
        if self.music_mode == "vocals" and not (self.lyrics or "").strip() and not self.enhance_prompt:
            raise ValueError("Lyrics are required when prompt enhancement is disabled in vocals mode")
        return self


class GenerationVariant(BaseModel):
    url: str
    score: float = 0.0
    reasoning: str = ""
    params: dict = {}


class GenerationResult(BaseModel):
    best: GenerationVariant
    alternatives: list[GenerationVariant] = []
    requested_variations: int = 1
    failed_count: int = 0


class JobResponse(BaseModel):
    job_id: str
    status: JobStatus
    prompt: str
    enhanced_prompt: Optional[str] = None
    result: Optional[GenerationResult] = None
    error: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime] = None


class HistoryAlternative(BaseModel):
    url: str
    score: float = 0.0
    reasoning: str = ""


class HistoryItem(BaseModel):
    job_id: str
    prompt: str
    status: JobStatus
    result_url: Optional[str] = None
    score: Optional[float] = None
    created_at: datetime
    music_mode: Optional[str] = None
    duration: Optional[int] = None
    genre: Optional[str] = None
    mood: Optional[str] = None
    enhanced_prompt: Optional[str] = None
    reasoning: Optional[str] = None
    alternatives: list[HistoryAlternative] = []
    error: Optional[str] = None
    lyrics: Optional[str] = None


class HealthResponse(BaseModel):
    status: str = "ok"
    services: dict = {}
