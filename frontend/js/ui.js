import state from './state.js';

// ── Toast ────────────────────────────────────────────────────────────

export function showToast(message, type) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type || 'info'}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.2s';
        setTimeout(() => toast.remove(), 200);
    }, 3500);
}

// ── Pill & Segment Logic ─────────────────────────────────────────────

export function getActiveValue(groupId) {
    const active = document.querySelector(`#${groupId} .active`);
    return active ? active.dataset.value : '';
}

export function setActiveInGroup(groupId, value) {
    const group = document.getElementById(groupId);
    if (!group) return;
    const selector = group.querySelector('.pill') ? '.pill' : '.segment';
    group.querySelectorAll(selector).forEach(el => {
        el.classList.toggle('active', el.dataset.value === value);
    });
}

export function initPillGroup(groupId, onChangeCallback) {
    const group = document.getElementById(groupId);
    if (!group) return;
    group.addEventListener('click', (e) => {
        const pill = e.target.closest('.pill');
        if (!pill) return;
        group.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        if (onChangeCallback) onChangeCallback();
    });
}

export function initSegmentGroup(groupId, onChangeCallback) {
    const group = document.getElementById(groupId);
    if (!group) return;
    group.addEventListener('click', (e) => {
        const seg = e.target.closest('.segment');
        if (!seg) return;
        group.querySelectorAll('.segment').forEach(s => s.classList.remove('active'));
        seg.classList.add('active');
        if (groupId === 'mode-segments') {
            onModeChange(seg.dataset.value);
        }
        if (onChangeCallback) onChangeCallback();
    });
}

export function onModeChange(mode) {
    const isVocals = mode === 'vocals';
    const lyricsGroup = document.getElementById('lyrics-group');
    if (lyricsGroup) lyricsGroup.style.display = isVocals ? 'block' : 'none';

    const vocalsHint = document.getElementById('vocals-duration-hint');
    if (vocalsHint) vocalsHint.style.display = isVocals ? 'block' : 'none';

    const durationGroup = document.getElementById('duration-segments')?.closest('.option-group');
    if (durationGroup) durationGroup.style.display = isVocals ? 'none' : 'block';

    const variationsField = document.getElementById('variations')?.closest('.field');
    if (variationsField) variationsField.style.display = isVocals ? 'none' : 'block';

    const qualityField = document.getElementById('quality')?.closest('.field');
    if (qualityField) qualityField.style.display = isVocals ? 'none' : 'block';
}

// ── Modal ────────────────────────────────────────────────────────────

export function openModal() {
    state.previouslyFocused = document.activeElement;
    const modal = document.getElementById('settings-modal');
    modal.style.display = 'flex';
    const first = modal.querySelector('select, button, input, [tabindex]');
    if (first) first.focus();
}

export function closeModal() {
    document.getElementById('settings-modal').style.display = 'none';
    if (state.previouslyFocused) {
        state.previouslyFocused.focus();
        state.previouslyFocused = null;
    }
}

