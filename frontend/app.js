// ── Clerk Auth ──────────────────────────────────────────────────────

let clerkInstance = null;

async function initClerk() {
    try {
        const config = await fetch("/api/config").then(r => r.json());
        const pk = config.clerk_publishable_key;
        if (!pk) {
            console.error("No Clerk publishable key configured");
            hideSkeleton();
            return;
        }

        await new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/@clerk/clerk-js@5/dist/clerk.browser.js";
            script.setAttribute("data-clerk-publishable-key", pk);
            script.crossOrigin = "anonymous";
            script.onload = resolve;
            script.onerror = () => reject(new Error("Failed to load Clerk JS"));
            document.head.appendChild(script);
        });

        clerkInstance = window.Clerk;
        if (!clerkInstance) {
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
            if (user) showSignedIn();
            else showSignedOut();
        });
    } catch (err) {
        console.error("Failed to initialize Clerk:", err);
        hideSkeleton();
    }
}

function hideSkeleton() {
    document.getElementById("loading-skeleton").style.display = "none";
    document.getElementById("main-container").style.display = "block";
}

let appInitialized = false;

function showSignedIn() {
    document.getElementById("sign-in").style.display = "none";
    document.getElementById("user-info").style.display = "flex";
    document.getElementById("user-name").textContent =
        clerkInstance.user?.primaryEmailAddress?.emailAddress ||
        clerkInstance.user?.firstName ||
        "User";
    document.getElementById("app").style.display = "block";
    document.getElementById("app-tabs").style.display = "block";

    // Only initialize once — Clerk listener fires on every token refresh
    if (!appInitialized) {
        appInitialized = true;
        loadHistory();
        resumeActiveJob();
    }
}

