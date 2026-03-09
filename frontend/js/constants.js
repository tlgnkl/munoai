export const MINI_PLAY_SVG = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><path d="M4 2.5v13l11-6.5z"/></svg>';
export const MINI_PAUSE_SVG = '<svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor"><rect x="4" y="3" width="3.5" height="12" rx="1"/><rect x="10.5" y="3" width="3.5" height="12" rx="1"/></svg>';

export const STEP_ORDER = ['enhance', 'generate', 'evaluate'];

export const STATUS_TO_STEP = {
    pending: 'enhance',
    enhancing_prompt: 'enhance',
    generating: 'generate',
    evaluating: 'evaluate',
    complete: null,
    failed: null,
};

export const MAX_POLL_RETRIES = 3;
export const MAX_POLL_DURATION = 660000; // 11 minutes (MiniMax cold start can take 5+ min)
