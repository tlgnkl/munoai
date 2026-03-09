import { STEP_ORDER, STATUS_TO_STEP, MAX_POLL_RETRIES, MAX_POLL_DURATION } from './constants.js';
import state from './state.js';
import { apiFetch } from './api.js';
import { showView } from './views.js';
import { showToast, getActiveValue, setActiveInGroup, onModeChange, updateCharCounter, updateCostEstimate } from './ui.js';
import { showResult, hideResults } from './results.js';
import { pauseAllAudio } from './player.js';
import { launchCelebration } from './celebration.js';

// ── Button Loading State ─────────────────────────────────────────────

function setButtonLoading(loading) {
    const btn = document.getElementById('submit-btn');
    const text = btn.querySelector('.btn-text');
    const genInd = document.getElementById('gen-indicator');

    if (loading) {
        btn.disabled = true;
        if (text) text.textContent = 'Generating...';
        if (genInd) genInd.classList.add('active');

        let eq = btn.querySelector('.btn-eq');
        if (!eq) {
            eq = document.createElement('span');
            eq.className = 'btn-eq';
            for (let i = 0; i < 5; i++) {
                const bar = document.createElement('span');
                bar.className = 'btn-eq-bar';
                eq.appendChild(bar);
            }
            btn.insertBefore(eq, text);
        }
    } else {
        btn.disabled = false;
        if (text) text.textContent = 'Generate Music';
        if (genInd) genInd.classList.remove('active');
        const eq = btn.querySelector('.btn-eq');
        if (eq) eq.remove();
    }
}

// ── Elapsed Timer ────────────────────────────────────────────────────

function startElapsedTimer(startTimeMs) {
    const el = document.getElementById('elapsed-time');
    const start = startTimeMs || Date.now();
    if (state.elapsedInterval) clearInterval(state.elapsedInterval);
    const update = () => {
        const secs = Math.floor((Date.now() - start) / 1000);
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        el.textContent = m + ':' + String(s).padStart(2, '0');
    };
    update();
    state.elapsedInterval = setInterval(update, 1000);
}

function stopElapsedTimer() {
    if (state.elapsedInterval) {
        clearInterval(state.elapsedInterval);
        state.elapsedInterval = null;
    }
}

// ── Equalizer Bars ───────────────────────────────────────────────────

function initEqualizerBars() {
    const container = document.getElementById('eq-bars');
    container.innerHTML = '';
    for (let i = 0; i < 32; i++) {
        const bar = document.createElement('div');
        bar.className = 'eq-bar';
        bar.style.setProperty('--dl', `${(Math.random() * 0.5).toFixed(2)}s`);
        bar.style.setProperty('--d', `${(0.5 + Math.random() * 0.6).toFixed(2)}s`);
        bar.style.setProperty('--mn', `${3 + Math.random() * 6}px`);
        bar.style.setProperty('--mx', `${25 + Math.random() * 50}px`);
        container.appendChild(bar);
    }
}

// ── Pipeline Steps ───────────────────────────────────────────────────

export function resetPipeline() {
    state.currentPipelineStep = null;
    document.querySelectorAll('#pipeline .stage').forEach(s => {
        s.classList.remove('active', 'completed');
    });
    document.getElementById('stage-enhance-detail').textContent = '';
    const mode = getActiveValue('mode-segments') || 'instrumental';
    const vars = parseInt(document.getElementById('variations').value) || 1;
    let genDetail;
    if (mode === 'vocals') {
        genDetail = 'Vocal generation takes 1\u20135 minutes (cold start may add time)';
    } else if (vars > 1) {
        genDetail = `Generating ${vars} variations sequentially \u2014 about ${vars * 30}\u2013${vars * 60} seconds`;
    } else {
        genDetail = 'This usually takes 30\u201360 seconds';
    }
    document.getElementById('stage-generate-detail').textContent = genDetail;
    document.getElementById('stage-evaluate-detail').textContent = '';
}

function updatePipelineStep(activeStep) {
    if (!activeStep || activeStep === state.currentPipelineStep) return;
    state.currentPipelineStep = activeStep;
    const activeIdx = STEP_ORDER.indexOf(activeStep);

    document.querySelectorAll('#pipeline .stage').forEach(s => {
        const step = s.dataset.step;
        const idx = STEP_ORDER.indexOf(step);
        s.classList.remove('active', 'completed');
        if (idx < activeIdx) s.classList.add('completed');
        else if (idx === activeIdx) s.classList.add('active');
    });
}

// ── Context Panel ────────────────────────────────────────────────────

