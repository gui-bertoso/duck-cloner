(function initializeExporter(global) {
    'use strict';

    async function build(zip, { jobId }) {
        const store = global.CatClonerStore;
        const clean = global.CatClonerPrivacyEngine.sanitizeUrl;
        const job = await store.currentJob();
        if (!job || job.id !== jobId) throw new Error('This capture no longer exists.');
        const [pages, assets, items] = await Promise.all([store.listPages(jobId), store.listAssets(jobId), store.listItems(jobId)]);
        if (!pages.some(page => page.filename === 'index.html')) throw new Error('The first page was not captured.');

        pages.forEach(page => zip.file(page.filename, global.CatClonerRewrite.rewriteLinks(page.html, job.pageMap)));
        assets.filter(asset => asset.blob).forEach(asset => zip.file(asset.localPath, asset.blob));

        const failures = assets.filter(asset => !asset.blob)
            .map(({ url, localPath, type, error }) => ({ url: clean(url), localPath, type, error }));
        zip.file('clone-report.json', JSON.stringify({
            sourceUrl: clean(job.startUrl),
            createdAt: new Date().toISOString(),
            engineVersion: global.CatClonerCore.version,
            settings: { pageLimit: job.pageLimit, maxDepth: job.maxDepth, redact: job.redact },
            pages: pages.map(page => ({ url: clean(page.finalUrl), file: page.filename, diagnostics: page.diagnostics })),
            pageFailures: items.filter(item => item.state === 'failed').map(item => ({ url: clean(item.url), error: item.error })),
            notCaptured: items.filter(item => item.state === 'pending').map(item => clean(item.url)),
            assets: { discovered: assets.length, downloaded: assets.length - failures.length, failed: failures.length },
            failures
        }, null, 2));

        const folder = String(job.title || '').replace(/[^a-z0-9à-úãõç_\s-]/gi, '').trim().replace(/\s+/g, '_').toLowerCase().substring(0, 50) || 'site_cloned';
        return { filename: `duckCloner/${folder}.zip`, failures: failures.length };
    }

    global.CatClonerExporter = Object.freeze({ build });
})(globalThis);
