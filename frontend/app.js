// ── Clerk Auth ──────────────────────────────────────────────────────

let clerkInstance = null;

async function initClerk() {
    try {
        const config = await fetch('/api/config').then(r => r.json());
        const pk = config.clerk_publishable_key;
        if (!pk) {
            console.error('No Clerk publishable key configured');
            hideSkeleton();
            return;
        }

        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/@clerk/clerk-js@latest/dist/clerk.browser.js';
            script.setAttribute('data-clerk-publishable-key', pk);
            script.crossOrigin = 'anonymous';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Failed to load Clerk JS'));
            document.head.appendChild(script);
        });

        clerkInstance = window.Clerk;
        if (!clerkInstance) {
            console.error('Clerk not available');
            hideSkeleton();
            return;
        }
        await clerkInstance.load();

        hideSkeleton();

        if (clerkInstance.user) {
            showSignedIn();
        } else {
            showSignedOut();
        }

        clerkInstance.addListener(({ user }) => {
            if (user) {
                showSignedIn();
            } else {
                showSignedOut();
            }
        });
    } catch (err) {
        console.error('Failed to initialize Clerk:', err);
        hideSkeleton();
    }
}

function hideSkeleton() {
    document.getElementById('loading-skeleton').style.display = 'none';
    document.getElementById('main-container').style.display = 'block';
}

function showSignedIn() {
    document.getElementById('sign-in').style.display = 'none';
    document.getElementById('user-info').style.display = 'flex';
    document.getElementById('user-name').textContent =
        clerkInstance.user?.primaryEmailAddress?.emailAddress ||
        clerkInstance.user?.firstName ||
        'User';
    document.getElementById('app').style.display = 'block';
    loadHistory();
    resumeActiveJob();
}

function showSignedOut() {
    document.getElementById('user-info').style.display = 'none';
    document.getElementById('app').style.display = 'none';
    const signInEl = document.getElementById('sign-in');
    signInEl.style.display = 'block';
    if (!signInEl.querySelector('.sign-in-btn')) {
        const btn = document.createElement('button');
        btn.textContent = 'Sign In';
        btn.className = 'sign-in-btn';
        btn.onclick = () => clerkInstance.redirectToSignIn({ redirectUrl: window.location.href });
        signInEl.appendChild(btn);
    }
}

async function handleSignOut() {
    await clerkInstance.signOut();
}


// ── API Helper ──────────────────────────────────────────────────────

async function apiFetch(path, options = {}) {
    const token = await clerkInstance.session?.getToken();
    if (!token) {
        throw new Error('Not authenticated');
    }

    const resp = await fetch(path, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            ...(options.headers || {}),
        },
    });

    if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: resp.statusText }));
        throw new Error(err.detail || `API error ${resp.status}`);
    }

    return resp.json();
}


// ── Generate ────────────────────────────────────────────────────────

let currentPollInterval = null;
let isGenerating = false;
let lastGenerationParams = null;
let costDebounceTimer = null;

function updateCostEstimate() {
    if (costDebounceTimer) clearTimeout(costDebounceTimer);
    costDebounceTimer = setTimeout(() => {
        const duration = parseInt(document.getElementById('duration')?.value || '10');
        const variations = parseInt(document.getElementById('variations')?.value || '1');
        const quality = document.getElementById('quality')?.value || 'large';

        const perSecond = quality === 'large' ? 0.032 : 0.02;
        const gpuTime = duration * 1.5;
        const cost = (perSecond * gpuTime * variations).toFixed(2);

        const el = document.getElementById('cost-estimate');
        if (el) {
            el.textContent = `Est. cost: ~$${cost} (${variations} x ${duration}s ${quality})`;
        }
    }, 300);
}

