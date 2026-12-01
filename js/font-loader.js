// Non-blocking Outfit + Font Awesome loader for strict-CSP surfaces
// (storefront, dashboard, admin, kb, legal pages). index.html swaps
// rel/media through inline onload="" attributes, which needs
// 'unsafe-inline' in script-src; these pages ship the strict policy, so
// the media="print" -> "all" flip happens here. Both stylesheets fetch
// off the render-blocking path and apply when ready (display=swap keeps
// text visible with the fallback stack until then).
(function () {
  'use strict';
  // display=optional: the font either lands within the ~100ms block window or
  // the session keeps the fallback stack — a late swap would reflow whole
  // pages (CLS 0.13 measured on storefronts with swap).
  var FONT_CSS = 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&display=optional';
  var ICON_CSS = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css';
  function loadCss(href) {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.media = 'print';
    link.href = href;
    link.crossOrigin = 'anonymous';
    link.onload = function () { link.media = 'all'; };
    document.head.appendChild(link);
  }
  loadCss(FONT_CSS);
  loadCss(ICON_CSS);
})();
