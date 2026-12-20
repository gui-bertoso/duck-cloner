(function initializeGuard(global) {
    'use strict';

    const WORDS = ['logout', 'log-out', 'log_out', 'logoff', 'signout', 'sign-out', 'sign_out', 'delete', 'destroy', 'unsubscribe',
        'deactivate', 'excluir', 'apagar'];
    const PARAMS = ['action', 'do', 'acao', 'mode', 'task', 'op', 'cmd'];
    // Plain URL filters ("^" is a separator or the end): a single regular expression is over Chrome's limit.
    const FILTERS = [
        '/wp-login.php',
        'task=user.logout^',
        ...WORDS.flatMap(word => [`/${word}^`, `/${word}.`]),
        ...PARAMS.flatMap(name => [...WORDS, 'trash', 'spam'].flatMap(word => [`?${name}=${word}^`, `&${name}=${word}^`]))
    ];
    const TYPES = ['main_frame', 'sub_frame', 'xmlhttprequest', 'other'];
    const tabs = new Set([-1]);

    // Block destructive addresses for the extension's own requests and for the tabs it opens.
    const apply = () => chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: FILTERS.map((_, index) => index + 1),
        addRules: FILTERS.map((urlFilter, index) => ({
            id: index + 1,
            action: { type: 'block' },
            condition: { urlFilter, isUrlFilterCaseSensitive: false, resourceTypes: TYPES, tabIds: Array.from(tabs) }
        }))
    });

    const watch = tabId => { tabs.add(tabId); return apply(); };
    const release = tabId => { tabs.delete(tabId); return apply(); };
    const clear = () => chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: FILTERS.map((_, index) => index + 1) });

    // While buttons are being clicked, the site may only be read from: by the tab and by its service
    // worker (tab -1), and no socket may be opened that could carry writes.
    const READ_ONLY_RULES = [100000, 100001, 100002];
    const WRITES = ['post', 'put', 'patch', 'delete'];
    const readOnly = (tabId, hostname) => {
        const rule = (id, condition) => ({ id, action: { type: 'block' }, condition });
        return chrome.declarativeNetRequest.updateSessionRules({
            removeRuleIds: READ_ONLY_RULES,
            addRules: [
                rule(READ_ONLY_RULES[0], { requestMethods: WRITES, resourceTypes: [...TYPES, 'ping'], tabIds: [tabId] }),
                rule(READ_ONLY_RULES[1], { requestMethods: WRITES, resourceTypes: [...TYPES, 'ping'], tabIds: [-1], initiatorDomains: [hostname] }),
                rule(READ_ONLY_RULES[2], { resourceTypes: ['websocket'], tabIds: [tabId, -1], initiatorDomains: [hostname] })
            ]
        });
    };
    const writable = () => chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: READ_ONLY_RULES });

    global.CatClonerGuard = Object.freeze({ apply, watch, release, clear, readOnly, writable });
})(globalThis);
