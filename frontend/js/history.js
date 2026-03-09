import state from './state.js';
import { apiFetch } from './api.js';
import { showView } from './views.js';
import { showToast, setActiveInGroup, onModeChange, updateCharCounter } from './ui.js';
import { createMiniPlayer, pauseAllAudio } from './player.js';
import { downloadAudio, hideResults } from './results.js';

function formatDate(dateStr) {
    const d = new Date(dateStr.endsWith('Z') ? dateStr : dateStr + 'Z');
    const now = new Date();
    const diffMs = now - d;
    const diffMin = Math.floor(diffMs / 60000);
    const diffHr = Math.floor(diffMs / 3600000);
    const diffDay = Math.floor(diffMs / 86400000);

    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    if (diffDay < 7) return `${diffDay}d ago`;
    return d.toLocaleDateString();
}

function prefillFromHistory(item) {
    switchTab('create');
    hideResults();
    showView('view-input');

    document.getElementById('prompt').value = item.prompt;
    updateCharCounter();

    setActiveInGroup('mode-segments', item.music_mode || 'instrumental');
    onModeChange(item.music_mode || 'instrumental');

    if (item.lyrics) {
        const lyricsEl = document.getElementById('lyrics');
        if (lyricsEl) lyricsEl.value = item.lyrics;
    }

    if (item.genre) setActiveInGroup('genre-pills', item.genre);
    else setActiveInGroup('genre-pills', '');

    if (item.mood) setActiveInGroup('mood-pills', item.mood);
    else setActiveInGroup('mood-pills', '');

    if (item.duration) setActiveInGroup('duration-segments', String(item.duration));

    document.getElementById('prompt').focus();
}