function populateGenContext(params) {
    const ctx = document.getElementById('gen-context');
    if (!ctx) return;
    ctx.innerHTML = '';

    const promptPrev = document.createElement('div');
    promptPrev.className = 'gen-context-prompt';
    const promptText = params.prompt.length > 120 ? params.prompt.slice(0, 120) + '...' : params.prompt;
    promptPrev.textContent = '"' + promptText + '"';
    ctx.appendChild(promptPrev);

    const tagsRow = document.createElement('div');
    tagsRow.className = 'gen-context-tags';
    const tags = [];
    const modelName = params.music_mode === 'vocals' ? 'MiniMax Music 2.5' : 'MusicGen stereo-' + params.model_quality;
    tags.push(modelName);
    if (params.music_mode === 'vocals') tags.push('Vocals');
    else tags.push(params.duration + 's');
    if (params.genre) tags.push(params.genre);
    if (params.mood) tags.push(params.mood);
    if (params.music_mode !== 'vocals' && params.num_variations > 1) tags.push(params.num_variations + ' variations');
    if (params.enhance_prompt) tags.push('AI-enhanced');
    tags.forEach(t => {
        const tag = document.createElement('span');
        tag.className = 'config-tag';
        tag.textContent = t;
        tagsRow.appendChild(tag);
    });
    ctx.appendChild(tagsRow);
}

// ── Reset ────────────────────────────────────────────────────────────

export function resetGenerating() {
    state.isGenerating = false;
    setButtonLoading(false);
    stopElapsedTimer();
}

// ── Job UI Update ────────────────────────────────────────────────────

function updateJobUI(job) {
    const step = STATUS_TO_STEP[job.status];
    if (step) updatePipelineStep(step);

    if (job.enhanced_prompt) {
        const detail = document.getElementById('stage-enhance-detail');
        if (detail && !detail.textContent) detail.textContent = job.enhanced_prompt;
    }

    if (job.status === 'complete' && job.result && !state.resultShown) {
        state.resultShown = true;
        resetGenerating();
        if (state.activeTab !== 'create') switchTabInternal('create');
        showView('view-results');
        showResult(job);
        launchCelebration();
    }

    if (job.status === 'failed') {
        resetGenerating();
        showToast(job.error || 'Generation failed. Please try again.', 'error');
        showView('view-input');
    }
}

function switchTabInternal(tab) {
    if (tab === state.activeTab) return;
    pauseAllAudio();
    state.activeTab = tab;
    document.querySelectorAll('.app-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.tab === tab);
    });
    document.getElementById('tab-create').style.display = tab === 'create' ? 'block' : 'none';
    document.getElementById('tab-tracks').style.display = tab === 'tracks' ? 'block' : 'none';
}

// ── Poll Job ─────────────────────────────────────────────────────────

export function pollJob(jobId) {
    if (state.currentPollInterval) clearTimeout(state.currentPollInterval);
    state.pollStartTime = Date.now();
    state.pollRetryCount = 0;
    state.currentPollDelay = 1000;
    state.currentJobId = jobId;

    async function doPoll() {
        if (Date.now() - state.pollStartTime > MAX_POLL_DURATION) {
            state.currentPollInterval = null;
            state.currentJobId = null;
            showToast('Taking longer than expected. Please check back.', 'info');
            resetGenerating();
            showView('view-input');
            return;
        }

        try {
            const job = await apiFetch(`/api/jobs/${jobId}`);
            state.pollRetryCount = 0;
            updateJobUI(job);

            if (job.status === 'complete' || job.status === 'failed') {
                state.currentPollInterval = null;
                state.currentJobId = null;
                localStorage.removeItem('munoai_active_job');
                if (job.status === 'complete') {
                    localStorage.setItem('munoai_last_job', jobId);
                }
                resetGenerating();
                // Dynamic import to avoid circular dependency
                import('./history.js').then(m => m.loadHistory());
                return;
            }

            const elapsed = Date.now() - state.pollStartTime;
            if (elapsed > 120000) state.currentPollDelay = 5000;
            else if (elapsed > 30000) state.currentPollDelay = 3000;
            else state.currentPollDelay = 1000;

            state.currentPollInterval = setTimeout(doPoll, state.currentPollDelay);
        } catch (err) {
            if (err.status === 404) {
                state.currentPollInterval = null;
                state.currentJobId = null;
                localStorage.removeItem('munoai_active_job');
                showToast('Generation lost (server restarted). Please try again.', 'error');
                resetGenerating();
                state.currentView = null;
                showView('view-input');
                return;
            }
            state.pollRetryCount++;
            console.error(`Poll error (attempt ${state.pollRetryCount}/${MAX_POLL_RETRIES}):`, err);
            if (state.pollRetryCount >= MAX_POLL_RETRIES) {
                state.currentPollInterval = null;
                state.currentJobId = null;
                localStorage.removeItem('munoai_active_job');
                showToast('Lost connection. Please try again.', 'error');
                resetGenerating();
                state.currentView = null;
                showView('view-input');
                return;
            }
            state.currentPollInterval = setTimeout(doPoll, state.currentPollDelay);
        }
    }

    state.currentPollInterval = setTimeout(doPoll, state.currentPollDelay);
}

// ── Cancel ───────────────────────────────────────────────────────────

export async function cancelGeneration() {
    if (!state.currentJobId) return;
    try {
        await apiFetch(`/api/jobs/${state.currentJobId}/cancel`, { method: 'POST' });
    } catch {
        // Ignore
    }
    if (state.currentPollInterval) {
        clearTimeout(state.currentPollInterval);
        state.currentPollInterval = null;
    }
    state.currentJobId = null;
    localStorage.removeItem('munoai_active_job');
    resetGenerating();
    state.currentView = null;
    showView('view-input');
    showToast('Generation cancelled', 'info');
}

