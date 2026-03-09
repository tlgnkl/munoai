from backend.models import GenerationVariant
from backend.services.audio_analyzer import AudioAnalysis
from backend.services.evaluator import _apply_audio_adjustments, _default_scoring, _parse_evaluation


class TestParseEvaluation:
    def test_single_variation(self):
        text = "VARIATION_0: score=8.5 reasoning=Great match for the requested genre"
        variations = [{"url": "https://example.com/a.mp3", "params": {"temperature": 1.0}}]
        result = _parse_evaluation(text, variations)
        assert len(result) == 1
        assert result[0].score == 8.5
        assert result[0].reasoning == "Great match for the requested genre"
        assert result[0].url == "https://example.com/a.mp3"

    def test_multiple_variations_sorted_by_score(self):
        text = (
            "VARIATION_0: score=6 reasoning=Decent\n"
            "VARIATION_1: score=9 reasoning=Excellent\n"
            "VARIATION_2: score=7.5 reasoning=Good"
        )
        variations = [
            {"url": "https://example.com/a.mp3", "params": {"temperature": 1.0}},
            {"url": "https://example.com/b.mp3", "params": {"temperature": 0.8}},
            {"url": "https://example.com/c.mp3", "params": {"temperature": 1.2}},
        ]
        result = _parse_evaluation(text, variations)
        assert len(result) == 3
        assert result[0].score == 9.0  # Highest first
        assert result[0].url == "https://example.com/b.mp3"
        assert result[1].score == 7.5
        assert result[2].score == 6.0

    def test_missing_variation_gets_default(self):
        text = "VARIATION_0: score=8 reasoning=Good"
        variations = [
            {"url": "https://example.com/a.mp3", "params": {"temperature": 1.0}},
            {"url": "https://example.com/b.mp3", "params": {"temperature": 0.8}},
        ]
        result = _parse_evaluation(text, variations)
        assert len(result) == 2
        # Variation 1 should get default score 5.0
        default_var = [v for v in result if v.url == "https://example.com/b.mp3"][0]
        assert default_var.score == 5.0
        assert default_var.reasoning == "Default score"

    def test_score_clamping_min(self):
        text = "VARIATION_0: score=0.5 reasoning=Bad"
        variations = [{"url": "https://example.com/a.mp3", "params": {}}]
        result = _parse_evaluation(text, variations)
        assert result[0].score == 1.0  # Clamped to minimum 1.0

    def test_score_clamping_max(self):
        text = "VARIATION_0: score=15 reasoning=Amazing"
        variations = [{"url": "https://example.com/a.mp3", "params": {}}]
        result = _parse_evaluation(text, variations)
        assert result[0].score == 10.0  # Clamped to maximum 10.0

    def test_empty_text_gives_defaults(self):
        variations = [{"url": "https://example.com/a.mp3", "params": {}}]
        result = _parse_evaluation("", variations)
        assert len(result) == 1
        assert result[0].score == 5.0

    def test_malformed_text_gives_defaults(self):
        text = "Some random LLM garbage that doesn't match the pattern"
        variations = [{"url": "https://example.com/a.mp3", "params": {}}]
        result = _parse_evaluation(text, variations)
        assert result[0].score == 5.0

    def test_missing_reasoning(self):
        text = "VARIATION_0: score=7"
        variations = [{"url": "https://example.com/a.mp3", "params": {}}]
        result = _parse_evaluation(text, variations)
        assert result[0].score == 7.0
        assert result[0].reasoning == "Default score"  # Empty reasoning replaced

    def test_case_insensitive(self):
        text = "variation_0: Score=8 Reasoning=Works fine"
        variations = [{"url": "https://example.com/a.mp3", "params": {}}]
        result = _parse_evaluation(text, variations)
        assert result[0].score == 8.0

    def test_extra_text_around_lines(self):
        text = "Here are my evaluations:\nVARIATION_0: score=8 reasoning=Good match\nThat's my assessment."
        variations = [{"url": "https://example.com/a.mp3", "params": {}}]
        result = _parse_evaluation(text, variations)
        assert result[0].score == 8.0
        assert result[0].reasoning == "Good match"


