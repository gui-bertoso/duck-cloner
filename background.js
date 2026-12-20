importScripts(
    'core/core.js', 'core/assets.js', 'core/capture.js', 'core/queue.js', 'core/store.js',
    'core/guard.js', 'core/clickRules.js', 'core/explorer.js', 'core/probe.js', 'core/sitemap.js', 'engines/linkEngine.js', 'core/crawler.js', 'core/zipEngine.js', 'engines/privacyEngine.js', 'core/flowEngine.js'
);

console.log(`duckCloner ${CatClonerCore.version} initialized.`);

// The one capture being worked on in this service worker lifetime.
let running = null;

async function redactSetting() {
    const stored = await chrome.storage.local.get('duckClonerRedact');
    return stored.duckClonerRedact !== false;
}

const staysAwake = task => CatClonerCore.keepAlive(task, () => chrome.runtime.getPlatformInfo(() => {}));

// Recording captures the page as it is: scrolling it would disturb the user and trigger more captures.
const flowOptions = async () => ({ redact: await redactSetting(), lazy: false });

function notify(message) {
    chrome.runtime.sendMessage(message).catch(() => {});
}

// Claim the single slot before any await, so two clicks cannot start two captures.
async function claim(tabId, prepare, finishing = false) {
    if (running) throw new Error('A capture is already running.');
    running = { controller: new AbortController(), finishing };
    try {
        runJob(await prepare(), tabId);
    } catch (error) {
        running = null;
        throw error;
    }
}

const startJob = (tabId, options = {}) => claim(tabId, async () => {
    const tab = await chrome.tabs.get(tabId);
    const previous = await CatClonerStore.currentJob();
    if (previous) await CatClonerStore.deleteJob(previous.id);
    const clamp = (value, min, max, fallback) => {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
    };
    const job = {
        id: crypto.randomUUID(),
        startUrl: tab.url,
        title: tab.title,
        // null means no ceiling.
        pageLimit: options.wholeSite ? null : clamp(options.pageLimit, 1, 100, 6),
        maxDepth: options.wholeSite ? null : clamp(options.maxDepth, 0, 5, 1),
        redact: options.redact !== false,
        clickButtons: options.clickButtons === true,
        pageMap: {},
        state: 'running',
        createdAt: new Date().toISOString()
    };
    await CatClonerStore.saveJob(job);
    return job;
});

async function storedJob() {
    const job = await CatClonerStore.currentJob();
    if (!job) throw new Error('There is no capture to resume.');
    return job;
}

const resumeJob = tabId => claim(tabId, storedJob);

// Stop visiting pages and build the ZIP with what is already saved.
async function finishJob(tabId) {
    if (running) running.finishing = true;
    else await claim(tabId, storedJob, true);
}

async function runJob(job, tabId) {
    const slot = running;
    const { signal } = slot.controller;
    const onProgress = (text, progress) => {
        notify({ action: 'updateStatus', text, progress });
        updateCloneOverlay(tabId, text, progress).catch(() => {});
    };
    try {
        await showCloneOverlay(tabId).catch(() => {});
        job.state = 'running';
        await CatClonerStore.saveJob(job);
        await CatClonerGuard.apply();
        await staysAwake(CatClonerCrawler.run(job.id, tabId, {
            onProgress,
            signal,
            isCancelled: () => signal.aborted,
            isFinishing: () => slot.finishing,
            showOverlay: id => showCloneOverlay(id).catch(() => {}),
            hideOverlay: hideCloneOverlay
        }));
        if (signal.aborted) throw new Error('CLONE_CANCELLED');

        onProgress('Compressing clone...', 99);
        await CatClonerZipEngine.ensureDocument();
        const zip = await staysAwake(CatClonerZipEngine.send({ action: 'zipBuild', jobId: job.id }));
        for (const [index, url] of zip.blobUrls.entries()) {
            const filename = zip.blobUrls.length > 1 ? zip.filename.replace(/\.zip$/, `.part${index + 1}.zip`) : zip.filename;
            await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
        }
        await CatClonerStore.deleteJob(job.id);
        const done = zip.failures ? `Clone finished with ${zip.failures} missing resource(s).` : 'Clone complete!';
        onProgress(zip.blobUrls.length > 1 ? `${done} Extract every part into the same folder.` : done, 100);
    } catch (error) {
        // Keep what was captured so the user can resume. A discard already removed it.
        const current = await CatClonerStore.currentJob();
        if (current?.id === job.id) await CatClonerStore.saveJob({ ...current, state: 'paused' });
        if (signal.aborted) notify({ action: 'cloneCancelled' });
        else {
            console.error('Cloning failed:', error);
            notify({ action: 'cloneFailed', error: error instanceof Error ? error.message : String(error) });
        }
    } finally {
        await CatClonerGuard.clear().catch(() => {});
        await hideCloneOverlay(tabId);
        running = null;
    }
}