export function trapFocusInModal(e) {
    const modal = document.getElementById('settings-modal');
    if (modal.style.display === 'none') return;
    if (e.key !== 'Tab') return;

    const focusable = modal.querySelectorAll('select, button, input, [tabindex]:not([tabindex="-1"])');
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (e.shiftKey) {
        if (document.activeElement === first) { e.preventDefault(); last.focus(); }
    } else {
        if (document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
}

// ── Character Counter ────────────────────────────────────────────────

export function updateCharCounter() {
    const textarea = document.getElementById('prompt');
    const counter = document.getElementById('char-counter');
    const len = textarea.value.length;
    counter.textContent = `${len} / 1000`;
    counter.classList.toggle('near-limit', len >= 800 && len < 950);
    counter.classList.toggle('at-limit', len >= 950);
}

// ── Dynamic Suggestion Chips ─────────────────────────────────────────

const SUGGESTION_MAP = {
    'jazz': ['Smooth jazz piano trio in a late-night club', 'Upbeat bebop with walking bass', 'Cool jazz with muted trumpet and brush drums'],
    'lo-fi': ['Relaxing lo-fi with vinyl crackle', 'Rainy day lo-fi with soft piano', 'Late night study beats with warm pads'],
    'classical': ['Elegant string quartet in D minor', 'Dramatic orchestral crescendo', 'Gentle piano sonata at dawn'],
    'electronic': ['Deep house with pulsing synth bass', 'Atmospheric techno with reverb', 'Retro synthwave with neon energy'],
    'ambient': ['Ethereal pads with ocean waves', 'Meditative drone with wind chimes', 'Cosmic ambient with slow evolving textures'],
    'rock': ['Classic rock guitar riff with drive', 'Indie rock with jangly guitars', 'Heavy blues-rock with distorted slide'],
    'hip-hop': ['Boom bap beat with vinyl scratches', 'Trap beat with 808 bass', 'Old school hip-hop with funk samples'],
    'pop': ['Catchy pop anthem with bright synths', 'Dreamy bedroom pop ballad', 'Upbeat dance-pop with handclaps'],
    'folk': ['Acoustic folk with fingerpicked guitar', 'Celtic folk with fiddle and flute', 'Americana with slide guitar and harmonica'],
    'cinematic': ['Epic cinematic orchestral', 'Tense thriller score with strings', 'Emotional piano theme for a drama'],
    'happy': ['Uplifting sunny melody with ukulele', 'Joyful celebration with brass', 'Feel-good summer anthem'],
    'sad': ['Melancholic piano with soft rain', 'Bittersweet cello solo', 'Emotional ambient with gentle strings'],
    'relaxing': ['Calm spa music with nature sounds', 'Gentle acoustic lullaby', 'Soft ambient for meditation'],
    'energetic': ['High energy EDM drop', 'Punchy workout motivation beat', 'Fast-paced action soundtrack'],
    'dark': ['Dark industrial with heavy bass', 'Eerie horror ambient', 'Menacing cinematic tension'],
    'uplifting': ['Inspirational orchestral sunrise', 'Hopeful indie folk anthem', 'Triumphant brass fanfare'],
    'mysterious': ['Enigmatic ambient with whispers', 'Detective noir jazz', 'Mystical forest soundscape'],
    'romantic': ['Tender love ballad with strings', 'Romantic jazz piano for two', 'Sweet acoustic serenade'],
};
const DEFAULT_SUGGESTIONS = ['Relaxing lo-fi with vinyl crackle', 'Epic cinematic orchestral', 'Smooth jazz piano trio'];

export function updateSuggestionChips() {
    const container = document.querySelector('.suggestion-chips');
    if (!container) return;

    const genre = getActiveValue('genre-pills');
    const mood = getActiveValue('mood-pills');

    let suggestions = DEFAULT_SUGGESTIONS;
    if (genre && SUGGESTION_MAP[genre]) {
        suggestions = SUGGESTION_MAP[genre];
    } else if (mood && SUGGESTION_MAP[mood]) {
        suggestions = SUGGESTION_MAP[mood];
    }

    container.innerHTML = '';
    suggestions.forEach(text => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.textContent = text;
        chip.addEventListener('click', () => {
            document.getElementById('prompt').value = text;
            updateCharCounter();
            document.getElementById('prompt').focus();
        });
        container.appendChild(chip);
    });
}

// ── Cost Estimate ────────────────────────────────────────────────────

let _pricingCache = null;

async function _fetchPricing() {
    if (_pricingCache) return _pricingCache;
    try {
        const resp = await fetch('/api/pricing');
        if (resp.ok) _pricingCache = await resp.json();
    } catch {
        // Fall back to hardcoded defaults below
    }
    return _pricingCache;
}

export function updateCostEstimate() {
    if (state.costDebounceTimer) clearTimeout(state.costDebounceTimer);
    state.costDebounceTimer = setTimeout(async () => {
        const mode = getActiveValue('mode-segments') || 'instrumental';
        const duration = parseInt(getActiveValue('duration-segments') || '10');
        const variations = mode === 'vocals' ? 1 : parseInt(document.getElementById('variations')?.value || '1');
        const enhance = document.getElementById('enhance')?.value === 'true';
        const quality = document.getElementById('quality')?.value || 'large';
        const genre = getActiveValue('genre-pills');
        const mood = getActiveValue('mood-pills');

        const pricing = await _fetchPricing();

        let replicateCost;
        let modelName;
        if (mode === 'vocals') {
            replicateCost = pricing?.vocals?.replicate_cost ?? 0.02;
            modelName = pricing?.vocals?.model_name ?? 'MiniMax Music 2.5';
        } else {
            const gpuBase = pricing?.instrumental?.gpu_base_seconds ?? 15;
            const gpuPerSec = pricing?.instrumental?.gpu_per_duration_second ?? 2.5;
            const costPerGpu = pricing?.instrumental?.cost_per_gpu_second ?? 0.0014;
            const gpuSeconds = gpuBase + duration * gpuPerSec;
            replicateCost = gpuSeconds * costPerGpu * variations;
            const prefix = pricing?.instrumental?.model_name_prefix ?? 'MusicGen stereo-';
            modelName = prefix + quality;
        }

        const enhanceCost = pricing?.llm?.enhance_cost ?? 0.003;
        const evalSingle = pricing?.llm?.evaluate_single_cost ?? 0.003;
        const evalMulti = pricing?.llm?.evaluate_multi_cost ?? 0.004;
        const llmCost = (enhance ? enhanceCost : 0) + (variations > 1 ? evalMulti : evalSingle);
        const total = replicateCost + llmCost;

        const el = document.getElementById('cost-estimate');
        if (el) el.textContent = `~$${total.toFixed(3)} estimated`;

        const summary = document.getElementById('config-summary');
        if (summary) {
            const tags = [];
            tags.push(mode === 'vocals' ? 'Vocals' : 'Instrumental');
            if (mode !== 'vocals') tags.push(duration + 's');
            if (genre) tags.push(genre);
            if (mood) tags.push(mood);
            tags.push(modelName);
            if (mode !== 'vocals') tags.push(variations + (variations === 1 ? ' variation' : ' variations'));
            if (enhance) tags.push('AI-enhanced');

            summary.innerHTML = '';
            tags.forEach(t => {
                const tag = document.createElement('span');
                tag.className = 'config-tag';
                tag.textContent = t;
                summary.appendChild(tag);
            });
        }
    }, 300);
}
