// Suppress harmless errors from browser extensions (WebSocket, message port, runtime)
window.addEventListener('error', function (event) {
  if (event.message && (
    event.message.includes('message port closed') ||
    event.message.includes('WebSocket connection to \'ws://localhost:8098/\' failed')
  )) {
    event.preventDefault();
    return false;
  }
});

(function () {
  var orig = console.error;
  var suppressPatterns = [
    'message port closed',
    'runtime.lastError',
    'Unchecked runtime.lastError',
    'The message port closed before a response was received',
    'WebSocket connection to \'ws://localhost:8098/\' failed',
    'inject.bundle.js',
    'localhost:8098',
    'Extension context invalidated',
    'enableMultiTabIndexedDbPersistence() will be deprecated'
  ];
  console.error = function () {
    var message = Array.prototype.join.call(arguments, ' ');
    for (var i = 0; i < suppressPatterns.length; i++) {
      if (message.includes(suppressPatterns[i])) {
        if (orig.debug) orig.debug('[suppressed]', message);
        return;
      }
    }
    orig.apply(console, arguments);
  };

  var origWarn = console.warn;
  var warnSuppressPatterns = [
    'enableMultiTabIndexedDbPersistence() will be deprecated',
    'You are overriding the original host'
  ];
  console.warn = function () {
    var message = Array.prototype.join.call(arguments, ' ');
    for (var i = 0; i < warnSuppressPatterns.length; i++) {
      if (message.includes(warnSuppressPatterns[i])) {
        return;
      }
    }
    origWarn.apply(console, arguments);
  };
})();
