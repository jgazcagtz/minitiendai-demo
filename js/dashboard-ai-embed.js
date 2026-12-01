// Dashboard AI Embed Module.
// The embedded StoreCraft AI panel is wired by js/ai-assistant.js; this module
// only gives dashboard navigation a stable initialization hook.

function initializeEmbeddedAIAssistant() {
  if (typeof StoreCraftAI !== 'undefined' && typeof StoreCraftAI.initialize === 'function') {
    StoreCraftAI.initialize();
  }
}

window.initializeEmbeddedAIAssistant = initializeEmbeddedAIAssistant;
