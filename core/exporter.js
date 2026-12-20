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
        const [pages, assets, items] = await Promise.all([store.pageIndex(jobId), store.listAssets(jobId), store.listItems(jobId)]);
        if (!pages.some(page => page.filename === 'index.html')) throw new Error('The first page was not captured.');

        const failures = assets.filter(asset => !asset.blob)
            .map(({ url, localPath, type, error }) => ({ url: clean(url), localPath, type, error }));
        const report = JSON.stringify({
            sourceUrl: clean(job.startUrl),
            createdAt: new Date().toISOString(),
            engineVersion: global.CatClonerCore.version,
            settings: { pageLimit: job.pageLimit, maxDepth: job.maxDepth, redact: job.redact },
            pages: pages.map(page => ({ url: clean(page.finalUrl), file: page.filename, diagnostics: page.diagnostics, skippedButtons: page.skippedButtons })),
            pageFailures: items.filter(item => item.state === 'failed').map(item => ({ url: clean(item.url), error: item.error })),
            notCaptured: items.filter(item => item.state === 'pending').map(item => clean(item.url)),
            assets: { discovered: assets.length, downloaded: assets.length - failures.length, failed: failures.length },
            failures
        }, null, 2);

        const html = pages
            .sort((a, b) => (b.filename === 'index.html') - (a.filename === 'index.html'))
            .map(page => ({
                path: page.filename,
                size: page.size,
                load: async () => {
                    let saved = global.CatClonerRewrite.rewriteLinks((await store.getPage(jobId, page.url)).html, job.pageMap);
                    if (page.filename === 'index.html') {
                        const link = '<a href="_indice.html" style="position:fixed;right:12px;bottom:12px;z-index:2147483646;padding:8px 12px;border-radius:8px;background:#101215;color:#f5b942;font:600 13px system-ui,sans-serif;text-decoration:none">Index</a>';
                        saved = saved.includes('</body>') ? saved.replace('</body>', () => `${link}</body>`) : saved + link;
                    }
                    if (!/ data-dc-(?:go|show)="/.test(saved)) return saved;
                    const tag = '<script src="duck-runtime.js"></script>';
                    return saved.includes('</body>') ? saved.replace('</body>', () => `${tag}</body>`) : saved + tag;
                }
            }));
        const ready = (path, data) => ({ path, size: data.size ?? data.length, load: async () => data });
        const runtime = await (await fetch('core/offlineRuntime.js')).text();
        const listed = [
            ...pages.map(page => ({ file: page.filename, title: page.title || page.filename, text: page.text || '', kind: 'page' })),
            ...assets.filter(asset => asset.blob && asset.type === 'file')
                .map(asset => ({ file: asset.localPath, title: asset.localPath.split('/').pop().replace(/^[a-z0-9]+_/, ''), text: '', kind: 'file' }))
        ];
        const entries = [
            ...html.slice(0, 1),
            ready('_indice.html', global.CatClonerIndexPage.build(listed)),
            ready('duck-runtime.js', runtime),
            ready('clone-report.json', report),
            ...html.slice(1),
            ...assets.filter(asset => asset.blob).map(asset => ready(asset.localPath, asset.blob))
        ];
        const byPath = new Map(entries.map(entry => [entry.path, entry]));
        const blobUrls = [];
        // Pages are read only for the part being written.
        for (const volume of planVolumes(entries, VOLUME_BYTES)) {
            const files = [];
            for (const path of volume) files.push({ path, data: await byPath.get(path).load() });
            blobUrls.push(await writeVolume(files));
        }

        const folder = String(job.title || '').replace(/[^a-z0-9à-úãõç_\s-]/gi, '').trim().replace(/\s+/g, '_').toLowerCase().substring(0, 50) || 'site_cloned';
        return { blobUrls, filename: `duckCloner/${folder}.zip`, failures: failures.length };
    }

    global.CatClonerExporter = Object.freeze({ build, planVolumes });
})(globalThis);