async function submitGeneration(event) {
    event.preventDefault();
    if (isGenerating) return;

    const prompt = document.getElementById('prompt').value.trim();
    if (!prompt) return;

    const genre = document.getElementById('genre').value || undefined;
    const mood = document.getElementById('mood').value || undefined;
    const duration = parseInt(document.getElementById('duration').value);
    const num_variations = parseInt(document.getElementById('variations').value);
    const model_quality = document.getElementById('quality').value;
    const enhance_prompt = document.getElementById('enhance').value === 'true';

    lastGenerationParams = { prompt, genre, mood, duration, num_variations, model_quality, enhance_prompt };

    isGenerating = true;
    setButtonLoading(true);

    showStatusSection();
    resetProgressSteps();
    updateProgressStep('enhance');
    updateStatus('pending', 'Submitting request...');
    hideResult();
    hideError();

    try {
        const data = await apiFetch('/api/generate', {
            method: 'POST',
            body: JSON.stringify({ prompt, genre, mood, duration, num_variations, model_quality, enhance_prompt }),
        });
        localStorage.setItem('munoai_active_job', data.job_id);
        pollJob(data.job_id);
    } catch (err) {
        showToast(err.message, 'error');
        resetSubmitButton();
    }
}


// ── Button Loading State ────────────────────────────────────────────

function setButtonLoading(loading) {
    const submitBtn = document.getElementById('submit-btn');
    const btnText = submitBtn.querySelector('.btn-text');

    if (loading) {
        submitBtn.disabled = true;
        if (btnText) btnText.textContent = 'Generating...';

        // Add equalizer bars
        let eqContainer = submitBtn.querySelector('.btn-eq-container');
        if (!eqContainer) {
            eqContainer = document.createElement('span');
            eqContainer.className = 'btn-eq-container';
            for (let i = 0; i < 5; i++) {
                const bar = document.createElement('span');
                bar.className = 'btn-eq-bar';
                eqContainer.appendChild(bar);
            }
            submitBtn.insertBefore(eqContainer, btnText);
        }
    } else {
        submitBtn.disabled = false;
        if (btnText) btnText.textContent = 'Generate Music';

        const eqContainer = submitBtn.querySelector('.btn-eq-container');
        if (eqContainer) eqContainer.remove();
    }
}


// ── Poll Job ────────────────────────────────────────────────────────

let pollStartTime = null;
let pollRetryCount = 0;
const MAX_POLL_RETRIES = 3;
const MAX_POLL_DURATION = 180000; // 3 minutes

function pollJob(jobId) {
    if (currentPollInterval) clearInterval(currentPollInterval);
    pollStartTime = Date.now();
    pollRetryCount = 0;

    currentPollInterval = setInterval(async () => {
        if (Date.now() - pollStartTime > MAX_POLL_DURATION) {
            clearInterval(currentPollInterval);
            currentPollInterval = null;
            showToast('Taking longer than expected. Please check back.', 'info');
            resetSubmitButton();
            return;
        }

        try {
            const job = await apiFetch(`/api/jobs/${jobId}`);
            pollRetryCount = 0;
            updateJobUI(job);

            if (job.status === 'complete' || job.status === 'failed') {
                clearInterval(currentPollInterval);
                currentPollInterval = null;
                localStorage.removeItem('munoai_active_job');
                resetSubmitButton();
                loadHistory();
            }
        } catch (err) {
            pollRetryCount++;
            console.error(`Poll error (attempt ${pollRetryCount}/${MAX_POLL_RETRIES}):`, err);
            if (pollRetryCount >= MAX_POLL_RETRIES) {
                clearInterval(currentPollInterval);
                currentPollInterval = null;
                localStorage.removeItem('munoai_active_job');
                showToast('Lost connection. Please try again.', 'error');
                resetSubmitButton();
            }
        }
    }, 1000);
}

function resetSubmitButton() {
    isGenerating = false;
    setButtonLoading(false);
    hideGenerationVisualizer();
}

function resumeActiveJob() {
    const activeJobId = localStorage.getItem('munoai_active_job');
    if (activeJobId) {
        isGenerating = true;
        setButtonLoading(true);
        showStatusSection();
        updateStatus('pending', 'Resuming...');
        pollJob(activeJobId);
    }
}

const STATUS_LABELS = {
    pending: 'Queued...',
    enhancing_prompt: 'Enhancing prompt with AI...',
    generating: 'Generating music variations (this takes 30-60s)...',
    evaluating: 'Evaluating quality...',
    complete: 'Complete!',
    failed: 'Failed',
};

const STATUS_TO_STEP = {
    pending: 'enhance',
    enhancing_prompt: 'enhance',
    generating: 'generate',
    evaluating: 'evaluate',
    complete: 'done',
    failed: null,
};

