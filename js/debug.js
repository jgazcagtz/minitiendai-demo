/**
 * Debug gate — silences console.log / console.info / console.debug in production
 * to keep the browser console clean and avoid leaking internal state.
 *
 * Warnings and errors are always preserved.
 *
 * Debug mode is ON when any of these are true:
 *   • hostname is localhost / 127.0.0.1 / *.local
 *   • URL contains ?debug=1
 *   • localStorage.DEBUG === '1'
 */
(function () {
    if (typeof window === 'undefined' || typeof console === 'undefined') return;

    const host = String(window.location?.hostname || '').toLowerCase();
    const search = String(window.location?.search || '');
    let forced = false;
    try { forced = window.localStorage?.getItem('DEBUG') === '1'; } catch (_) { /* storage blocked */ }

    const isDebug =
        forced ||
        search.includes('debug=1') ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.endsWith('.local');

    window.__DEBUG__ = isDebug;

    if (!isDebug) {
        const noop = function () { };
        // Silence verbose channels; keep warn/error/trace for real issues.
        console.log = noop;
        console.info = noop;
        console.debug = noop;
    }
})();
