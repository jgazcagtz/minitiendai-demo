import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dashboard = readFileSync(join(root, 'dashboard.html'), 'utf8');
const support = readFileSync(join(root, 'js', 'dashboard-support.js'), 'utf8');
const supportCss = readFileSync(join(root, 'css', 'dashboard', 'support.css'), 'utf8');
const privacy = readFileSync(join(root, 'privacy.html'), 'utf8');

describe('dashboard account data rights UI', () => {
  it('offers accessible export, deletion-request and privacy actions', () => {
    expect(dashboard).toContain('aria-labelledby="account-data-title"');
    expect(dashboard).toContain('id="download-account-data"');
    expect(dashboard).toContain('id="request-account-deletion"');
    expect(dashboard).toContain('href="/privacy.html"');
    expect(dashboard).toContain('id="account-data-status"');
    expect(dashboard).toContain('aria-live="polite"');
    expect(dashboard).toContain('no elimina tu cuenta automáticamente');
    expect(supportCss).toContain('@media (max-width: 640px)');
    expect(supportCss).toContain('.account-data-card__actions');
  });

  it('downloads the authenticated JSON export with a bearer token', () => {
    expect(support).toContain("fetch('/api/account/export'");
    expect(support).toContain('Authorization: `Bearer ${token}`');
    expect(support).toContain("cache: 'no-store'");
    expect(support).toContain('JSON.stringify(payload.export, null, 2)');
    expect(support).toContain("type: 'application/json;charset=utf-8'");
    expect(support).toContain('URL.revokeObjectURL(objectUrl)');
  });

  it('opens a privacy support request instead of claiming automatic deletion', () => {
    expect(support).toContain("showSupportModal('privacy', ACCOUNT_DELETION_REQUEST)");
    expect(support).toContain('enviar este mensaje no elimina mi cuenta automáticamente');
    expect(support).not.toContain('firebase.auth().currentUser.delete(');
    expect(support).not.toContain("fetch('/api/account/delete'");
  });
});

describe('privacy policy mechanism and retention wording', () => {
  it('describes the real dashboard mechanism and manual review', () => {
    expect(privacy).toContain('Soporte &gt; Mis datos');
    expect(privacy).toContain('copia JSON');
    expect(privacy).toContain('no elimina la cuenta de forma autom&aacute;tica ni inmediata');
    expect(privacy).toContain('hola@minitiendai.com');
  });

  it('names current provider categories and avoids a fabricated universal retention period', () => {
    for (const provider of ['Google Firebase', 'Vercel', 'Google Analytics', 'Resend y Telegram', 'Cerebras o DeepSeek']) {
      expect(privacy).toContain(provider);
    }
    expect(privacy).toContain('No afirmamos un plazo &uacute;nico');
    expect(privacy).toContain('copias de respaldo');
    expect(privacy).toContain('&Uacute;ltima actualizaci&oacute;n: Septiembre 2026');
  });
});
