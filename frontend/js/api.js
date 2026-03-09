import state from './state.js';

export async function apiFetch(path, options = {}) {
    const token = await state.clerkInstance.session?.getToken();
    if (!token) {
        throw new Error('Not authenticated');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    let resp;
    try {
        resp = await fetch(path, {
            ...options,
            signal: controller.signal,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
                ...(options.headers || {}),
            },
        });
    } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') {
            throw Object.assign(new Error('Request timed out'), { status: 0 });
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