function updateJobUI(job) {
    updateStatus(job.status, STATUS_LABELS[job.status] || job.status);
    updateProgressStep(STATUS_TO_STEP[job.status]);

    if (job.enhanced_prompt) {
        const area = document.getElementById('enhanced-prompt-area');
        if (area.style.display === 'none') {
            area.style.display = 'block';
            area.classList.add('fade-in');
        }
        document.getElementById('enhanced-prompt-text').textContent = job.enhanced_prompt;
    }

    // Show/hide generation visualizer
    if (job.status === 'generating') {
        showGenerationVisualizer();
    } else {
        hideGenerationVisualizer();
    }

    if (job.status === 'complete' && job.result) {
        showResult(job.result);
        launchCelebration();
    }

    if (job.status === 'failed') {
        showToast(job.error || 'Generation failed. Please try again.', 'error');
    }
}


// ── Progress Steps ──────────────────────────────────────────────────

const STEP_ORDER = ['enhance', 'generate', 'evaluate', 'done'];

function resetProgressSteps() {
    document.querySelectorAll('.progress-step').forEach(step => {
        step.classList.remove('active', 'completed');
        const icon = step.querySelector('.step-icon');
        const idx = STEP_ORDER.indexOf(step.dataset.step);
        icon.textContent = String(idx + 1);
    });
}

function updateProgressStep(activeStep) {
    if (!activeStep) return;
    const activeIndex = STEP_ORDER.indexOf(activeStep);

    document.querySelectorAll('.progress-step').forEach(step => {
        const stepName = step.dataset.step;
        const stepIndex = STEP_ORDER.indexOf(stepName);

        step.classList.remove('active', 'completed');
        if (stepIndex < activeIndex) {
            step.classList.add('completed');
            step.querySelector('.step-icon').textContent = '\u2713';
        } else if (stepIndex === activeIndex) {
            step.classList.add('active');
        }
    });
}


// ── Generation Visualizer ───────────────────────────────────────────

function showGenerationVisualizer() {
    const viz = document.getElementById('generation-visualizer');
    if (viz.style.display === 'flex') return;

    viz.style.display = 'flex';
    viz.classList.add('fade-in');

    const barsContainer = viz.querySelector('.equalizer-bars');
    barsContainer.innerHTML = '';

    const barCount = 24;
    for (let i = 0; i < barCount; i++) {
        const bar = document.createElement('div');
        bar.className = 'eq-bar';
        bar.style.setProperty('--eq-delay', `${(Math.random() * 0.5).toFixed(2)}s`);
        bar.style.setProperty('--eq-duration', `${(0.6 + Math.random() * 0.6).toFixed(2)}s`);
        bar.style.setProperty('--eq-min', `${4 + Math.random() * 8}px`);
        bar.style.setProperty('--eq-max', `${30 + Math.random() * 60}px`);
        barsContainer.appendChild(bar);
    }
}

function hideGenerationVisualizer() {
    const viz = document.getElementById('generation-visualizer');
    viz.style.display = 'none';
}


// ── UI Helpers ──────────────────────────────────────────────────────

function showStatusSection() {
    const section = document.getElementById('status-section');
    section.style.display = 'block';
    section.classList.add('fade-in');
}

function updateStatus(status, text) {
    const spinner = document.getElementById('spinner');
    const statusText = document.getElementById('status-text');

    statusText.textContent = text;

    if (status === 'complete') {
        spinner.classList.add('hidden');
        statusText.classList.add('status-complete');
        statusText.classList.remove('status-failed');
    } else if (status === 'failed') {
        spinner.classList.add('hidden');
        statusText.classList.add('status-failed');
        statusText.classList.remove('status-complete');
    } else {
        spinner.classList.remove('hidden');
        statusText.classList.remove('status-complete', 'status-failed');
    }
}

