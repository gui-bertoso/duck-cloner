(function initializeExporter(global) {
    'use strict';

    const VOLUME_BYTES = 1024 ** 3;

    function planVolumes(entries, maxBytes) {
        const volumes = [];
        let size = 0;
        for (const entry of entries) {
            if (!volumes.length || size + entry.size > maxBytes) {
                volumes.push([]);
                size = 0;
            }
            volumes[volumes.length - 1].push(entry.path);
            size += entry.size;
        }
        return volumes;
    }

    // writeVolume receives the files of one ZIP and returns its address.
    async function build({ jobId }, writeVolume) {
        const store = global.CatClonerStore;
        const clean = global.CatClonerPrivacyEngine.sanitizeUrl;
        const job = await store.currentJob();
        if (!job || job.id !== jobId) throw new Error('This capture no longer exists.');
        const [pages, assets, items] = await Promise.all([store.listPages(jobId), store.listAssets(jobId), store.listItems(jobId)]);
        if (!pages.some(page => page.filename === 'index.html')) throw new Error('The first page was not captured.');

        const failures = assets.filter(asset => !asset.blob)
            .map(({ url, localPath, type, error }) => ({ url: clean(url), localPath, type, error }));
        const report = JSON.stringify({
            sourceUrl: clean(job.startUrl),
            createdAt: new Date().toISOString(),
            engineVersion: global.CatClonerCore.version,
            settings: { pageLimit: job.pageLimit, maxDepth: job.maxDepth, redact: job.redact },
            pages: pages.map(page => ({ url: clean(page.finalUrl), file: page.filename, diagnostics: page.diagnostics })),
            pageFailures: items.filter(item => item.state === 'failed').map(item => ({ url: clean(item.url), error: item.error })),
            notCaptured: items.filter(item => item.state === 'pending').map(item => clean(item.url)),
            assets: { discovered: assets.length, downloaded: assets.length - failures.length, failed: failures.length },
            failures
        }, null, 2);

        const html = pages
            .sort((a, b) => (b.filename === 'index.html') - (a.filename === 'index.html'))
            .map(page => ({ path: page.filename, data: global.CatClonerRewrite.rewriteLinks(page.html, job.pageMap) }));
        const entries = [
            ...html.slice(0, 1),
            { path: 'clone-report.json', data: report },
            ...html.slice(1),
            ...assets.filter(asset => asset.blob).map(asset => ({ path: asset.localPath, data: asset.blob }))
        ].map(entry => ({ ...entry, size: entry.data.size ?? entry.data.length }));
        const byPath = new Map(entries.map(entry => [entry.path, entry]));
        const blobUrls = [];
        // One archive at a time, so their memory does not add up.
        for (const volume of planVolumes(entries, VOLUME_BYTES)) {
            blobUrls.push(await writeVolume(volume.map(path => byPath.get(path))));
        }

        const folder = String(job.title || '').replace(/[^a-z0-9à-úãõç_\s-]/gi, '').trim().replace(/\s+/g, '_').toLowerCase().substring(0, 50) || 'site_cloned';
        return { blobUrls, filename: `duckCloner/${folder}.zip`, failures: failures.length };
    }

    global.CatClonerExporter = Object.freeze({ build, planVolumes });
})(globalThis);