function showSignedOut() {
    appInitialized = false;
    // Stop any active polling
    if (currentPollInterval) {
        clearTimeout(currentPollInterval);
        currentPollInterval = null;
    }
    currentJobId = null;
    resetGenerating();
    localStorage.removeItem("munoai_active_job");
    document.getElementById("user-info").style.display = "none";
    document.getElementById("app").style.display = "none";
    document.getElementById("app-tabs").style.display = "none";
    const signInEl = document.getElementById("sign-in");
    signInEl.style.display = "block";
    if (!signInEl.querySelector(".sign-in-btn")) {
        const btn = document.createElement("button");
        btn.textContent = "Sign In";
        btn.className = "sign-in-btn";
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
        throw new Error("Not authenticated");
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    let resp;
    try {
        resp = await fetch(path, {
            ...options,
            signal: controller.signal,
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`,
                ...(options.headers || {}),
            },
        });
    } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') {
            throw Object.assign(new Error("Request timed out"), { status: 0 });
        }
        throw e;
    }
    clearTimeout(timeoutId);

    if (!resp.ok) {
        const body = await resp.json().catch(() => ({ detail: resp.statusText }));
        const err = new Error(body.detail || `API error ${resp.status}`);
        err.status = resp.status;
        throw err;
    }

    return resp.json();
}


// ── View Management ─────────────────────────────────────────────────

let currentView = null;

function showView(viewId) {
    if (currentView === viewId) return;
    currentView = viewId;

    document.querySelectorAll(".view").forEach(v => {
        if (v.id === viewId) {
            v.style.display = "block";
            v.classList.add("view-enter");
            requestAnimationFrame(() => {
                requestAnimationFrame(() => v.classList.remove("view-enter"));
            });
        } else {
            v.style.display = "none";
        }
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
}


// ── Pill & Segment Logic ────────────────────────────────────────────

function getActiveValue(groupId) {
    const active = document.querySelector(`#${groupId} .active`);
    return active ? active.dataset.value : "";
}

function setActiveInGroup(groupId, value) {
    const group = document.getElementById(groupId);
    if (!group) return;
    const selector = group.querySelector(".pill") ? ".pill" : ".segment";
    group.querySelectorAll(selector).forEach(el => {
        el.classList.toggle("active", el.dataset.value === value);
    });
}

function initPillGroup(groupId) {
    const group = document.getElementById(groupId);
    if (!group) return;
    group.addEventListener("click", (e) => {
        const pill = e.target.closest(".pill");
        if (!pill) return;
        group.querySelectorAll(".pill").forEach(p => p.classList.remove("active"));
        pill.classList.add("active");
    });
}

function initSegmentGroup(groupId) {
    const group = document.getElementById(groupId);
    if (!group) return;
    group.addEventListener("click", (e) => {
        const seg = e.target.closest(".segment");
        if (!seg) return;
        group.querySelectorAll(".segment").forEach(s => s.classList.remove("active"));
        seg.classList.add("active");
        if (groupId === 'mode-segments') {
            onModeChange(seg.dataset.value);
        }
        updateCostEstimate();
    });
}

function onModeChange(mode) {
    const lyricsGroup = document.getElementById('lyrics-group');
    if (lyricsGroup) {
        lyricsGroup.style.display = mode === 'vocals' ? 'block' : 'none';
    }
    // Hide duration for vocals (MiniMax determines length from lyrics)
    const durationGroup = document.getElementById('duration-segments')?.closest('.option-group');
    if (durationGroup) {
        durationGroup.style.display = mode === 'vocals' ? 'none' : 'block';
    }
    // Hide variations for vocals (always 1)
    const variationsField = document.getElementById('variations')?.closest('.field');
    if (variationsField) {
        variationsField.style.display = mode === 'vocals' ? 'none' : 'block';
    }
    // Hide quality for vocals (different model)
    const qualityField = document.getElementById('quality')?.closest('.field');
    if (qualityField) {
        qualityField.style.display = mode === 'vocals' ? 'none' : 'block';
    }
}


// ── Modal ───────────────────────────────────────────────────────────

let previouslyFocused = null;

function openModal() {
    previouslyFocused = document.activeElement;
    const modal = document.getElementById("settings-modal");
    modal.style.display = "flex";
    const first = modal.querySelector("select, button, input, [tabindex]");
    if (first) first.focus();
}

function closeModal() {
    document.getElementById("settings-modal").style.display = "none";
    if (previouslyFocused) {
        previouslyFocused.focus();
        previouslyFocused = null;
    }
}

function trapFocusInModal(e) {
    const modal = document.getElementById("settings-modal");
    if (modal.style.display === "none") return;
    if (e.key !== "Tab") return;

    const focusable = modal.querySelectorAll("select, button, input, [tabindex]:not([tabindex=\"-1\"])");
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (e.shiftKey) {
        if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
        }
    } else {
        if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    }
}


// ── Generate ────────────────────────────────────────────────────────

let currentPollInterval = null;
let isGenerating = false;
let lastGenerationParams = null;
let costDebounceTimer = null;
let elapsedInterval = null;
let currentPipelineStep = null;
let resultShown = false;
let lastHistoryHash = '';
let activeTab = 'create';

function updateCostEstimate() {
    if (costDebounceTimer) clearTimeout(costDebounceTimer);
    costDebounceTimer = setTimeout(() => {
        const mode = getActiveValue("mode-segments") || "instrumental";
        const duration = parseInt(getActiveValue("duration-segments") || "10");
        const variations = mode === 'vocals' ? 1 : parseInt(document.getElementById("variations")?.value || "1");
        const enhance = document.getElementById("enhance")?.value === "true";

        let replicateCost;
        let hwLabel;
        if (mode === 'vocals') {
            // MiniMax Music 2.5 — pricing is per-run, roughly ~$0.01-0.03
            replicateCost = 0.02;
            hwLabel = 'MiniMax vocals';
        } else {
            // Replicate MusicGen on A100 80GB: $0.0014/sec GPU time
            const gpuSeconds = 15 + duration * 2.5;
            replicateCost = gpuSeconds * 0.0014 * variations;
            hwLabel = `${variations} \u00d7 ${duration}s on A100`;
        }

        // OpenRouter LLM calls: ~$0.003 for enhance + ~$0.003 for evaluate
        const llmCost = (enhance ? 0.003 : 0) + (variations > 1 ? 0.004 : 0.003);

        const total = replicateCost + llmCost;

        const el = document.getElementById("cost-estimate");
        if (el) {
            el.textContent = `~$${total.toFixed(3)} estimated (${hwLabel})`;
        }
    }, 300);
}

async function submitGeneration() {
    if (isGenerating) return;

    const prompt = document.getElementById("prompt").value.trim();
    if (!prompt) {
        showToast('Please enter a description of the music you want to create.', 'error');
        return;
    }

    const music_mode = getActiveValue("mode-segments") || "instrumental";
    const lyricsEl = document.getElementById("lyrics");
    const lyrics = music_mode === 'vocals' && lyricsEl ? lyricsEl.value.trim() || null : null;
    const genre = getActiveValue("genre-pills") || undefined;
    const mood = getActiveValue("mood-pills") || undefined;
    const duration = parseInt(getActiveValue("duration-segments") || "10");
    const num_variations = music_mode === 'vocals' ? 1 : parseInt(document.getElementById("variations").value);
    const model_quality = document.getElementById("quality").value;
    const enhance_prompt = document.getElementById("enhance").value === "true";

    lastGenerationParams = { prompt, lyrics, music_mode, genre, mood, duration, num_variations, model_quality, enhance_prompt };

    isGenerating = true;
    resultShown = false;
    currentPipelineStep = null;
    currentView = null;
    setButtonLoading(true);
    showView("view-generation");
    resetPipeline();
    updatePipelineStep("enhance");
    startElapsedTimer();
    initEqualizerBars();

    try {
        const data = await apiFetch("/api/generate", {
            method: "POST",
            body: JSON.stringify({ prompt, lyrics, music_mode, genre, mood, duration, num_variations, model_quality, enhance_prompt }),
        });
        localStorage.setItem("munoai_active_job", data.job_id);
        pollJob(data.job_id);
    } catch (err) {
        showToast(err.message, "error");
        resetGenerating();
        showView("view-input");
    }
}


// ── Button Loading State ────────────────────────────────────────────

function setButtonLoading(loading) {
    const btn = document.getElementById("submit-btn");
    const text = btn.querySelector(".btn-text");
    const genInd = document.getElementById('gen-indicator');

    if (loading) {
        btn.disabled = true;
        if (text) text.textContent = "Generating...";
        if (genInd) genInd.classList.add('active');

        let eq = btn.querySelector(".btn-eq");
        if (!eq) {
            eq = document.createElement("span");
            eq.className = "btn-eq";
            for (let i = 0; i < 5; i++) {
                const bar = document.createElement("span");
                bar.className = "btn-eq-bar";
                eq.appendChild(bar);
            }
            btn.insertBefore(eq, text);
        }
    } else {
        btn.disabled = false;
        if (text) text.textContent = "Generate Music";
        if (genInd) genInd.classList.remove('active');
        const eq = btn.querySelector(".btn-eq");
        if (eq) eq.remove();
    }
}


// ── Elapsed Timer ───────────────────────────────────────────────────

function startElapsedTimer() {
    const el = document.getElementById("elapsed-time");
    const start = Date.now();
    if (elapsedInterval) clearInterval(elapsedInterval);
    el.textContent = "0:00";
    elapsedInterval = setInterval(() => {
        const secs = Math.floor((Date.now() - start) / 1000);
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        el.textContent = m + ":" + String(s).padStart(2, "0");
    }, 1000);
}

function stopElapsedTimer() {
    if (elapsedInterval) {
        clearInterval(elapsedInterval);
        elapsedInterval = null;
    }
}


// ── Equalizer Bars ──────────────────────────────────────────────────

function initEqualizerBars() {
    const container = document.getElementById("eq-bars");
    container.innerHTML = "";
    for (let i = 0; i < 32; i++) {
        const bar = document.createElement("div");
        bar.className = "eq-bar";
        bar.style.setProperty("--dl", `${(Math.random() * 0.5).toFixed(2)}s`);
        bar.style.setProperty("--d", `${(0.5 + Math.random() * 0.6).toFixed(2)}s`);
        bar.style.setProperty("--mn", `${3 + Math.random() * 6}px`);
        bar.style.setProperty("--mx", `${25 + Math.random() * 50}px`);
        container.appendChild(bar);
    }
}


// ── Poll Job ────────────────────────────────────────────────────────

let pollStartTime = null;
let pollRetryCount = 0;
let currentPollDelay = 1000;
let currentJobId = null;
const MAX_POLL_RETRIES = 3;
const MAX_POLL_DURATION = 660000; // 11 minutes (MiniMax cold start can take 5+ min)

function pollJob(jobId) {
    if (currentPollInterval) clearTimeout(currentPollInterval);
    pollStartTime = Date.now();
    pollRetryCount = 0;
    currentPollDelay = 1000;
    currentJobId = jobId;

    async function doPoll() {
        if (Date.now() - pollStartTime > MAX_POLL_DURATION) {
            currentPollInterval = null;
            currentJobId = null;
            showToast("Taking longer than expected. Please check back.", "info");
            resetGenerating();
            showView("view-input");
            return;
        }

        try {
            const job = await apiFetch(`/api/jobs/${jobId}`);
            pollRetryCount = 0;
            updateJobUI(job);

            if (job.status === "complete" || job.status === "failed") {
                currentPollInterval = null;
                currentJobId = null;
                localStorage.removeItem("munoai_active_job");
                if (job.status === "complete") {
                    localStorage.setItem("munoai_last_job", jobId);
                }
                resetGenerating();
                loadHistory();
                return;
            }

            // Adaptive polling: 1s for first 30s, then 3s, then 5s after 2 min
            const elapsed = Date.now() - pollStartTime;
            if (elapsed > 120000) currentPollDelay = 5000;
            else if (elapsed > 30000) currentPollDelay = 3000;
            else currentPollDelay = 1000;

            currentPollInterval = setTimeout(doPoll, currentPollDelay);
        } catch (err) {
            // If job not found (404) — server restarted, job is gone
            if (err.status === 404) {
                currentPollInterval = null;
                currentJobId = null;
                localStorage.removeItem("munoai_active_job");
                showToast("Generation lost (server restarted). Please try again.", "error");
                resetGenerating();
                currentView = null;
                showView("view-input");
                return;
            }
            pollRetryCount++;
            console.error(`Poll error (attempt ${pollRetryCount}/${MAX_POLL_RETRIES}):`, err);
            if (pollRetryCount >= MAX_POLL_RETRIES) {
                currentPollInterval = null;
                currentJobId = null;
                localStorage.removeItem("munoai_active_job");
                showToast("Lost connection. Please try again.", "error");
                resetGenerating();
                currentView = null;
                showView("view-input");
                return;
            }
            currentPollInterval = setTimeout(doPoll, currentPollDelay);
        }
    }

    currentPollInterval = setTimeout(doPoll, currentPollDelay);
}

async function cancelGeneration() {
    if (!currentJobId) return;
    try {
        await apiFetch(`/api/jobs/${currentJobId}/cancel`, { method: 'POST' });
    } catch {
        // Ignore — job may already be done
    }
    if (currentPollInterval) {
        clearTimeout(currentPollInterval);
        currentPollInterval = null;
    }
    currentJobId = null;
    localStorage.removeItem("munoai_active_job");
    resetGenerating();
    currentView = null;
    showView("view-input");
    showToast("Generation cancelled", "info");
}

function resetGenerating() {
    isGenerating = false;
    setButtonLoading(false);
    stopElapsedTimer();
}

function resumeActiveJob() {
    const activeJobId = localStorage.getItem("munoai_active_job");
    if (activeJobId) {
        isGenerating = true;
        resultShown = false;
        currentPipelineStep = null;
        currentView = null;
        setButtonLoading(true);
        showView("view-generation");
        resetPipeline();
        updatePipelineStep("enhance");
        startElapsedTimer();
        initEqualizerBars();
        pollJob(activeJobId);
        return;
    }

    // Restore last completed result
    const lastJobId = localStorage.getItem("munoai_last_job");
    if (lastJobId) {
        restoreLastResult(lastJobId);
    }
}

async function restoreLastResult(jobId) {
    try {
        const job = await apiFetch(`/api/jobs/${jobId}`);
        if (job.status === "complete" && job.result) {
            resultShown = true;
            showView("view-results");
            showResult(job);
        }
    } catch {
        // Job no longer in memory (server restarted) — that's ok, stay on input
        localStorage.removeItem("munoai_last_job");
    }
}


// ── Pipeline Steps ──────────────────────────────────────────────────

const STEP_ORDER = ["enhance", "generate", "evaluate"];

const STATUS_TO_STEP = {
    pending: "enhance",
    enhancing_prompt: "enhance",
    generating: "generate",
    evaluating: "evaluate",
    complete: null,
    failed: null,
};

function resetPipeline() {
    currentPipelineStep = null;
    document.querySelectorAll("#pipeline .stage").forEach(s => {
        s.classList.remove("active", "completed");
    });
    document.getElementById("stage-enhance-detail").textContent = "";
    const mode = getActiveValue("mode-segments") || "instrumental";
    document.getElementById("stage-generate-detail").textContent =
        mode === "vocals"
            ? "Vocal generation takes 1\u20135 minutes (cold start may add time)"
            : "This usually takes 30\u201360 seconds";
    document.getElementById("stage-evaluate-detail").textContent = "";
}

function updatePipelineStep(activeStep) {
    if (!activeStep || activeStep === currentPipelineStep) return;
    currentPipelineStep = activeStep;
    const activeIdx = STEP_ORDER.indexOf(activeStep);

    document.querySelectorAll("#pipeline .stage").forEach(s => {
        const step = s.dataset.step;
        const idx = STEP_ORDER.indexOf(step);
        s.classList.remove("active", "completed");
        if (idx < activeIdx) s.classList.add("completed");
        else if (idx === activeIdx) s.classList.add("active");
    });
}


// ── Job UI Update ───────────────────────────────────────────────────

function updateJobUI(job) {
    const step = STATUS_TO_STEP[job.status];
    if (step) updatePipelineStep(step);

    if (job.enhanced_prompt) {
        const detail = document.getElementById("stage-enhance-detail");
        if (detail && !detail.textContent) {
            detail.textContent = job.enhanced_prompt;
        }
    }

    if (job.status === "complete" && job.result && !resultShown) {
        resultShown = true;
        if (activeTab !== 'create') switchTab('create');
        showView("view-results");
        showResult(job);
        launchCelebration();
    }

    if (job.status === "failed") {
        resetGenerating();
        showToast(job.error || "Generation failed. Please try again.", "error");
        showView("view-input");
    }
}


// ── Show Result ─────────────────────────────────────────────────────

function showResult(job) {
    const result = job.result;

    // Score gauge
    const scoreEl = document.getElementById("best-score");
    scoreEl.innerHTML = "";
    scoreEl.appendChild(createScoreGauge(result.best.score));

    // Reasoning
    document.getElementById("best-reasoning").textContent = result.best.reasoning;

    // Enhanced prompt
    if (job.enhanced_prompt) {
        const area = document.getElementById("enhanced-prompt-area");
        area.style.display = "block";
        document.getElementById("enhanced-prompt-text").textContent = job.enhanced_prompt;
    }

    // Audio — try with crossOrigin for visualizer, fall back without if CORS blocks
    const audio = document.getElementById("best-audio");
    const canvas = document.getElementById("audio-visualizer");
    if (canvas) canvas.style.display = "block";
    audio.crossOrigin = "anonymous";
    audio.onerror = () => {
        if (audio.crossOrigin) {
            console.warn("CORS blocked audio — retrying without crossOrigin (visualizer disabled)");
            audio.crossOrigin = null;
            audio.src = result.best.url;
            audio.load();
            const cvs = document.getElementById("audio-visualizer");
            if (cvs) cvs.style.display = "none";
        }
    };
    audio.src = result.best.url;
    initMainPlayer();

    // Download button data
    document.getElementById("download-best-btn").dataset.url = result.best.url;

    // Alternatives as tabs
    if (result.alternatives && result.alternatives.length > 0) {
        const altArea = document.getElementById("alternatives-area");
        altArea.style.display = "block";
        const tabsEl = document.getElementById("alt-tabs");
        const contentEl = document.getElementById("alt-content");
        tabsEl.innerHTML = "";
        contentEl.innerHTML = "";
        tabsEl.setAttribute("role", "tablist");

        result.alternatives.forEach((alt, i) => {
            const tabId = `alt-tab-${i}`;
            const panelId = `alt-panel-${i}`;

            const tab = document.createElement("button");
            tab.className = "alt-tab" + (i === 0 ? " active" : "");
            tab.textContent = `Variation ${i + 2} (${alt.score}/10)`;
            tab.dataset.index = String(i);
            tab.id = tabId;
            tab.setAttribute("role", "tab");
            tab.setAttribute("aria-selected", i === 0 ? "true" : "false");
            tab.setAttribute("aria-controls", panelId);
            tab.onclick = () => switchAltTab(i);
            tabsEl.appendChild(tab);

            const panel = document.createElement("div");
            panel.className = "alt-panel" + (i === 0 ? " active" : "");
            panel.dataset.index = String(i);
            panel.id = panelId;
            panel.setAttribute("role", "tabpanel");
            panel.setAttribute("aria-labelledby", tabId);

            const scoreText = document.createElement("p");
            scoreText.className = "alt-score-text";
            scoreText.textContent = alt.reasoning;

            const miniPlayer = createMiniPlayer(alt.url);

            const dlBtn = document.createElement("button");
            dlBtn.className = "btn-outline";
            dlBtn.textContent = "Download";
            dlBtn.style.marginTop = "0.5rem";
            dlBtn.onclick = () => downloadAudio(alt.url, `variation-${i + 2}.mp3`);

            panel.append(scoreText, miniPlayer, dlBtn);
            contentEl.appendChild(panel);
        });
    }
}

function switchAltTab(index) {
    const idx = String(index);
    document.querySelectorAll(".alt-tab").forEach(t => {
        const isActive = t.dataset.index === idx;
        t.classList.toggle("active", isActive);
        t.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    document.querySelectorAll(".alt-panel").forEach(p => {
        p.classList.toggle("active", p.dataset.index === idx);
    });
}

function hideResults() {
    document.getElementById("enhanced-prompt-area").style.display = "none";
    document.getElementById("alternatives-area").style.display = "none";
    document.getElementById("alt-tabs").innerHTML = "";
    document.getElementById("alt-content").innerHTML = "";
    destroyMainPlayer();
    resultShown = false;
    currentView = null;
}


// ── Score Gauge ─────────────────────────────────────────────────────

function createScoreGauge(score, max) {
    max = max || 10;
    const size = 48;
    const strokeWidth = 4;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const percent = score / max;
    const dashOffset = circumference * (1 - percent);

    let color;
    if (score >= 7) color = "#22c55e";
    else if (score >= 5) color = "#eab308";
    else color = "#ef4444";

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`);

    const bgCircle = document.createElementNS(ns, "circle");
    bgCircle.setAttribute("cx", String(size / 2));
    bgCircle.setAttribute("cy", String(size / 2));
    bgCircle.setAttribute("r", String(radius));
    bgCircle.setAttribute("class", "score-gauge-bg");
    bgCircle.setAttribute("stroke-width", String(strokeWidth));

    const valueCircle = document.createElementNS(ns, "circle");
    valueCircle.setAttribute("cx", String(size / 2));
    valueCircle.setAttribute("cy", String(size / 2));
    valueCircle.setAttribute("r", String(radius));
    valueCircle.setAttribute("class", "score-gauge-value");
    valueCircle.setAttribute("stroke", color);
    valueCircle.setAttribute("stroke-width", String(strokeWidth));
    valueCircle.setAttribute("stroke-dasharray", String(circumference));
    valueCircle.setAttribute("stroke-dashoffset", String(circumference));
    valueCircle.setAttribute("transform", `rotate(-90 ${size / 2} ${size / 2})`);

    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            valueCircle.style.transition = "stroke-dashoffset 1s ease-out";
            valueCircle.setAttribute("stroke-dashoffset", String(dashOffset));
        });
    });

    const text = document.createElementNS(ns, "text");
    text.setAttribute("x", String(size / 2));
    text.setAttribute("y", String(size / 2 + 1));
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("dominant-baseline", "middle");
    text.setAttribute("class", "score-gauge-text");
    text.setAttribute("font-size", "14");
    text.textContent = String(score);

    svg.append(bgCircle, valueCircle, text);

    const container = document.createElement("span");
    container.className = "score-gauge";
    container.appendChild(svg);
    return container;
}


// ── Custom Audio Player (Main) ──────────────────────────────────────

let audioContext = null;
let analyserNode = null;
let sourceNode = null;
let animFrameId = null;
let canvasResizeHandler = null;
let mainPlayerInitialized = false;

const PLAY_SVG = '<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
const PAUSE_SVG = '<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><rect x="4" y="3" width="3.5" height="12" rx="1"/><rect x="10.5" y="3" width="3.5" height="12" rx="1"/></svg>';

function initMainPlayer() {
    if (mainPlayerInitialized) return;

    const audio = document.getElementById("best-audio");
    const playBtn = document.getElementById("play-btn");
    const progressTrack = document.getElementById("player-progress-track");
    const progressFill = document.getElementById("player-progress-fill");
    const timeDisplay = document.getElementById("player-time");
    const canvas = document.getElementById("audio-visualizer");

    if (!audio || !playBtn) return;

    mainPlayerInitialized = true;

    playBtn.onclick = () => {
        // Only init audio context if CORS is enabled (needed for visualizer)
        if (!audioContext && audio.crossOrigin) {
            initAudioContext(audio, canvas);
        }

        if (audio.paused) {
            if (audioContext) audioContext.resume();
            audio.play().catch(err => {
                console.error("Playback failed:", err);
                showToast("Playback failed. Try again.", "error");
            });
            playBtn.classList.add("playing");
            playBtn.innerHTML = PAUSE_SVG;
            if (analyserNode) startVisualizer(canvas);
        } else {
            audio.pause();
            playBtn.classList.remove("playing");
            playBtn.innerHTML = PLAY_SVG;
            stopVisualizer();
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
            progressFill.style.width = percent + "%";
            timeDisplay.textContent = formatTime(audio.currentTime) + " / " + formatTime(audio.duration);
        }
    };

    audio.onended = () => {
        playBtn.classList.remove("playing");
        playBtn.innerHTML = PLAY_SVG;
        progressFill.style.width = "0%";
        stopVisualizer();
    };

    audio.onloadedmetadata = () => {
        timeDisplay.textContent = "0:00 / " + formatTime(audio.duration);
    };
}

function resizeCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
}

function initAudioContext(audio, canvas) {
    if (audioContext) return;

    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    analyserNode = audioContext.createAnalyser();
    analyserNode.fftSize = 256;
    sourceNode = audioContext.createMediaElementSource(audio);
    sourceNode.connect(analyserNode);
    analyserNode.connect(audioContext.destination);

    resizeCanvas(canvas);

    if (canvasResizeHandler) {
        window.removeEventListener("resize", canvasResizeHandler);
    }
    canvasResizeHandler = () => resizeCanvas(canvas);
    window.addEventListener("resize", canvasResizeHandler);
}

function startVisualizer(canvas) {
    if (!analyserNode) return;

    const ctx = canvas.getContext("2d");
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
            gradient.addColorStop(0, "rgba(124, 58, 237, 0.8)");
            gradient.addColorStop(0.5, "rgba(99, 102, 241, 0.7)");
            gradient.addColorStop(1, "rgba(6, 182, 212, 0.6)");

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
    if (canvasResizeHandler) {
        window.removeEventListener("resize", canvasResizeHandler);
        canvasResizeHandler = null;
    }
    const audio = document.getElementById("best-audio");
    if (audio) {
        audio.pause();
        audio.ontimeupdate = null;
        audio.onended = null;
        audio.onloadedmetadata = null;
    }

    const playBtn = document.getElementById("play-btn");
    if (playBtn) {
        playBtn.classList.remove("playing");
        playBtn.innerHTML = PLAY_SVG;
    }

    const fill = document.getElementById("player-progress-fill");
    if (fill) fill.style.width = "0%";
    const time = document.getElementById("player-time");
    if (time) time.textContent = "0:00 / 0:00";

    const canvas = document.getElementById("audio-visualizer");
    if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    }

    mainPlayerInitialized = false;
}


// ── Mini Player (Alternatives & History) ────────────────────────────

const MINI_PLAY_SVG = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
const MINI_PAUSE_SVG = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><rect x="4" y="3" width="3.5" height="12" rx="1"/><rect x="10.5" y="3" width="3.5" height="12" rx="1"/></svg>';

function createMiniPlayer(url) {
    const container = document.createElement("div");
    container.className = "mini-player";

    const audio = document.createElement("audio");
    audio.preload = "metadata";
    audio.src = url;

    const playBtn = document.createElement("button");
    playBtn.className = "mini-play-btn";
    playBtn.setAttribute("aria-label", "Play");
    playBtn.innerHTML = MINI_PLAY_SVG;

    const progressTrack = document.createElement("div");
    progressTrack.className = "mini-progress-track";
    const progressFill = document.createElement("div");
    progressFill.className = "mini-progress-fill";
    progressTrack.appendChild(progressFill);

    const timeDisplay = document.createElement("span");
    timeDisplay.className = "mini-player-time";
    timeDisplay.textContent = "0:00";

    playBtn.onclick = (e) => {
        e.stopPropagation();
        // Pause all other mini players
        document.querySelectorAll(".mini-player audio").forEach(a => {
            if (a !== audio && !a.paused) {
                a.pause();
                const btn = a.parentElement.querySelector(".mini-play-btn");
                if (btn) btn.innerHTML = MINI_PLAY_SVG;
            }
        });

        if (audio.paused) {
            audio.play();
            playBtn.innerHTML = MINI_PAUSE_SVG;
        } else {
            audio.pause();
            playBtn.innerHTML = MINI_PLAY_SVG;
        }
    };

    progressTrack.onclick = (e) => {
        e.stopPropagation();
        const rect = progressTrack.getBoundingClientRect();
        const percent = (e.clientX - rect.left) / rect.width;
        if (audio.duration) {
            audio.currentTime = percent * audio.duration;
        }
    };

    audio.ontimeupdate = () => {
        if (audio.duration) {
            const percent = (audio.currentTime / audio.duration) * 100;
            progressFill.style.width = percent + "%";
            timeDisplay.textContent = formatTime(audio.currentTime);
        }
    };

    audio.onended = () => {
        playBtn.innerHTML = MINI_PLAY_SVG;
        progressFill.style.width = "0%";
    };

    audio.onloadedmetadata = () => {
        timeDisplay.textContent = formatTime(audio.duration);
    };

    container.append(audio, playBtn, progressTrack, timeDisplay);
    return container;
}

function formatTime(sec) {
    if (!sec || !isFinite(sec)) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ":" + String(s).padStart(2, "0");
}


// ── Celebration Particles ───────────────────────────────────────────

function launchCelebration() {
    if (document.getElementById("celebration-canvas")) return;

    const canvas = document.createElement("canvas");
    canvas.id = "celebration-canvas";
    document.body.appendChild(canvas);

    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    ctx.scale(dpr, dpr);

    const colors = ["#7c3aed", "#6366f1", "#2563eb", "#06b6d4", "#22c55e", "#eab308"];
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
            p.vy += 0.08;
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
        if (!["https:", "http:"].includes(parsed.protocol)) return;
    } catch { return; }

    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "munoai-track.mp3";
    a.target = "_blank";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
}

function downloadBestAudio() {
    const url = document.getElementById("download-best-btn").dataset.url;
    if (url) downloadAudio(url, "munoai-best.mp3");
}

function copyEnhancedPrompt() {
    const text = document.getElementById("enhanced-prompt-text").textContent;
    navigator.clipboard.writeText(text).then(() => {
        showToast("Prompt copied!", "success");
    }).catch(() => {
        showToast("Failed to copy", "error");
    });
}

function regenerateWithSameParams() {
    if (!lastGenerationParams || isGenerating) return;

    document.getElementById("prompt").value = lastGenerationParams.prompt;
    setActiveInGroup("mode-segments", lastGenerationParams.music_mode || "instrumental");
    onModeChange(lastGenerationParams.music_mode || "instrumental");
    if (lastGenerationParams.lyrics) {
        const lyricsEl = document.getElementById("lyrics");
        if (lyricsEl) lyricsEl.value = lastGenerationParams.lyrics;
    }
    setActiveInGroup("genre-pills", lastGenerationParams.genre || "");
    setActiveInGroup("mood-pills", lastGenerationParams.mood || "");
    setActiveInGroup("duration-segments", String(lastGenerationParams.duration));
    document.getElementById("variations").value = lastGenerationParams.num_variations;
    document.getElementById("quality").value = lastGenerationParams.model_quality;
    document.getElementById("enhance").value = lastGenerationParams.enhance_prompt ? "true" : "false";

    hideResults();
    submitGeneration();
}

function newTrack() {
    hideResults();
    localStorage.removeItem("munoai_last_job");
    showView("view-input");
}


// ── Character Counter ───────────────────────────────────────────────

function updateCharCounter() {
    const textarea = document.getElementById("prompt");
    const counter = document.getElementById("char-counter");
    const len = textarea.value.length;
    counter.textContent = `${len} / 1000`;
    counter.classList.toggle("near-limit", len >= 800 && len < 950);
    counter.classList.toggle("at-limit", len >= 950);
}


// ── Toast ───────────────────────────────────────────────────────────

function showToast(message, type) {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = `toast toast-${type || "info"}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transition = "opacity 0.2s";
        setTimeout(() => toast.remove(), 200);
    }, 3500);
}


// ── History / My Tracks ─────────────────────────────────────────────

async function loadHistory() {
    try {
        const items = await apiFetch("/api/history");

        // Hash check — skip DOM rebuild if data unchanged
        const hash = JSON.stringify(items.map(i => `${i.prompt}|${i.status}|${i.score}|${i.created_at}|${i.result_url || ''}|${i.music_mode || ''}|${i.duration || ''}|${i.genre || ''}|${i.mood || ''}`));
        if (hash === lastHistoryHash) return;
        lastHistoryHash = hash;

        const container = document.getElementById("tracks-list");
        const emptyState = document.getElementById("tracks-empty");
        const badge = document.getElementById("tracks-badge");
        const countEl = document.getElementById("tracks-count");
        const suggestions = document.getElementById("suggestions");

        if (!items.length) {
            container.innerHTML = "";
            if (emptyState) emptyState.style.display = "block";
            if (badge) badge.textContent = "";
            if (countEl) countEl.textContent = "";
            if (suggestions) suggestions.style.display = "block";
            return;
        }

        if (emptyState) emptyState.style.display = "none";
        if (badge) badge.textContent = String(items.length);
        if (countEl) countEl.textContent = `${items.length} track${items.length !== 1 ? 's' : ''}`;
        if (suggestions) suggestions.style.display = "none";

        container.innerHTML = "";

        items.forEach((item) => {
            const card = document.createElement("div");
            card.className = "track-card";

            const top = document.createElement("div");
            top.className = "tc-top";

            const prompt = document.createElement("div");
            prompt.className = "tc-prompt";
            prompt.textContent = item.prompt;
            top.appendChild(prompt);

            if (item.score != null) {
                const scoreBadge = document.createElement("span");
                const cls = item.score >= 7 ? "good" : item.score >= 5 ? "mid" : "low";
                scoreBadge.className = "tc-score " + cls;
                scoreBadge.textContent = item.score + "/10";
                top.appendChild(scoreBadge);
            }

            const meta = document.createElement("div");
            meta.className = "tc-meta";

            const statusEl = document.createElement("span");
            statusEl.className = "tc-status";
            const dot = document.createElement("span");
            const statusClass = item.status === "complete" ? "complete" : item.status === "failed" ? "failed" : "pending";
            dot.className = "tc-status-dot " + statusClass;
            statusEl.appendChild(dot);
            const statusLabel = item.status === "complete" ? "Complete" : item.status === "failed" ? "Failed" : "Processing";
            statusEl.appendChild(document.createTextNode(statusLabel));
            meta.appendChild(statusEl);

            meta.appendChild(document.createTextNode(" \u00b7 " + formatDate(item.created_at)));

            // Show metadata tags (mode, duration, genre)
            const tags = [];
            if (item.music_mode === 'vocals') tags.push('Vocals');
            if (item.duration) tags.push(item.duration + 's');
            if (item.genre) tags.push(item.genre);
            if (item.mood) tags.push(item.mood);
            if (tags.length) {
                meta.appendChild(document.createTextNode(' \u00b7 ' + tags.join(', ')));
            }

            card.append(top, meta);

            if (item.result_url) {
                card.setAttribute('data-clickable', '');
                const playerArea = document.createElement("div");
                playerArea.className = "tc-player";
                playerArea.appendChild(createMiniPlayer(item.result_url));
                card.appendChild(playerArea);
                card.onclick = () => card.classList.toggle("expanded");
            }

            container.appendChild(card);
        });
    } catch (err) {
        console.error("Failed to load history:", err);
    }
}

function formatDate(dateStr) {
    const d = new Date(dateStr.endsWith('Z') ? dateStr : dateStr + 'Z');
    const now = new Date();
    const diffMs = now - d;
    const diffMin = Math.floor(diffMs / 60000);
    const diffHr = Math.floor(diffMs / 3600000);
    const diffDay = Math.floor(diffMs / 86400000);

    if (diffMin < 1) return "just now";
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    if (diffDay < 7) return `${diffDay}d ago`;
    return d.toLocaleDateString();
}


// ── Tab Navigation ──────────────────────────────────────────────────

function switchTab(tab) {
    if (tab === activeTab) return;
    activeTab = tab;

    document.querySelectorAll('.app-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.tab === tab);
    });

    document.getElementById('tab-create').style.display = tab === 'create' ? 'block' : 'none';
    document.getElementById('tab-tracks').style.display = tab === 'tracks' ? 'block' : 'none';

    if (tab === 'tracks') {
        loadHistory();
    }
}

function initTabs() {
    document.querySelectorAll('.app-tab').forEach(tab => {
        tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    document.getElementById('create-first-btn')?.addEventListener('click', () => {
        switchTab('create');
        document.getElementById('prompt')?.focus();
    });
}


// ── Init ────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
    initClerk();

    // Tabs
    initTabs();

    // Pill & segment groups
    initPillGroup("genre-pills");
    initPillGroup("mood-pills");
    initSegmentGroup("duration-segments");
    initSegmentGroup("mode-segments");

    // Lyrics counter
    document.getElementById("lyrics")?.addEventListener("input", () => {
        const textarea = document.getElementById("lyrics");
        const counter = document.getElementById("lyrics-counter");
        if (textarea && counter) {
            counter.textContent = `${textarea.value.length} / 3500`;
        }
    });

    // Character counter
    document.getElementById("prompt")?.addEventListener("input", updateCharCounter);

    // Ctrl+Enter / Cmd+Enter to submit
    document.getElementById("prompt")?.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            submitGeneration();
        }
    });

    // Generate button
    document.getElementById("submit-btn")?.addEventListener("click", submitGeneration);

    // Settings modal
    document.getElementById("settings-btn")?.addEventListener("click", openModal);
    document.getElementById("modal-close")?.addEventListener("click", closeModal);
    document.getElementById("modal-done")?.addEventListener("click", closeModal);
    document.getElementById("settings-modal")?.addEventListener("click", (e) => {
        if (e.target === e.currentTarget) closeModal();
    });

    // Escape key closes modal + focus trap
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closeModal();
        trapFocusInModal(e);
    });

    // Advanced settings change -> update cost
    document.getElementById("variations")?.addEventListener("change", updateCostEstimate);
    document.getElementById("quality")?.addEventListener("change", updateCostEstimate);
    document.getElementById("enhance")?.addEventListener("change", updateCostEstimate);

    // Cancel generation
    document.getElementById("cancel-gen-btn")?.addEventListener("click", cancelGeneration);

    // Result actions
    document.getElementById("download-best-btn")?.addEventListener("click", downloadBestAudio);
    document.getElementById("regenerate-btn")?.addEventListener("click", regenerateWithSameParams);
    document.getElementById("new-track-btn")?.addEventListener("click", newTrack);
    document.getElementById("copy-prompt-btn")?.addEventListener("click", copyEnhancedPrompt);
    document.getElementById("sign-out-btn")?.addEventListener("click", handleSignOut);

    // Suggestion chips
    document.querySelectorAll(".chip").forEach(chip => {
        chip.addEventListener("click", () => {
            document.getElementById("prompt").value = chip.textContent;
            updateCharCounter();
            document.getElementById("prompt").focus();
        });
    });

    // Initial cost estimate
    updateCostEstimate();
});
