import { MINI_PLAY_SVG, MINI_PAUSE_SVG } from './constants.js';
import { showToast } from './ui.js';

export function pauseAllAudio() {
    document.querySelectorAll('.mini-player audio').forEach(a => {
        if (!a.paused) {
            a.pause();
            const btn = a.parentElement.querySelector('.mini-play-btn');
            if (btn) btn.innerHTML = MINI_PLAY_SVG;
        }
    });
}

export function formatTime(sec) {
    if (!sec || !isFinite(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ':' + String(s).padStart(2, '0');
}

export function createMiniPlayer(url) {
    const container = document.createElement('div');
    container.className = 'mini-player';

    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = url;

    const playBtn = document.createElement('button');
    playBtn.className = 'mini-play-btn';
    playBtn.setAttribute('aria-label', 'Play');
    playBtn.innerHTML = MINI_PLAY_SVG;

    const progressTrack = document.createElement('div');
    progressTrack.className = 'mini-progress-track';
    const progressFill = document.createElement('div');
    progressFill.className = 'mini-progress-fill';
    progressTrack.appendChild(progressFill);

    const timeDisplay = document.createElement('span');
    timeDisplay.className = 'mini-player-time';
    timeDisplay.textContent = '0:00';

    let audioFailed = false;

    playBtn.onclick = (e) => {
        e.stopPropagation();
        if (audioFailed) {
            showToast('Audio unavailable (link expired)', 'error');
            return;
        }
        document.querySelectorAll('.mini-player audio').forEach(a => {
            if (a !== audio && !a.paused) {
                a.pause();
                const btn = a.parentElement.querySelector('.mini-play-btn');
                if (btn) btn.innerHTML = MINI_PLAY_SVG;
            }
        });

        if (audio.paused) {
            audio.play().then(() => {
                playBtn.innerHTML = MINI_PAUSE_SVG;
            }).catch(() => {
                audioFailed = true;
                playBtn.innerHTML = MINI_PLAY_SVG;
                container.classList.add('mini-player-error');
                showToast('Audio unavailable (link may have expired)', 'error');
            });
        } else {
            audio.pause();
            playBtn.innerHTML = MINI_PLAY_SVG;
        }
    };

    progressTrack.onclick = (e) => {
        e.stopPropagation();
        const rect = progressTrack.getBoundingClientRect();
        const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        if (audio.duration && isFinite(audio.duration)) {
            audio.currentTime = percent * audio.duration;
        }
    };

    audio.ontimeupdate = () => {
        if (audio.duration && isFinite(audio.duration)) {
            const percent = (audio.currentTime / audio.duration) * 100;
            progressFill.style.width = percent + '%';
            timeDisplay.textContent = formatTime(audio.currentTime) + ' / ' + formatTime(audio.duration);
        }
    };

    audio.onended = () => {
        playBtn.innerHTML = MINI_PLAY_SVG;
        progressFill.style.width = '0%';
        timeDisplay.textContent = formatTime(audio.duration);
    };

    audio.onloadedmetadata = () => {
        timeDisplay.textContent = '0:00 / ' + formatTime(audio.duration);
    };

    audio.onerror = () => {
        audioFailed = true;
        container.classList.add('mini-player-error');
        timeDisplay.textContent = 'expired';
    };

    container.append(audio, playBtn, progressTrack, timeDisplay);
    return container;
}
