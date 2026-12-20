(function initializeStore(global) {
    'use strict';

    const PARTS = ['queue', 'pages', 'assets'];

    function openDb() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open('duckCloner', 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('jobs', { keyPath: 'id' });
                PARTS.forEach(name => request.result.createObjectStore(name, { keyPath: ['jobId', 'url'] }));
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async function transaction(names, mode, operation) {
        const db = await openDb();
        try {
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(names, mode);
                const request = operation(tx);
                tx.oncomplete = () => resolve(request?.result);
                tx.onabort = tx.onerror = () => reject(tx.error);
            });
        } finally { db.close(); }
    }

    const ofJob = jobId => IDBKeyRange.bound([jobId], [jobId, []]);
    const list = (name, jobId) => transaction(name, 'readonly', tx => tx.objectStore(name).getAll(ofJob(jobId)));
    const put = (name, jobId, records) => transaction(name, 'readwrite', tx => {
        records.forEach(record => tx.objectStore(name).put({ ...record, jobId }));
    });

    const saveJob = job => transaction('jobs', 'readwrite', tx => { tx.objectStore('jobs').put(job); });
    // Only one job exists at a time.
    const currentJob = async () => (await transaction('jobs', 'readonly', tx => tx.objectStore('jobs').getAll()))[0] || null;
    const deleteJob = jobId => transaction(['jobs', ...PARTS], 'readwrite', tx => {
        tx.objectStore('jobs').delete(jobId);
        PARTS.forEach(name => tx.objectStore(name).delete(ofJob(jobId)));
    });

    global.CatClonerStore = Object.freeze({
        saveJob,
        currentJob,
        deleteJob,
        saveItems: (jobId, items) => put('queue', jobId, items),
        listItems: async jobId => (await list('queue', jobId)).sort((a, b) => a.order - b.order),
        savePage: (jobId, page) => put('pages', jobId, [page]),
        // Everything about the pages except their HTML, read one at a time.
        pageIndex: async jobId => {
            const index = [];
            await transaction('pages', 'readonly', tx => {
                tx.objectStore('pages').openCursor(ofJob(jobId)).onsuccess = event => {
                    const cursor = event.target.result;
                    if (!cursor) return;
                    const { html, ...meta } = cursor.value;
                    index.push({ ...meta, size: html.length });
                    cursor.continue();
                };
            });
            return index;
        },
        getPage: (jobId, url) => transaction('pages', 'readonly', tx => tx.objectStore('pages').get([jobId, url])),
        countPages: jobId => transaction('pages', 'readonly', tx => tx.objectStore('pages').count(ofJob(jobId))),
        saveAsset: (jobId, record) => put('assets', jobId, [record]),
        listAssets: jobId => list('assets', jobId)
    });
})(globalThis);
