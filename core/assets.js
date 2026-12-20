(function initializeAssets(global) {
    'use strict';

    const FOLDERS = { css: 'css', image: 'images', font: 'fonts', video: 'videos', file: 'files', misc: 'misc' };
    const FALLBACK_EXTENSIONS = { css: 'css', image: 'png', font: 'woff2', video: 'mp4', file: 'bin', misc: 'bin' };

    function localPathFor(absoluteUrl, type, name) {
        const kind = FOLDERS[type] ? type : 'misc';
        const lastSegment = name || new URL(absoluteUrl).pathname.split('/').pop() || 'asset';
        const originalExtension = /\.([a-z0-9]{1,8})$/i.exec(lastSegment)?.[1].toLowerCase();
        const extension = kind === 'css' ? 'css' : (originalExtension || FALLBACK_EXTENSIONS[kind]);
        const base = lastSegment.replace(/[^a-z0-9._-]/gi, '_').substring(0, 32);
        const suffix = `.${extension}`;
        const filename = `${global.CatClonerCore.stableHash(absoluteUrl)}_${base}${base.toLowerCase().endsWith(suffix) ? '' : suffix}`;
        const subfolder = FOLDERS[kind];
        return { originalUrl: absoluteUrl, type: kind, subfolder, filename, localPath: `assets/${subfolder}/${filename}` };
    }

    function createRegistry(baseUrl) {
        const assets = new Map();
        function register(url, type) {
            if (!url || /^(?:data:|blob:|#)/i.test(url)) return null;
            try {
                const absolute = new URL(url, baseUrl);
                if (!/^https?:$/.test(absolute.protocol)) return null;
                if (!assets.has(absolute.href)) assets.set(absolute.href, localPathFor(absolute.href, type));
                return assets.get(absolute.href).localPath;
            } catch (_) { return null; }
        }
        return { register, list: () => Array.from(assets.values()) };
    }

    // Stylesheets are stored in assets/css/, so every reference climbs one level.
    function rewriteCss(css, cssUrl, register) {
        const point = (value, type) => {
            if (/^(?:data:|blob:|#)/i.test(value)) return null;
            try {
                const asset = register(new URL(value, cssUrl).href, type);
                return `../${asset.subfolder}/${asset.filename}`;
            } catch (_) { return null; }
        };
        const pattern = /@import\s+(?:url\(\s*)?(['"]?)([^'"()\s;]+)\1\s*\)?([^;]*);|url\(\s*(['"]?)([^'")]+?)\4\s*\)/g;
        return css.replace(pattern, (match, importQuote, importUrl, media, quote, url) => {
            if (importUrl) {
                const path = point(importUrl, 'css');
                return path ? `@import url("${path}")${media};` : match;
            }
            const path = point(url, /\.(?:woff2?|ttf|otf|eot)(?:[?#]|$)/i.test(url) ? 'font' : 'image');
            return path ? `url("${path}")` : match;
        });
    }

    // Larger files cannot be packed into a ZIP in memory.
    const MAX_BYTES = 500 * 1024 ** 2;

    async function fetchAsset(asset, signal) {
        let lastError;
        for (let attempt = 0; attempt < 3; attempt++) {
            const controller = new AbortController();
            const abort = () => controller.abort();
            signal?.addEventListener('abort', abort);
            // Attachments and videos can be large; the limit covers the whole body.
            const patience = asset.type === 'file' || asset.type === 'video' ? 300000 : 15000;
            const timeout = setTimeout(abort, patience + attempt * 5000);
            try {
                if (signal?.aborted) throw new Error('Download canceled');
                const response = await fetch(asset.originalUrl, {
                    signal: controller.signal,
                    credentials: attempt === 1 ? 'omit' : 'include',
                    cache: attempt === 2 ? 'reload' : 'default',
                    redirect: 'follow'
                });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const length = Number(response.headers.get('content-length'));
                if (length > MAX_BYTES) {
                    controller.abort();
                    throw Object.assign(new Error(`File too large to save (${Math.round(length / 1024 ** 2)} MB)`), { permanent: true });
                }
                const contentType = response.headers.get('content-type') || '';
                if (asset.type === 'css' && /text\/html/i.test(contentType)) throw new Error('Server returned HTML instead of CSS');
                return { blob: await response.blob(), contentType, finalUrl: response.url };
            } catch (error) {
                lastError = error;
                if (signal?.aborted || error.permanent) break;
                if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
            } finally {
                clearTimeout(timeout);
                signal?.removeEventListener('abort', abort);
            }
        }
        throw lastError;
    }

    global.CatClonerAssets = Object.freeze({ localPathFor, createRegistry, rewriteCss, fetchAsset });
})(globalThis);