// ── Submit ───────────────────────────────────────────────────────────

export async function submitGeneration() {
    if (state.isGenerating) return;

    const prompt = document.getElementById('prompt').value.trim();
    if (!prompt) {
        showToast('Please enter a description of the music you want to create.', 'error');
        return;
    }

    const music_mode = getActiveValue('mode-segments') || 'instrumental';
    const lyricsEl = document.getElementById('lyrics');
    const lyrics = music_mode === 'vocals' && lyricsEl ? lyricsEl.value.trim() || null : null;
    const genre = getActiveValue('genre-pills') || undefined;
    const mood = getActiveValue('mood-pills') || undefined;
    const duration = parseInt(getActiveValue('duration-segments') || '10');
    const num_variations = music_mode === 'vocals' ? 1 : parseInt(document.getElementById('variations').value);
    const model_quality = document.getElementById('quality').value;
    const enhance_prompt = document.getElementById('enhance').value === 'true';

    state.lastGenerationParams = { prompt, lyrics, music_mode, genre, mood, duration, num_variations, model_quality, enhance_prompt };
    try { localStorage.setItem('munoai_last_params', JSON.stringify(state.lastGenerationParams)); } catch {}

    state.isGenerating = true;
    state.resultShown = false;
    state.currentPipelineStep = null;
    state.currentView = null;
    state.generationStartTime = Date.now();
    setButtonLoading(true);
    showView('view-generation');
    populateGenContext(state.lastGenerationParams);
    resetPipeline();
    updatePipelineStep('enhance');
    startElapsedTimer();
    initEqualizerBars();

    try {
        const data = await apiFetch('/api/generate', {
            method: 'POST',
            body: JSON.stringify({ prompt, lyrics, music_mode, genre, mood, duration, num_variations, model_quality, enhance_prompt }),
        });
        localStorage.setItem('munoai_active_job', data.job_id);
        pollJob(data.job_id);
    } catch (err) {
        showToast(err.message, 'error');
        resetGenerating();
        showView('view-input');
    }
}

// ── Resume ───────────────────────────────────────────────────────────

export async function resumeActiveJob() {
    const activeJobId = localStorage.getItem('munoai_active_job');
    if (activeJobId) {
        state.isGenerating = true;
        state.resultShown = false;
        state.currentPipelineStep = null;
        state.currentView = null;
        setButtonLoading(true);
        showView('view-generation');
        resetPipeline();
        updatePipelineStep('enhance');
        initEqualizerBars();

        // Fetch job to get real created_at for elapsed timer
        let realStart = null;
        try {
            const job = await apiFetch(`/api/jobs/${activeJobId}`);
            if (job.created_at) {
                const ts = job.created_at.endsWith('Z') ? job.created_at : job.created_at + 'Z';
                realStart = new Date(ts).getTime();
            }
            // Update pipeline step from server state
            const step = STATUS_TO_STEP[job.status];
            if (step) updatePipelineStep(step);
        } catch {
            // Job may be gone — polling will handle it
        }
        startElapsedTimer(realStart);
        pollJob(activeJobId);
        return;
    }

    const lastJobId = localStorage.getItem('munoai_last_job');
    if (lastJobId) restoreLastResult(lastJobId);
}

async function restoreLastResult(jobId) {
    try {
        const job = await apiFetch(`/api/jobs/${jobId}`);
        if (job.status === 'complete' && job.result) {
            state.resultShown = true;
            showView('view-results');
            showResult(job);
        }
    } catch {
        localStorage.removeItem('munoai_last_job');
    }
}

// ── Regenerate / New Track ───────────────────────────────────────────

export function regenerateWithSameParams() {
    if (state.isGenerating) return;

    if (state.lastGenerationParams) {
        document.getElementById('prompt').value = state.lastGenerationParams.prompt;
        updateCharCounter();
        setActiveInGroup('mode-segments', state.lastGenerationParams.music_mode || 'instrumental');
        onModeChange(state.lastGenerationParams.music_mode || 'instrumental');
        if (state.lastGenerationParams.lyrics) {
            const lyricsEl = document.getElementById('lyrics');
            if (lyricsEl) lyricsEl.value = state.lastGenerationParams.lyrics;
        }
        setActiveInGroup('genre-pills', state.lastGenerationParams.genre || '');
        setActiveInGroup('mood-pills', state.lastGenerationParams.mood || '');
        setActiveInGroup('duration-segments', String(state.lastGenerationParams.duration));
        document.getElementById('variations').value = state.lastGenerationParams.num_variations;
        document.getElementById('quality').value = state.lastGenerationParams.model_quality;
        document.getElementById('enhance').value = state.lastGenerationParams.enhance_prompt ? 'true' : 'false';
    }

    const prompt = document.getElementById('prompt').value.trim();
    if (!prompt) {
        hideResults();
        showView('view-input');
        document.getElementById('prompt').focus();
        return;
    }

    hideResults();
    submitGeneration();
}

export function newTrack() {
    hideResults();
    localStorage.removeItem('munoai_last_job');
    showView('view-input');
}