function showResult(result) {
    const area = document.getElementById('result-area');
    area.style.display = 'block';
    area.classList.add('fade-in');

    // Score gauge
    const scoreContainer = document.getElementById('best-score');
    scoreContainer.innerHTML = '';
    const gauge = createScoreGauge(result.best.score);
    scoreContainer.appendChild(gauge);

    document.getElementById('best-reasoning').textContent = result.best.reasoning;
    const audio = document.getElementById('best-audio');
    audio.src = result.best.url;

    // Initialize main player
    initMainPlayer();

    // Store URL for download
    document.getElementById('download-best-btn').dataset.url = result.best.url;

    // Alternatives — use DOM API to avoid XSS
    if (result.alternatives && result.alternatives.length > 0) {
        const altArea = document.getElementById('alternatives-area');
        altArea.style.display = 'block';
        const altList = document.getElementById('alternatives-list');
        altList.innerHTML = '';

        result.alternatives.forEach((alt, i) => {
            const div = document.createElement('div');
            div.className = 'alternative-item fade-in';
            div.style.animationDelay = `${(i + 1) * 0.1}s`;

            const header = document.createElement('div');
            header.className = 'alt-header';
            const varSpan = document.createElement('span');
            varSpan.textContent = `Variation ${i + 2}`;
            const scoreSpan = document.createElement('span');
            scoreSpan.className = 'alt-score';
            scoreSpan.textContent = `${alt.score}/10`;
            header.append(varSpan, scoreSpan);

            const reasoning = document.createElement('p');
            reasoning.className = 'alt-reasoning';
            reasoning.textContent = alt.reasoning;

            const miniPlayer = createMiniPlayer(alt.url);

            const actions = document.createElement('div');
            actions.className = 'action-row';
            const dlBtn = document.createElement('button');
            dlBtn.className = 'action-btn';
            dlBtn.textContent = 'Download MP3';
            dlBtn.onclick = () => downloadAudio(alt.url, `variation-${i + 2}.mp3`);
            actions.appendChild(dlBtn);

            div.append(header, reasoning, miniPlayer, actions);
            altList.appendChild(div);
        });
    }
}

function hideResult() {
    document.getElementById('result-area').style.display = 'none';
    document.getElementById('alternatives-area').style.display = 'none';
    document.getElementById('alternatives-list').innerHTML = '';
    document.getElementById('enhanced-prompt-area').style.display = 'none';
    destroyMainPlayer();
}

function showToast(message, type) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type || 'info'}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
}

function hideError() {
    document.getElementById('error-area').style.display = 'none';
}


// ── Score Gauge ─────────────────────────────────────────────────────

