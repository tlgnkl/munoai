import state from './state.js';
import { createMiniPlayer, pauseAllAudio } from './player.js';
import { showToast } from './ui.js';

export function showResult(job) {
    const result = job.result;

    // Score gauge
    const scoreEl = document.getElementById('best-score');
    scoreEl.innerHTML = '';
    scoreEl.appendChild(createScoreGauge(result.best.score));

    // Reasoning
    document.getElementById('best-reasoning').textContent = result.best.reasoning;

    // Result metadata bar
    const metaEl = document.getElementById('result-meta');
    if (metaEl) {
        metaEl.innerHTML = '';
        const tags = [];
        if (state.lastGenerationParams) {
            const p = state.lastGenerationParams;
            tags.push(p.music_mode === 'vocals' ? 'MiniMax Music 2.5' : 'MusicGen stereo-' + p.model_quality);
            if (p.music_mode === 'vocals') tags.push('Vocals');
            else tags.push(p.duration + 's');
            if (p.genre) tags.push(p.genre);
            if (p.mood) tags.push(p.mood);
            if (p.num_variations > 1) tags.push(p.num_variations + ' variations');
        }
        if (state.generationStartTime) {
            const elapsed = Math.round((Date.now() - state.generationStartTime) / 1000);
            const m = Math.floor(elapsed / 60);
            const s = elapsed % 60;
            tags.push('Generated in ' + (m > 0 ? m + 'm ' : '') + s + 's');
        }
        const totalReturned = 1 + result.alternatives.length;
        const requested = result.requested_variations || totalReturned;
        const failed = result.failed_count || 0;
        if (failed > 0) {
            tags.push(totalReturned + ' of ' + requested + ' variations (' + failed + ' failed)');
        } else {
            tags.push(totalReturned + ' variation' + (totalReturned > 1 ? 's' : ''));
        }
        tags.forEach(t => {
            const tag = document.createElement('span');
            tag.className = 'result-meta-tag';
            tag.textContent = t;
            metaEl.appendChild(tag);
        });
    }

    // Prompt comparison
    const compEl = document.getElementById('prompt-comparison');
    if (job.enhanced_prompt && state.lastGenerationParams) {
        compEl.style.display = 'grid';
        document.getElementById('original-prompt-text').textContent = state.lastGenerationParams.prompt;
        document.getElementById('enhanced-prompt-text').textContent = job.enhanced_prompt;
    } else {
        compEl.style.display = 'none';
    }

    document.getElementById('download-best-btn').dataset.url = result.best.url;

    // Build variation cards
    const allVariations = [
        { ...result.best, isBest: true, label: 'Variation 1' },
        ...result.alternatives.map((alt, i) => ({ ...alt, isBest: false, label: `Variation ${i + 2}` })),
    ];

    const container = document.getElementById('variations-area');
    container.innerHTML = '';

    if (result.failed_count > 0) {
        const warn = document.createElement('div');
        warn.className = 'variations-warning';
        warn.setAttribute('role', 'alert');
        warn.textContent = `${result.failed_count} of ${result.requested_variations} variations failed to generate. Only ${allVariations.length} variation${allVariations.length > 1 ? 's' : ''} available.`;
        container.appendChild(warn);
    }

    allVariations.forEach((v, i) => {
        const card = document.createElement('div');
        card.className = 'variation-card' + (v.isBest ? ' is-best' : '');

        const header = document.createElement('div');
        header.className = 'variation-card-header';

        const labelWrap = document.createElement('span');
        labelWrap.className = 'variation-label';
        labelWrap.appendChild(document.createTextNode(v.label));
        if (v.isBest) {
            const badge = document.createElement('span');
            badge.className = 'best-badge';
            badge.textContent = 'Best';
            labelWrap.appendChild(badge);
        }
        header.appendChild(labelWrap);

        const scoreCls = v.score >= 7 ? 'good' : v.score >= 5 ? 'mid' : 'low';
        const scoreSpan = document.createElement('span');
        scoreSpan.className = 'variation-score ' + scoreCls;
        scoreSpan.textContent = v.score + '/10';
        header.appendChild(scoreSpan);
        card.appendChild(header);

        if (v.reasoning) {
            const reasoning = document.createElement('p');
            reasoning.className = 'variation-reasoning';
            reasoning.textContent = v.reasoning;
            card.appendChild(reasoning);
        }

        if (v.url) card.appendChild(createMiniPlayer(v.url));

        const actions = document.createElement('div');
        actions.className = 'variation-actions';
        const dlBtn = document.createElement('button');
        dlBtn.className = 'btn-outline';
        dlBtn.textContent = 'Download';
        dlBtn.onclick = () => downloadAudio(v.url, `munoai-${v.isBest ? 'best' : 'variation-' + (i + 1)}.mp3`);
        actions.appendChild(dlBtn);
        card.appendChild(actions);

        container.appendChild(card);
    });
}

export function hideResults() {
    const comp = document.getElementById('prompt-comparison');
    if (comp) comp.style.display = 'none';
    const meta = document.getElementById('result-meta');
    if (meta) meta.innerHTML = '';
    const container = document.getElementById('variations-area');
    if (container) container.innerHTML = '';
    pauseAllAudio();
    state.resultShown = false;
    state.currentView = null;
    state.generationStartTime = null;
}

function createScoreGauge(score, max) {
    max = max || 10;
    const size = 48;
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

export function downloadAudio(url, filename) {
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

export function copyEnhancedPrompt() {
    const text = document.getElementById('enhanced-prompt-text').textContent;
    navigator.clipboard.writeText(text).then(() => {
        showToast('Prompt copied!', 'success');
    }).catch(() => {
        showToast('Failed to copy', 'error');
    });
}