async function jobStatus() {
    const job = await CatClonerStore.currentJob();
    if (!job) return { job: null, done: 0, pending: 0, found: 0, running: false };
    const [done, items] = await Promise.all([CatClonerStore.countPages(job.id), CatClonerStore.listItems(job.id)]);
    return {
        job: { id: job.id, startUrl: job.startUrl, state: running ? 'running' : 'paused' },
        done,
        found: items.length,
        pending: items.filter(item => item.state === 'pending' || item.state === 'active').length,
        running: Boolean(running)
    };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const actions = {
        startClone: () => startJob(request.tabId, request.options),
        resumeClone: () => resumeJob(request.tabId),
        finishClone: () => finishJob(request.tabId),
        cancelClone: async () => { running?.controller.abort(); },
        discardClone: async () => {
            running?.controller.abort();
            const job = await CatClonerStore.currentJob();
            if (job) await CatClonerStore.deleteJob(job.id);
        },
        jobStatus
    };
    if (!Object.hasOwn(actions, request.action)) return;
    actions[request.action]()
        .then(result => sendResponse({ success: true, ...result }))
        .catch(error => sendResponse({ success: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!String(request.action || '').startsWith('flow')) return;
    (async () => {
        if (request.action === 'flowStart') {
            CatClonerFlowEngine.setCancelled(false);
            if (flowAutoCapturePromise) await flowAutoCapturePromise;
            await CatClonerFlowEngine.clear();
            await setFlowRecorderState({ active: true, tabId: request.tabId, lastFingerprint: null, startedAt: Date.now() });
            await installFlowAutoObserver(request.tabId);
            return { success: true, steps: [], recording: true };
        }
        if (request.action === 'flowStatus') {
            const steps = await CatClonerFlowEngine.list();
            const recorder = await getFlowRecorderState();
            return { success: true, recording: Boolean(recorder.active), steps: steps.map(({ id, order, title, url, createdAt }) => ({ id, order, title, url, createdAt })) };
        }
        if (request.action === 'flowCapture') {
            CatClonerFlowEngine.setCancelled(false);
            const step = await CatClonerFlowEngine.capture(request.tabId, await flowOptions());
            return { success: true, step: { id: step.id, order: step.order, title: step.title, url: step.url, createdAt: step.createdAt } };
        }
        if (request.action === 'flowAutoCandidate') {
            captureAutomaticFlowStep(sender.tab?.id, request.fingerprint).catch(() => {});
            return { success: true, queued: true };
        }
        if (request.action === 'flowDelete') {
            await CatClonerFlowEngine.remove(request.stepId);
            return { success: true };
        }
        if (request.action === 'flowReset') {
            await setFlowRecorderState({ active: false });
            CatClonerFlowEngine.setCancelled(true);
            if (flowAutoCapturePromise) await flowAutoCapturePromise.catch(() => {});
            await CatClonerFlowEngine.clear();
            return { success: true, steps: [], recording: false };
        }
        if (request.action === 'flowFinish') {
            await setFlowRecorderState({ active: false });
            if (flowAutoCapturePromise) await flowAutoCapturePromise;
            CatClonerFlowEngine.setCancelled(false);
            const result = await staysAwake(CatClonerFlowEngine.finish());
            return { success: true, ...result, recording: false };
        }
        throw new Error('Unknown flow action.');
    })().then(sendResponse).catch(error => sendResponse({ success: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
});

let flowAutoCapturePromise = null;

async function getFlowRecorderState() {
    const result = await chrome.storage.local.get('catClonerFlowRecorder');
    return result.catClonerFlowRecorder || { active: false };
}

async function setFlowRecorderState(patch) {
    const current = await getFlowRecorderState();
    const next = { ...current, ...patch };
    await chrome.storage.local.set({ catClonerFlowRecorder: next });
    return next;
}

async function installFlowAutoObserver(tabId) {
    if (!tabId) return;
    await chrome.scripting.executeScript({ target: { tabId }, func: () => {
        window.__catClonerFlowObserver?.disconnect();
        clearTimeout(window.__catClonerFlowTimer);
        let lastSent = '';
        const hash = value => {
            let number = 2166136261;
            for (let index = 0; index < value.length; index++) { number ^= value.charCodeAt(index); number = Math.imul(number, 16777619); }
            return (number >>> 0).toString(36);
        };
        const emitWhenStable = () => {
            clearTimeout(window.__catClonerFlowTimer);
            window.__catClonerFlowTimer = setTimeout(() => {
                const heading = document.querySelector('h1,h2,[role="heading"]')?.textContent?.trim() || '';
                const visibleText = document.body?.innerText?.replace(/\s+/g, ' ').trim().substring(0, 1200) || '';
                const fingerprint = hash(`${location.href.split('#')[0]}|${document.title}|${heading}|${visibleText}|${document.images?.length || 0}`);
                if (fingerprint === lastSent || visibleText.length < 40) return;
                lastSent = fingerprint;
                chrome.runtime.sendMessage({ action: 'flowAutoCandidate', fingerprint }).catch(() => {});
            }, 2200);
        };
        window.__catClonerFlowObserver = new MutationObserver(emitWhenStable);
        window.__catClonerFlowObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        emitWhenStable();
    }}).catch(() => {});
}

async function captureAutomaticFlowStep(tabId, fingerprint) {
    const recorder = await getFlowRecorderState();
    if (!recorder.active || recorder.tabId !== tabId || recorder.lastFingerprint === fingerprint) return;
    if (flowAutoCapturePromise) return flowAutoCapturePromise;
    flowAutoCapturePromise = (async () => {
        await setFlowRecorderState({ lastFingerprint: fingerprint });
        const step = await CatClonerFlowEngine.capture(tabId, await flowOptions());
        chrome.runtime.sendMessage({ action: 'flowStepCaptured', step: { id: step.id, order: step.order, title: step.title, url: step.url } }).catch(() => {});
    })().catch(async error => {
        await setFlowRecorderState({ lastFingerprint: null });
        console.warn('Automatic flow capture failed:', error);
    }).finally(() => { flowAutoCapturePromise = null; });
    return flowAutoCapturePromise;
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
    if (changeInfo.status !== 'complete') return;
    const recorder = await getFlowRecorderState().catch(() => ({ active: false }));
    if (recorder.active && recorder.tabId === tabId) await installFlowAutoObserver(tabId);
});

chrome.tabs.onRemoved.addListener(async tabId => {
    const recorder = await getFlowRecorderState().catch(() => ({ active: false }));
    if (recorder.active && recorder.tabId === tabId) await setFlowRecorderState({ active: false });
});

async function hideCloneOverlay(tabId) {
    await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
            window.__catClonerOverlayObserver?.disconnect();
            delete window.__catClonerOverlayObserver;
            document.getElementById("catcloner-working-overlay")?.remove();
        }
    }).catch(() => {});
}

