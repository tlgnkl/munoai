import state from './state.js';

export function showView(viewId) {
    if (state.currentView === viewId) return;
    state.currentView = viewId;

    document.querySelectorAll('.view').forEach(v => {
        if (v.id === viewId) {
            v.style.display = 'block';
            v.classList.add('view-enter');
            requestAnimationFrame(() => {
                requestAnimationFrame(() => v.classList.remove('view-enter'));
            });
        } else {
            v.style.display = 'none';
        }
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
}