class TestDefaultScoring:
    def test_balanced_temp_scores_highest(self):
        variations = [
            {"url": "a.mp3", "params": {"temperature": 1.0}},
            {"url": "b.mp3", "params": {"temperature": 0.8}},
            {"url": "c.mp3", "params": {"temperature": 1.2}},
        ]
        result = _default_scoring(variations)
        assert result[0].url == "a.mp3"  # temp=1.0 gets highest score
        assert result[0].score == 7.0

    def test_missing_temp_treated_as_1(self):
        variations = [{"url": "a.mp3", "params": {}}]
        result = _default_scoring(variations)
        assert result[0].score == 7.0

    def test_all_have_reasoning(self):
        variations = [{"url": "a.mp3", "params": {"temperature": 1.0}}]
        result = _default_scoring(variations)
        assert result[0].reasoning != ""


class TestApplyAudioAdjustments:
    def test_no_penalty_on_good_audio(self):
        variants = [
            GenerationVariant(url="a.mp3", score=8.0, reasoning="Good", params={}),
        ]
        analyses = [
            AudioAnalysis(actual_duration=10.0, requested_duration=10.0, duration_match=1.0),
        ]
        result = _apply_audio_adjustments(variants, analyses)
        assert result[0].score == 8.0

    def test_duration_mismatch_penalty(self):
        variants = [
            GenerationVariant(url="a.mp3", score=8.0, reasoning="Good", params={}),
        ]
        analyses = [
            AudioAnalysis(actual_duration=3.0, requested_duration=10.0, duration_match=0.3),
        ]
        result = _apply_audio_adjustments(variants, analyses)
        # Penalty: (1.0 - 0.3) * 2.0 = 1.4
        assert result[0].score == 6.6
        assert "Duration:" in result[0].reasoning

    def test_silence_penalty(self):
        variants = [
            GenerationVariant(url="a.mp3", score=8.0, reasoning="Good", params={}),
        ]
        analyses = [
            AudioAnalysis(actual_duration=10.0, requested_duration=10.0, duration_match=1.0, silence_suspect=True),
        ]
        result = _apply_audio_adjustments(variants, analyses)
        assert result[0].score == 6.5  # 8.0 - 1.5
        assert "Low audio density" in result[0].reasoning

    def test_combined_penalties(self):
        variants = [
            GenerationVariant(url="a.mp3", score=8.0, reasoning="Good", params={}),
        ]
        analyses = [
            AudioAnalysis(actual_duration=3.0, requested_duration=10.0, duration_match=0.3, silence_suspect=True),
        ]
        result = _apply_audio_adjustments(variants, analyses)
        # 8.0 - 1.4 (duration) - 1.5 (silence) = 5.1
        assert result[0].score == 5.1

    def test_score_clamped_to_minimum(self):
        variants = [
            GenerationVariant(url="a.mp3", score=2.0, reasoning="Bad", params={}),
        ]
        analyses = [
            AudioAnalysis(actual_duration=1.0, requested_duration=30.0, duration_match=0.3, silence_suspect=True),
        ]
        result = _apply_audio_adjustments(variants, analyses)
        assert result[0].score == 1.0  # Clamped to minimum

    def test_analysis_error_keeps_original_score(self):
        variants = [
            GenerationVariant(url="a.mp3", score=7.0, reasoning="Good", params={}),
        ]
        analyses = [
            AudioAnalysis(error="Download failed"),
        ]
        result = _apply_audio_adjustments(variants, analyses)
        assert result[0].score == 7.0
        assert result[0].reasoning == "Good"  # Unchanged

    def test_multiple_variations(self):
        variants = [
            GenerationVariant(url="a.mp3", score=8.0, reasoning="Great", params={}),
            GenerationVariant(url="b.mp3", score=6.0, reasoning="Decent", params={}),
        ]
        analyses = [
            AudioAnalysis(actual_duration=10.0, requested_duration=10.0, duration_match=1.0),
            AudioAnalysis(actual_duration=5.0, requested_duration=10.0, duration_match=0.7),
        ]
        result = _apply_audio_adjustments(variants, analyses)
        assert result[0].score == 8.0  # No penalty
        assert result[1].score == 5.4  # 6.0 - 0.6