export async function loadHistory() {
    try {
        const items = await apiFetch('/api/history');

        const hash = JSON.stringify(items.map(i => `${i.prompt}|${i.status}|${i.score}|${i.created_at}|${i.result_url || ''}|${i.music_mode || ''}|${i.enhanced_prompt || ''}|${i.reasoning || ''}|${(i.alternatives || []).length}|${i.error || ''}`));
        if (hash === state.lastHistoryHash) return;
        state.lastHistoryHash = hash;

        const container = document.getElementById('tracks-list');
        const emptyState = document.getElementById('tracks-empty');
        const badge = document.getElementById('tracks-badge');
        const countEl = document.getElementById('tracks-count');
        const suggestions = document.getElementById('suggestions');

        if (!items.length) {
            container.innerHTML = '';
            if (emptyState) emptyState.style.display = 'block';
            if (badge) badge.textContent = '';
            if (countEl) countEl.textContent = '';
            if (suggestions) suggestions.style.display = 'block';
            return;
        }

        if (emptyState) emptyState.style.display = 'none';
        if (badge) badge.textContent = String(items.length);
        if (countEl) countEl.textContent = `${items.length} track${items.length !== 1 ? 's' : ''}`;
        if (suggestions) suggestions.style.display = 'none';

        container.innerHTML = '';

        items.forEach((item) => {
            const card = document.createElement('div');
            card.className = 'track-card';

            const top = document.createElement('div');
            top.className = 'tc-top';

            const prompt = document.createElement('div');
            prompt.className = 'tc-prompt';
            prompt.textContent = item.prompt;
            top.appendChild(prompt);

            if (item.score != null) {
                const scoreBadge = document.createElement('span');
                const cls = item.score >= 7 ? 'good' : item.score >= 5 ? 'mid' : 'low';
                scoreBadge.className = 'tc-score ' + cls;
                scoreBadge.textContent = item.score + '/10';
                top.appendChild(scoreBadge);
            }

            const meta = document.createElement('div');
            meta.className = 'tc-meta';

            const statusEl = document.createElement('span');
            statusEl.className = 'tc-status';
            const dot = document.createElement('span');
            const statusClass = item.status === 'complete' ? 'complete' : item.status === 'failed' ? 'failed' : 'pending';
            dot.className = 'tc-status-dot ' + statusClass;
            statusEl.appendChild(dot);
            const statusLabel = item.status === 'complete' ? 'Complete' : item.status === 'failed' ? 'Failed' : 'Processing';
            statusEl.appendChild(document.createTextNode(statusLabel));
            meta.appendChild(statusEl);

            meta.appendChild(document.createTextNode(' \u00b7 ' + formatDate(item.created_at)));

            const tags = [];
            if (item.music_mode === 'vocals') tags.push('Vocals');
            if (item.duration) tags.push(item.duration + 's');
            if (item.genre) tags.push(item.genre);
            if (item.mood) tags.push(item.mood);
            if (tags.length) meta.appendChild(document.createTextNode(' \u00b7 ' + tags.join(', ')));

            card.append(top, meta);

            const hasContent = item.result_url || item.error || item.enhanced_prompt;
            if (hasContent) {
                card.setAttribute('data-clickable', '');

                const expanded = document.createElement('div');
                expanded.className = 'tc-expanded';

                if (item.result_url) {
                    const section = document.createElement('div');
                    section.className = 'tc-section';
                    section.appendChild(createMiniPlayer(item.result_url));
                    expanded.appendChild(section);
                }

                if (item.reasoning) {
                    const section = document.createElement('div');
                    section.className = 'tc-section';
                    const label = document.createElement('div');
                    label.className = 'tc-section-label';
                    label.textContent = 'Why this score';
                    const text = document.createElement('p');
                    text.className = 'tc-reasoning';
                    text.textContent = item.reasoning;
                    section.append(label, text);
                    expanded.appendChild(section);
                }

                if (item.enhanced_prompt) {
                    const section = document.createElement('div');
                    section.className = 'tc-section';
                    const label = document.createElement('div');
                    label.className = 'tc-section-label';
                    label.textContent = 'Enhanced prompt';
                    const text = document.createElement('p');
                    text.className = 'tc-enhanced-prompt';
                    text.textContent = item.enhanced_prompt;
                    section.append(label, text);
                    expanded.appendChild(section);
                }

                if (item.alternatives && item.alternatives.length > 0) {
                    const altsTitle = document.createElement('div');
                    altsTitle.className = 'tc-alts-title';
                    altsTitle.textContent = `Other variations (${item.alternatives.length})`;
                    expanded.appendChild(altsTitle);

                    item.alternatives.forEach((alt, i) => {
                        const altCard = document.createElement('div');
                        altCard.className = 'tc-alt-card';

                        const altHeader = document.createElement('div');
                        altHeader.className = 'tc-alt-header';
                        const altLabel = document.createElement('span');
                        altLabel.textContent = `Variation ${i + 2}`;
                        const scoreCls = alt.score >= 7 ? 'good' : alt.score >= 5 ? 'mid' : 'low';
                        const altScore = document.createElement('span');
                        altScore.className = 'variation-score ' + scoreCls;
                        altScore.textContent = alt.score + '/10';
                        altHeader.append(altLabel, altScore);
                        altCard.appendChild(altHeader);

                        if (alt.reasoning) {
                            const altReasoning = document.createElement('p');
                            altReasoning.className = 'tc-alt-reasoning';
                            altReasoning.textContent = alt.reasoning;
                            altCard.appendChild(altReasoning);
                        }

                        if (alt.url) {
                            altCard.appendChild(createMiniPlayer(alt.url));
                            const altDl = document.createElement('button');
                            altDl.className = 'btn-outline btn-sm';
                            altDl.textContent = 'Download';
                            altDl.onclick = (e) => { e.stopPropagation(); downloadAudio(alt.url, `munoai-variation-${i + 2}.mp3`); };
                            altCard.appendChild(altDl);
                        }
                        expanded.appendChild(altCard);
                    });
                }

                if (item.error) {
                    const section = document.createElement('div');
                    section.className = 'tc-section';
                    const label = document.createElement('div');
                    label.className = 'tc-section-label';
                    label.textContent = 'Error';
                    const text = document.createElement('p');
                    text.className = 'tc-error';
                    text.textContent = item.error;
                    section.append(label, text);
                    expanded.appendChild(section);
                }

                const actions = document.createElement('div');
                actions.className = 'tc-actions';

                if (item.result_url) {
                    const dlBtn = document.createElement('button');
                    dlBtn.className = 'btn-outline';
                    dlBtn.textContent = 'Download';
                    dlBtn.onclick = (e) => { e.stopPropagation(); downloadAudio(item.result_url, 'munoai-track.mp3'); };
                    actions.appendChild(dlBtn);
                }

                const againBtn = document.createElement('button');
                againBtn.className = 'btn-ghost';
                againBtn.textContent = 'Generate Again';
                againBtn.onclick = (e) => { e.stopPropagation(); prefillFromHistory(item); };
                actions.appendChild(againBtn);

                expanded.appendChild(actions);
                card.appendChild(expanded);
                card.onclick = () => card.classList.toggle('expanded');
            }

            container.appendChild(card);
        });
    } catch (err) {
        console.error('Failed to load history:', err);
    }
}

export function switchTab(tab) {
    if (tab === state.activeTab) return;
    pauseAllAudio();
    state.activeTab = tab;

    document.querySelectorAll('.app-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.tab === tab);
    });

    document.getElementById('tab-create').style.display = tab === 'create' ? 'block' : 'none';
    document.getElementById('tab-tracks').style.display = tab === 'tracks' ? 'block' : 'none';

    if (tab === 'tracks') loadHistory();
}