async function showCloneOverlay(tabId) {
    await hideCloneOverlay(tabId);
    await chrome.scripting.executeScript({ target: { tabId }, func: () => {
        const host = document.createElement('div');
        host.id = 'catcloner-working-overlay';
        host.style.cssText = 'all:initial!important;position:fixed!important;right:18px!important;bottom:18px!important;z-index:2147483647!important;pointer-events:none!important';
        const shadow = host.attachShadow({ mode: 'open' });
        shadow.innerHTML = `<style>
            :host { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
            * { box-sizing: border-box; }
            .capture { width: min(330px, calc(100vw - 36px)); padding: 14px; border: 1px solid #2c3038; border-radius: 12px; background: #16181d; color: #eceef2; font-size: 12px; }
            .head, .stage { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
            .head { align-items: center; margin-bottom: 12px; }
            .brand { font-size: 13px; font-weight: 700; }
            .stage strong { font-size: 12px; line-height: 1.5; font-weight: 500; overflow-wrap: anywhere; }
            .percent { flex-shrink: 0; color: #9aa0ab; font-variant-numeric: tabular-nums; }
            .track { height: 4px; margin: 10px 0; background: #2c3038; }
            .bar { width: 0; height: 100%; background: #f5b942; }
            .hint { margin: 0; color: #9aa0ab; font-size: 11px; line-height: 1.5; }
            .cancel { pointer-events: auto; padding: 5px 8px; border: 1px solid #3a3f49; border-radius: 8px; background: transparent; color: #eceef2; font: inherit; cursor: pointer; }
            .cancel:hover { background: #23262d; }
            .cancel:focus-visible { outline: 2px solid #f5b942; outline-offset: 3px; }
            .cancel:disabled { opacity: .5; cursor: default; }
            @media (forced-colors: active) { .bar { background: Highlight; } }
        </style>
        <section class="capture" role="status" aria-live="polite">
            <div class="head"><span class="brand">duckCloner</span><button class="cancel" type="button">Pause</button></div>
            <div class="stage"><strong>Preparing capture…</strong><span class="percent">0%</span></div>
            <div class="track" role="progressbar" aria-label="Capture progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="bar"></div></div>
            <p class="hint">Keep this page open until the download starts.</p>
        </section>`;
        (document.body || document.documentElement).appendChild(host);
        shadow.querySelector('.cancel').addEventListener('click', () => {
            const button = shadow.querySelector('.cancel');
            button.disabled = true;
            button.textContent = 'Pausing…';
            chrome.runtime.sendMessage({ action: 'cancelClone' }).catch(() => {
                button.disabled = false;
                button.textContent = 'Retry pause';
            });
        });
    }});
}

async function updateCloneOverlay(tabId, text, progress) {
    await chrome.scripting.executeScript({ target: { tabId }, args: [text, progress], func: (message, value) => {
        const shadow = document.getElementById('catcloner-working-overlay')?.shadowRoot;
        if (!shadow) return;
        const safeProgress = Math.max(0, Math.min(100, Number(value) || 0));
        shadow.querySelector('.stage strong').textContent = message || 'Capturing page…';
        shadow.querySelector('.percent').textContent = `${Math.round(safeProgress)}%`;
        shadow.querySelector('.bar').style.width = `${safeProgress}%`;
        shadow.querySelector('.track').setAttribute('aria-valuenow', String(Math.round(safeProgress)));
    }}).catch(() => {});
}
