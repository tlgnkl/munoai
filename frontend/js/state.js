function loadLastParams() {
    try {
        return JSON.parse(localStorage.getItem('munoai_last_params'));
    } catch {
        return null;
    }
}

const state = {
    clerkInstance: null,
    appInitialized: false,
    currentView: null,
    isGenerating: false,
    lastGenerationParams: loadLastParams(),
    currentPollInterval: null,
    pollStartTime: null,
    pollRetryCount: 0,
    currentPollDelay: 1000,
    currentJobId: null,
    costDebounceTimer: null,
    elapsedInterval: null,
    currentPipelineStep: null,
    resultShown: false,
    lastHistoryHash: '',
    activeTab: 'create',
    generationStartTime: null,
    previouslyFocused: null,
};

export default state;
