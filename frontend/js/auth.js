import state from './state.js';
import { resetGenerating, resumeActiveJob } from './generation.js';
import { loadHistory } from './history.js';

function hideSkeleton() {
    document.getElementById('loading-skeleton').style.display = 'none';
    document.getElementById('main-container').style.display = 'block';
}

function showSignedIn() {
    document.getElementById('sign-in').style.display = 'none';
    document.getElementById('user-info').style.display = 'flex';
    document.getElementById('user-name').textContent =
        state.clerkInstance.user?.primaryEmailAddress?.emailAddress ||
        state.clerkInstance.user?.firstName ||
        'User';
    document.getElementById('app').style.display = 'block';
    document.getElementById('app-tabs').style.display = 'block';

    if (!state.appInitialized) {
        state.appInitialized = true;
        loadHistory();
        resumeActiveJob();
    }
}

function showSignedOut() {
    state.appInitialized = false;
    if (state.currentPollInterval) {
        clearTimeout(state.currentPollInterval);
        state.currentPollInterval = null;
    }
    state.currentJobId = null;
    resetGenerating();
    localStorage.removeItem('munoai_active_job');
    document.getElementById('user-info').style.display = 'none';
    document.getElementById('app').style.display = 'none';
    document.getElementById('app-tabs').style.display = 'none';
    const signInEl = document.getElementById('sign-in');
    signInEl.style.display = 'block';
    if (!signInEl.querySelector('.sign-in-btn')) {
        const btn = document.createElement('button');
        btn.textContent = 'Sign In';
        btn.className = 'sign-in-btn';
        btn.onclick = () => state.clerkInstance.redirectToSignIn({ redirectUrl: window.location.href });
        signInEl.appendChild(btn);
    }
}

export async function handleSignOut() {
    await state.clerkInstance.signOut();
}

export async function initClerk() {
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
            script.src = 'https://cdn.jsdelivr.net/npm/@clerk/clerk-js@5/dist/clerk.browser.js';
            script.setAttribute('data-clerk-publishable-key', pk);
            script.crossOrigin = 'anonymous';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Failed to load Clerk JS'));
            document.head.appendChild(script);
        });

        state.clerkInstance = window.Clerk;
        if (!state.clerkInstance) {
            hideSkeleton();
            return;
        }
        await state.clerkInstance.load();

        hideSkeleton();

        if (state.clerkInstance.user) {
            showSignedIn();
        } else {
            showSignedOut();
        }

        state.clerkInstance.addListener(({ user }) => {
            if (user) showSignedIn();
            else showSignedOut();
        });
    } catch (err) {
        console.error('Failed to initialize Clerk:', err);
        hideSkeleton();
    }
}
