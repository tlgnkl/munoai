import state from './state.js';
import { initClerk, handleSignOut } from './auth.js';
import { submitGeneration, cancelGeneration, regenerateWithSameParams, newTrack } from './generation.js';
import { copyEnhancedPrompt, downloadAudio } from './results.js';
import { loadHistory, switchTab } from './history.js';
import {
    initPillGroup,
    initSegmentGroup,
    openModal,
    closeModal,
    trapFocusInModal,
    updateCharCounter,
    updateCostEstimate,
    updateSuggestionChips,
    setActiveInGroup,
    onModeChange,
} from './ui.js';

document.addEventListener('DOMContentLoaded', () => {
    initClerk();

    // Tabs
    document.querySelectorAll('.app-tab').forEach(tab => {
        tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });
    document.getElementById('create-first-btn')?.addEventListener('click', () => {
        switchTab('create');
        document.getElementById('prompt')?.focus();
    });

    // Pill & segment groups
    initPillGroup('genre-pills', () => { updateCostEstimate(); updateSuggestionChips(); });
    initPillGroup('mood-pills', () => { updateCostEstimate(); updateSuggestionChips(); });
    initSegmentGroup('duration-segments', updateCostEstimate);
    initSegmentGroup('mode-segments', updateCostEstimate);

    // Lyrics counter
    document.getElementById('lyrics')?.addEventListener('input', () => {
        const textarea = document.getElementById('lyrics');
        const counter = document.getElementById('lyrics-counter');
        if (textarea && counter) {
            counter.textContent = `${textarea.value.length} / 3500`;
        }
    });

    // Character counter
    document.getElementById('prompt')?.addEventListener('input', updateCharCounter);

    // Ctrl+Enter / Cmd+Enter to submit
    document.getElementById('prompt')?.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            submitGeneration();
        }
    });

    // Generate button
    document.getElementById('submit-btn')?.addEventListener('click', submitGeneration);

    // Settings modal
    document.getElementById('settings-btn')?.addEventListener('click', openModal);
    document.getElementById('modal-close')?.addEventListener('click', closeModal);
    document.getElementById('modal-done')?.addEventListener('click', closeModal);
    document.getElementById('settings-modal')?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget) closeModal();
    });

    // Escape key closes modal + focus trap
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeModal();
        trapFocusInModal(e);
    });

    // Advanced settings change -> update cost
    document.getElementById('variations')?.addEventListener('change', updateCostEstimate);
    document.getElementById('quality')?.addEventListener('change', updateCostEstimate);
    document.getElementById('enhance')?.addEventListener('change', updateCostEstimate);

    // Cancel generation
    document.getElementById('cancel-gen-btn')?.addEventListener('click', cancelGeneration);

    // Result actions
    document.getElementById('download-best-btn')?.addEventListener('click', () => {
        const url = document.getElementById('download-best-btn').dataset.url;
        if (url) downloadAudio(url, 'munoai-best.mp3');
    });
    document.getElementById('regenerate-btn')?.addEventListener('click', regenerateWithSameParams);
    document.getElementById('new-track-btn')?.addEventListener('click', newTrack);
    document.getElementById('copy-prompt-btn')?.addEventListener('click', copyEnhancedPrompt);
    document.getElementById('sign-out-btn')?.addEventListener('click', handleSignOut);

    // Initialize dynamic suggestion chips
    updateSuggestionChips();

    // Restore form from last generation params
    if (state.lastGenerationParams) {
        const p = state.lastGenerationParams;
        if (p.prompt) document.getElementById('prompt').value = p.prompt;
        if (p.music_mode) {
            setActiveInGroup('mode-segments', p.music_mode);
            onModeChange(p.music_mode);
        }
        if (p.lyrics) {
            const lyricsEl = document.getElementById('lyrics');
            if (lyricsEl) lyricsEl.value = p.lyrics;
        }
        if (p.genre != null) setActiveInGroup('genre-pills', p.genre || '');
        if (p.mood != null) setActiveInGroup('mood-pills', p.mood || '');
        if (p.duration) setActiveInGroup('duration-segments', String(p.duration));
        if (p.num_variations) document.getElementById('variations').value = p.num_variations;
        if (p.model_quality) document.getElementById('quality').value = p.model_quality;
        if (p.enhance_prompt != null) document.getElementById('enhance').value = p.enhance_prompt ? 'true' : 'false';
        updateCharCounter();
    }

    // Initial cost estimate
    updateCostEstimate();
});
