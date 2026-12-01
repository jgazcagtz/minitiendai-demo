// Single source of truth for the e2e preview origin. The port can be overridden
// with MINITIEND_AI_E2E_PORT (useful when the default is taken by another
// worktree or a parallel CI shard).
export const E2E_PORT = Number.parseInt(process.env.MINITIEND_AI_E2E_PORT || '43127', 10);
export const E2E_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

export function e2eUrl(path) {
  return new URL(path, E2E_ORIGIN).toString();
}
