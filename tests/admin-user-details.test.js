import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

describe('admin user details action', () => {
  const users = readFileSync(join(root, 'js/admin-users.js'), 'utf8');
  const html = readFileSync(join(root, 'admin-dashboard.html'), 'utf8');

  it('binds a defined action without an inline handler', () => {
    expect(users).toContain('function viewUserDetails(userId)');
    expect(users).toContain("tbody.querySelectorAll('[data-view-user]')");
    expect(users).not.toContain('onclick="viewUserDetails');
  });

  it('creates an accessible dialog and loads its scoped styles', () => {
    expect(users).toContain("modal.setAttribute('aria-labelledby', 'admin-user-details-title')");
    expect(users).toContain("window.openModal(modal, { initialFocus: '.close-modal' })");
    expect(html).toContain('css/admin-users.css');
  });
});
