(function initializeFlowEngine(global) {
    'use strict';
    const DB_NAME = 'catClonerFlow';
    const STORE = 'steps';
    let cancelled = false;
    const activeControllers = new Set();

    function openDb() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async function transaction(mode, operation) {
        const db = await openDb();
        try {
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE, mode);
                const request = operation(tx.objectStore(STORE));
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        } finally { db.close(); }
    }

    const list = () => transaction('readonly', store => store.getAll());
    const clear = () => transaction('readwrite', store => store.clear());
    const remove = async id => {
        await transaction('readwrite', store => store.delete(Number(id)));
        const remaining = (await list()).sort((a, b) => a.order - b.order);
        for (let index = 0; index < remaining.length; index++) {
            remaining[index].order = index + 1;
            await transaction('readwrite', store => store.put(remaining[index]));
        }
    };
    const setCancelled = value => {
        cancelled = Boolean(value);
        if (cancelled) activeControllers.forEach(controller => controller.abort());
    };
    const assertActive = () => { if (cancelled) throw new Error('FLOW_CANCELLED'); };

    async function capture(tabId, options) {
        assertActive();
        await chrome.scripting.executeScript({ target: { tabId }, files: [...CatClonerCapture.FILES] });
        const [result] = await chrome.scripting.executeScript({
            target: { tabId },
            args: [options],
            func: captureOptions => CatClonerCapture.capturePage(captureOptions)
        });
        if (!result?.result) throw new Error('Could not capture this step.');
        assertActive();
        const steps = await list();
        const step = { ...result.result, order: steps.length + 1 };
        step.id = await transaction('readwrite', store => store.add(step));
        return step;
    }

    function localFile(index) {
        return index === 0 ? 'index.html' : `step_${String(index + 1).padStart(2, '0')}.html`;
    }

    function escapeRegExp(value) {
        return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function addNavigation(html, index, steps) {
        const total = steps.length;
        const previous = index > 0 ? (index === 1 ? 'index.html' : `step_${String(index).padStart(2, '0')}.html`) : null;
        const next = index < total - 1 ? `step_${String(index + 2).padStart(2, '0')}.html` : null;
        let rewritten = html;
        steps.forEach((step, stepIndex) => {
            const normalized = String(step.url || '').split('#')[0];
            if (!normalized) return;
            rewritten = rewritten.replace(new RegExp(`href=(['"])${escapeRegExp(normalized)}(?:#[^'"]*)?\\1`, 'gi'), `href="${localFile(stepIndex)}"`);
        });
        const interactionScript = `<script id="catcloner-safe-interactions">(()=>{
          const next=${JSON.stringify(next)},previous=${JSON.stringify(previous)},isCatalog=${index === 0},isProduct=${index === 1},templateTitle=${JSON.stringify(steps[1]?.productTitle || '')};
          const query=location.search||''; const withQuery=file=>file?(file+query):null;
          const clean=value=>(value||'').trim(); const normalized=value=>clean(value).toLowerCase();
          const forward=/continuar|avançar|próximo|proximo|finalizar|concluir|comprar|ir para|seguir|next|continue|finish|checkout/;
          const backward=/voltar|anterior|retornar|back|previous/; const productRoute=value=>{const route=(value||'').toLowerCase();return ['produto','product','/item/','/p/','/up/','-i.'].some(part=>route.includes(part))||/mlb[-_]?[0-9]+/i.test(route)};
          const selection=new URLSearchParams(location.search);
          const selected={title:selection.get('cc_title')||'',price:selection.get('cc_price')||'',image:selection.get('cc_image')||''};
          if(!isCatalog&&selected.title){
            if(templateTitle){const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);nodes.forEach(node=>{if(node.parentElement?.closest('script,style'))return;if((node.nodeValue||'').includes(templateTitle))node.nodeValue=node.nodeValue.replaceAll(templateTitle,selected.title)})}
            const titleTargets=isProduct?document.querySelectorAll('h1,[itemprop="name"]'):document.querySelectorAll('[class*="item" i] [class*="title" i],[class*="product" i] [class*="title" i]');
            if(titleTargets[0])titleTargets[0].textContent=selected.title;
            const priceTarget=document.querySelector('[itemprop="price"],[class*="price" i]'); if(priceTarget&&selected.price)priceTarget.textContent=selected.price;
            const imageTarget=document.querySelector('main [class*="gallery" i] img,main [class*="product" i] img,[class*="item" i] img'); if(imageTarget&&selected.image){imageTarget.src=selected.image;imageTarget.removeAttribute('srcset')}
          }
          document.addEventListener('submit',event=>{event.preventDefault();if(next)location.href=withQuery(next)});
          document.addEventListener('click',event=>{
            const anchor=event.target.closest('a[href]');
            if(isCatalog&&anchor&&productRoute(anchor.href)){
              const card=anchor.closest('article,li,[class*="card" i],[class*="item" i],[class*="product" i]')||anchor.parentElement;
              const title=clean(card?.querySelector('h2,h3,[class*="title" i]')?.textContent||anchor.getAttribute('title')||anchor.textContent);
              const price=clean(card?.querySelector('[class*="price" i]')?.textContent);
              const image=card?.querySelector('img')?.getAttribute('src')||'';
              if(title&&next){event.preventDefault();const params=new URLSearchParams({cc_title:title.substring(0,180),cc_price:price.substring(0,60),cc_image:image});location.href=next+'?'+params.toString();return}
            }
            const target=event.target.closest('button,[role="button"],[aria-controls]');
            if(!target)return; const controlled=target.getAttribute('aria-controls');
            if(controlled){const panel=document.getElementById(controlled);if(panel){const expanded=target.getAttribute('aria-expanded')==='true';target.setAttribute('aria-expanded',String(!expanded));panel.hidden=expanded;if(target.getAttribute('role')==='tab'){document.querySelectorAll('[role="tab"]').forEach(tab=>tab.setAttribute('aria-selected','false'));target.setAttribute('aria-selected','true')}return}}
            const label=normalized(target.innerText||target.getAttribute('aria-label')); if(backward.test(label)&&previous)location.href=withQuery(previous);else if(forward.test(label)&&next)location.href=withQuery(next)
          });
          document.querySelectorAll('input,textarea,select').forEach(field=>{field.removeAttribute('disabled');field.removeAttribute('readonly')});
        })();<\/script>`;
        const additions = interactionScript;
        return rewritten.includes('</body>') ? rewritten.replace('</body>', `${additions}</body>`) : `${rewritten}${additions}`;
    }

    async function finish() {
        assertActive();
        const steps = (await list()).sort((a, b) => a.order - b.order);
        if (!steps.length) throw new Error('Capture at least one step before finishing.');
        await CatClonerZipEngine.ensureDocument();
        await CatClonerZipEngine.send({ action: 'zipStart' });
        for (let index = 0; index < steps.length; index++) {
            assertActive();
            const filename = index === 0 ? 'index.html' : `step_${String(index + 1).padStart(2, '0')}.html`;
            await CatClonerZipEngine.send({ action: 'zipAddFile', path: filename, data: addNavigation(steps[index].html, index, steps) });
        }
        const assets = new Map();
        steps.flatMap(step => step.assets || []).forEach(asset => assets.set(asset.originalUrl, asset));
        const failures = [];

        const register = (url, type) => {
            if (!assets.has(url)) assets.set(url, CatClonerAssets.localPathFor(url, type));
            return assets.get(url);
        };
        const controller = new AbortController();
        activeControllers.add(controller);
        try {
            // The map grows while stylesheets are read; the iteration picks the new entries up.
            for (const asset of assets.values()) {
                assertActive();
                try {
                    const { blob } = await CatClonerAssets.fetchAsset(asset, controller.signal);
                    const file = asset.type === 'css'
                        ? { data: CatClonerAssets.rewriteCss(await blob.text(), asset.originalUrl, register) }
                        : { data: await CatClonerZipEngine.blobToBase64(blob), base64: true };
                    await CatClonerZipEngine.send({ action: 'zipAddFile', path: asset.localPath, ...file });
                } catch (error) { failures.push({ url: asset.originalUrl, error: error instanceof Error ? error.message : String(error) }); }
            }
        } finally { activeControllers.delete(controller); }
        assertActive();
        await CatClonerZipEngine.send({ action: 'zipAddFile', path: 'flow-report.json', data: JSON.stringify({ engineVersion: CatClonerCore.version, steps: steps.map(({ title, url, order }) => ({ title, url: CatClonerPrivacyEngine.sanitizeUrl(url), order })), assets: assets.size, failures: failures.map(failure => ({ ...failure, url: CatClonerPrivacyEngine.sanitizeUrl(failure.url) })) }, null, 2) });
        const result = await CatClonerZipEngine.send({ action: 'zipFinalize', filename: 'duckCloner/visual-flow.zip' });
        if (!result.blobUrl) throw new Error('The compression engine did not return the flow.');
        await chrome.downloads.download({ url: result.blobUrl, filename: 'duckCloner/visual-flow.zip', conflictAction: 'uniquify', saveAs: false });
        return { steps: steps.length, failures: failures.length };
    }

    global.CatClonerFlowEngine = Object.freeze({ clear, list, remove, capture, finish, setCancelled });
})(globalThis);