function createScoreGauge(score, max) {
    max = max || 10;
    const size = 44;
    const strokeWidth = 4;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const percent = score / max;
    const dashOffset = circumference * (1 - percent);

    let color;
    if (score >= 7) color = '#22c55e';
    else if (score >= 5) color = '#eab308';
    else color = '#ef4444';

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`);

    const bgCircle = document.createElementNS(ns, 'circle');
    bgCircle.setAttribute('cx', String(size / 2));
    bgCircle.setAttribute('cy', String(size / 2));
    bgCircle.setAttribute('r', String(radius));
    bgCircle.setAttribute('class', 'score-gauge-bg');
    bgCircle.setAttribute('stroke-width', String(strokeWidth));

    const valueCircle = document.createElementNS(ns, 'circle');
    valueCircle.setAttribute('cx', String(size / 2));
    valueCircle.setAttribute('cy', String(size / 2));
    valueCircle.setAttribute('r', String(radius));
    valueCircle.setAttribute('class', 'score-gauge-value');
    valueCircle.setAttribute('stroke', color);
    valueCircle.setAttribute('stroke-width', String(strokeWidth));
    valueCircle.setAttribute('stroke-dasharray', String(circumference));
    valueCircle.setAttribute('stroke-dashoffset', String(circumference));
    valueCircle.setAttribute('transform', `rotate(-90 ${size / 2} ${size / 2})`);

    // Animate after a brief delay
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            valueCircle.style.transition = 'stroke-dashoffset 1s ease-out';
            valueCircle.setAttribute('stroke-dashoffset', String(dashOffset));
        });
    });

    const text = document.createElementNS(ns, 'text');
    text.setAttribute('x', String(size / 2));
    text.setAttribute('y', String(size / 2 + 1));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'middle');
    text.setAttribute('class', 'score-gauge-text');
    text.setAttribute('font-size', '14');
    text.textContent = String(score);

    svg.append(bgCircle, valueCircle, text);

    const container = document.createElement('span');
    container.className = 'score-gauge';
    container.appendChild(svg);
    return container;
}


// ── Custom Audio Player (Main) ──────────────────────────────────────

let audioContext = null;
let analyserNode = null;
let sourceNode = null;
let animFrameId = null;
let mainPlayerInitialized = false;

function initMainPlayer() {
    if (mainPlayerInitialized) return;

    const audio = document.getElementById('best-audio');
    const playBtn = document.getElementById('play-btn');
    const progressTrack = document.getElementById('player-progress-track');
    const progressFill = document.getElementById('player-progress-fill');
    const timeDisplay = document.getElementById('player-time');
    const canvas = document.getElementById('audio-visualizer');

    if (!audio || !playBtn) return;

    mainPlayerInitialized = true;

    // Play/Pause toggle
    playBtn.onclick = () => {
        if (!audioContext) {
            initAudioContext(audio, canvas);
        }

        if (audio.paused) {
            audioContext.resume();
            audio.play();
            playBtn.classList.add('playing');
            playBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><rect x="4" y="3" width="3.5" height="12" rx="1"/><rect x="10.5" y="3" width="3.5" height="12" rx="1"/></svg>';
            startVisualizer(canvas);
        } else {
            audio.pause();
            playBtn.classList.remove('playing');
            playBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
            stopVisualizer();
        }
    };

    // Progress bar click-to-seek
    progressTrack.onclick = (e) => {
        const rect = progressTrack.getBoundingClientRect();
        const percent = (e.clientX - rect.left) / rect.width;
        if (audio.duration) {
            audio.currentTime = percent * audio.duration;
        }
    };

    // Time update
    audio.ontimeupdate = () => {
        if (audio.duration) {
            const percent = (audio.currentTime / audio.duration) * 100;
            progressFill.style.width = percent + '%';
            timeDisplay.textContent = formatTime(audio.currentTime) + ' / ' + formatTime(audio.duration);
        }
    };

    // When audio ends
    audio.onended = () => {
        playBtn.classList.remove('playing');
        playBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
        progressFill.style.width = '0%';
        stopVisualizer();
    };

    // Load metadata
    audio.onloadedmetadata = () => {
        timeDisplay.textContent = '0:00 / ' + formatTime(audio.duration);
    };
}

function initAudioContext(audio, canvas) {
    if (audioContext) return;

    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    analyserNode = audioContext.createAnalyser();
    analyserNode.fftSize = 256;
    sourceNode = audioContext.createMediaElementSource(audio);
    sourceNode.connect(analyserNode);
    analyserNode.connect(audioContext.destination);

    // Scale canvas for retina
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
}

function startVisualizer(canvas) {
    if (!analyserNode) return;

    const ctx = canvas.getContext('2d');
    const bufferLength = analyserNode.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;

    function draw() {
        animFrameId = requestAnimationFrame(draw);
        analyserNode.getByteFrequencyData(dataArray);

        ctx.clearRect(0, 0, width, height);

        const barCount = 64;
        const barWidth = width / barCount;
        const gap = 1;

        for (let i = 0; i < barCount; i++) {
            const dataIndex = Math.floor(i * bufferLength / barCount);
            const value = dataArray[dataIndex] / 255;
            const barHeight = value * height * 0.9;

            const gradient = ctx.createLinearGradient(0, height, 0, height - barHeight);
            gradient.addColorStop(0, 'rgba(124, 58, 237, 0.8)');
            gradient.addColorStop(0.5, 'rgba(99, 102, 241, 0.7)');
            gradient.addColorStop(1, 'rgba(6, 182, 212, 0.6)');

            ctx.fillStyle = gradient;
            ctx.fillRect(
                i * barWidth + gap / 2,
                height - barHeight,
                barWidth - gap,
                barHeight
            );
        }
    }

    draw();
}

function stopVisualizer() {
    if (animFrameId) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
    }
}

function destroyMainPlayer() {
    stopVisualizer();
    const audio = document.getElementById('best-audio');
    if (audio) {
        audio.pause();
        audio.ontimeupdate = null;
        audio.onended = null;
        audio.onloadedmetadata = null;
    }

    // Reset play button
    const playBtn = document.getElementById('play-btn');
    if (playBtn) {
        playBtn.classList.remove('playing');
        playBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
    }

    // Reset progress
    const fill = document.getElementById('player-progress-fill');
    if (fill) fill.style.width = '0%';
    const time = document.getElementById('player-time');
    if (time) time.textContent = '0:00 / 0:00';

    // Clear canvas
    const canvas = document.getElementById('audio-visualizer');
    if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    }

    mainPlayerInitialized = false;
    // Note: audioContext and sourceNode are NOT destroyed —
    // createMediaElementSource can only be called once per element
}


// ── Mini Player (Alternatives & History) ────────────────────────────

function createMiniPlayer(url) {
    const container = document.createElement('div');
    container.className = 'mini-player';

    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = url;

    const playBtn = document.createElement('button');
    playBtn.className = 'mini-play-btn';
    playBtn.setAttribute('aria-label', 'Play');
    playBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';

    const progressTrack = document.createElement('div');
    progressTrack.className = 'mini-progress-track';
    const progressFill = document.createElement('div');
    progressFill.className = 'mini-progress-fill';
    progressTrack.appendChild(progressFill);

    const timeDisplay = document.createElement('span');
    timeDisplay.className = 'mini-player-time';
    timeDisplay.textContent = '0:00';

    playBtn.onclick = () => {
        // Pause all other mini players
        document.querySelectorAll('.mini-player audio').forEach(a => {
            if (a !== audio && !a.paused) {
                a.pause();
                const btn = a.parentElement.querySelector('.mini-play-btn');
                if (btn) btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
            }
        });

        if (audio.paused) {
            audio.play();
            playBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><rect x="4" y="3" width="3.5" height="12" rx="1"/><rect x="10.5" y="3" width="3.5" height="12" rx="1"/></svg>';
        } else {
            audio.pause();
            playBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
        }
    };

    progressTrack.onclick = (e) => {
        const rect = progressTrack.getBoundingClientRect();
        const percent = (e.clientX - rect.left) / rect.width;
        if (audio.duration) {
            audio.currentTime = percent * audio.duration;
        }
    };

    audio.ontimeupdate = () => {
        if (audio.duration) {
            const percent = (audio.currentTime / audio.duration) * 100;
            progressFill.style.width = percent + '%';
            timeDisplay.textContent = formatTime(audio.currentTime);
        }
    };

    audio.onended = () => {
        playBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
        progressFill.style.width = '0%';
    };

    audio.onloadedmetadata = () => {
        timeDisplay.textContent = formatTime(audio.duration);
    };

    container.append(audio, playBtn, progressTrack, timeDisplay);
    return container;
}

function formatTime(sec) {
    if (!sec || !isFinite(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ':' + String(s).padStart(2, '0');
}


// ── Celebration Particles ───────────────────────────────────────────

function launchCelebration() {
    if (document.getElementById('celebration-canvas')) return;

    const canvas = document.createElement('canvas');
    canvas.id = 'celebration-canvas';
    document.body.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    canvas.style.width = window.innerWidth + 'px';
    canvas.style.height = window.innerHeight + 'px';
    ctx.scale(dpr, dpr);

    const colors = ['#7c3aed', '#6366f1', '#2563eb', '#06b6d4', '#22c55e', '#eab308'];
    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;

    const particles = [];
    for (let i = 0; i < 36; i++) {
        const angle = (Math.PI * 2 * i) / 36 + (Math.random() - 0.5) * 0.3;
        const speed = 2 + Math.random() * 4;
        particles.push({
            x: centerX,
            y: centerY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 2,
            radius: 2 + Math.random() * 3,
            color: colors[Math.floor(Math.random() * colors.length)],
            alpha: 1,
            decay: 0.015 + Math.random() * 0.01,
        });
    }

    const startTime = performance.now();
    const duration = 1500;

    function animate(now) {
        const elapsed = now - startTime;
        if (elapsed > duration) {
            canvas.remove();
            return;
        }

        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

        for (const p of particles) {
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.08; // gravity
            p.alpha -= p.decay;
            if (p.alpha <= 0) continue;

            ctx.beginPath();
            ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
            ctx.fillStyle = p.color;
            ctx.globalAlpha = Math.max(0, p.alpha);
            ctx.fill();
        }

        ctx.globalAlpha = 1;
        requestAnimationFrame(animate);
    }

    requestAnimationFrame(animate);
}


// ── Action Buttons ──────────────────────────────────────────────────

function downloadAudio(url, filename) {
    try {
        const parsed = new URL(url, window.location.origin);
        if (!['https:', 'http:'].includes(parsed.protocol)) return;
    } catch { return; }

    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'munoai-track.mp3';
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
}

function downloadBestAudio() {
    const url = document.getElementById('download-best-btn').dataset.url;
    if (url) downloadAudio(url, 'munoai-best.mp3');
}

function copyEnhancedPrompt() {
    const text = document.getElementById('enhanced-prompt-text').textContent;
    navigator.clipboard.writeText(text).then(() => {
        showToast('Prompt copied!', 'success');
    }).catch(() => {
        showToast('Failed to copy', 'error');
    });
}

function regenerateWithSameParams() {
    if (!lastGenerationParams || isGenerating) return;
    document.getElementById('prompt').value = lastGenerationParams.prompt;
    document.getElementById('genre').value = lastGenerationParams.genre || '';
    document.getElementById('mood').value = lastGenerationParams.mood || '';
    document.getElementById('duration').value = lastGenerationParams.duration;
    document.getElementById('variations').value = lastGenerationParams.num_variations;
    document.getElementById('quality').value = lastGenerationParams.model_quality;
    document.getElementById('enhance').value = lastGenerationParams.enhance_prompt ? 'true' : 'false';
    document.getElementById('generate-form').requestSubmit();
}

function useSuggestion(chip) {
    document.getElementById('prompt').value = chip.textContent;
    updateCharCounter();
    document.getElementById('prompt').focus();
}


// ── Advanced Accordion ──────────────────────────────────────────────

function toggleAdvanced() {
    const toggle = document.getElementById('advanced-toggle');
    const content = document.getElementById('advanced-content');
    toggle.classList.toggle('open');
    content.classList.toggle('open');
}


// ── Character Counter ───────────────────────────────────────────────

function updateCharCounter() {
    const textarea = document.getElementById('prompt');
    const counter = document.getElementById('char-counter');
    const len = textarea.value.length;
    counter.textContent = `${len}/1000`;
    counter.classList.toggle('near-limit', len >= 800 && len < 950);
    counter.classList.toggle('at-limit', len >= 950);
}


// ── History ─────────────────────────────────────────────────────────

async function loadHistory() {
    try {
        const items = await apiFetch('/api/history');
        const container = document.getElementById('history-list');

        if (!items.length) {
            container.innerHTML = '';
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            const p = document.createElement('p');
            p.textContent = 'No generations yet. Try one of these:';
            const chips = document.createElement('div');
            chips.className = 'suggestion-chips';
            ['Relaxing lo-fi with vinyl crackle', 'Epic cinematic orchestral', 'Smooth jazz piano trio'].forEach(text => {
                const chip = document.createElement('button');
                chip.className = 'suggestion-chip';
                chip.textContent = text;
                chip.onclick = () => useSuggestion(chip);
                chips.appendChild(chip);
            });
            empty.append(p, chips);
            container.appendChild(empty);
            return;
        }

        // Build history with DOM API to avoid XSS
        container.innerHTML = '';
        items.forEach((item, index) => {
            const div = document.createElement('div');
            div.className = 'history-item';
            div.style.animationDelay = `${index * 0.06}s`;

            const promptEl = document.createElement('div');
            promptEl.className = 'hist-prompt';
            promptEl.textContent = item.prompt;

            const meta = document.createElement('div');
            meta.className = 'hist-meta';
            const statusSpan = document.createElement('span');
            statusSpan.className = item.status === 'complete' ? 'status-complete' :
                                   item.status === 'failed' ? 'status-failed' : '';
            statusSpan.textContent = item.status;
            const date = new Date(item.created_at).toLocaleString();
            meta.append(statusSpan, document.createTextNode(` \u00b7 ${date}`));

            div.append(promptEl, meta);

            if (item.result_url) {
                const miniPlayer = createMiniPlayer(item.result_url);
                div.appendChild(miniPlayer);
            }

            container.appendChild(div);
        });
    } catch (err) {
        console.error('Failed to load history:', err);
    }
}


// ── Init ────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
    initClerk();
    updateCostEstimate();

    // Event listeners
    document.getElementById('duration')?.addEventListener('change', updateCostEstimate);
    document.getElementById('prompt')?.addEventListener('input', updateCharCounter);

    // Ctrl+Enter / Cmd+Enter to submit
    document.getElementById('prompt')?.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            document.getElementById('generate-form').requestSubmit();
        }
    });
});
