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

    // While buttons are being clicked, the tab may only read from the server.
    const READ_ONLY_RULE = 100000;
    const readOnly = tabId => chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [READ_ONLY_RULE],
        addRules: [{
            id: READ_ONLY_RULE,
            action: { type: 'block' },
            condition: { requestMethods: ['post', 'put', 'patch', 'delete'], resourceTypes: [...TYPES, 'ping'], tabIds: [tabId] }
        }]
    });
    const writable = () => chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [READ_ONLY_RULE] });

    global.CatClonerGuard = Object.freeze({ apply, watch, release, clear, readOnly, writable });
})(globalThis);
