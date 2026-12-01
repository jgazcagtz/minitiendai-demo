import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  getFirestoreDb: vi.fn()
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: vi.fn(() => true),
  checkRateLimit: vi.fn(async () => true),
  FieldValue: { serverTimestamp: vi.fn(() => 'server-timestamp') },
  getFirestoreDb: mocks.getFirestoreDb,
  getRequestId: vi.fn(() => 'request-id'),
  handleCors: vi.fn(() => false),
  sanitizePrompt(value, { maxLength = 5000 } = {}) {
    return value === null || value === undefined ? '' : String(value).slice(0, maxLength).trim();
  },
  sendError(res, { status, ...payload }) {
    return res.status(status).json({ ok: false, ...payload });
  },
  sendOk(res, payload = {}) {
    return res.status(200).json({ ok: true, ...payload });
  }
}));

import leadsHandler from '../api/leads.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const adminModuleSource = readFileSync(join(repoRoot, 'js', 'admin-support-leads.js'), 'utf8');

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.className = '';
    this._innerHTML = null;
    this._textContent = '';
  }

  appendChild(child) {
    this._innerHTML = null;
    this.children.push(child);
    return child;
  }

  append(...children) {
    children.forEach(child => this.appendChild(child));
  }

  replaceChildren(...children) {
    this._innerHTML = null;
    this._textContent = '';
    this.children = [...children];
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  set textContent(value) {
    this._innerHTML = null;
    this.children = [];
    this._textContent = String(value);
  }

  get textContent() {
    return this._textContent + this.children.map(child => child.textContent).join('');
  }

  set innerHTML(value) {
    this._innerHTML = String(value);
    this._textContent = '';
    this.children = [];
  }

  get innerHTML() {
    return this._innerHTML ?? this.children.map(serializeElement).join('');
  }
}

function escapeAttribute(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function serializeElement(element) {
  const attributes = Object.entries(element.attributes)
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join('');
  return `<${element.tagName.toLowerCase()}${attributes}>${escapeAttribute(element.textContent)}</${element.tagName.toLowerCase()}>`;
}

function findElements(root, predicate) {
  const matches = predicate(root) ? [root] : [];
  return root.children.reduce((all, child) => all.concat(findElements(child, predicate)), matches);
}

function loadAdminModule(elements) {
  const document = {
    createElement: tagName => new FakeElement(tagName),
    getElementById: id => elements[id] || null
  };
  const context = vm.createContext({
    allLeads: [],
    allSupportMessages: [],
    allUsers: [],
    console,
    currentUser: null,
    document,
    escapeHtml: value => String(value ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    firebase: {},
    showNotification: vi.fn(),
    window: {}
  });
  vm.runInContext(adminModuleSource, context, { filename: 'admin-support-leads.js' });
  return context;
}

function createResponse() {
  return {
    body: null,
    statusCode: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

describe('lead API input boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.add.mockResolvedValue({ id: 'lead-1' });
    mocks.getFirestoreDb.mockReturnValue({
      collection: vi.fn(() => ({ add: mocks.add }))
    });
  });

  it('rejects a quote-bearing email before it reaches Firestore', async () => {
    const req = {
      body: {
        name: 'Attacker',
        email: 'x"onpointerenter="alert(document.domain)"x="@b.co'
      },
      method: 'POST'
    };
    const res = createResponse();

    await leadsHandler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('invalid_lead');
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('continues accepting and normalizing a legitimate business email', async () => {
    const req = {
      body: {
        name: 'Ada Lovelace',
        email: 'ADA+Sales@Example.CO.UK',
        businessType: 'services',
        interest: 'premium'
      },
      method: 'POST'
    };
    const res = createResponse();

    await leadsHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, leadId: 'lead-1' });
    expect(mocks.add).toHaveBeenCalledWith(expect.objectContaining({ email: 'ada+sales@example.co.uk' }));
  });
});

describe('admin support and lead rendering boundary', () => {
  it('does not construct support or lead actions with inline handlers', () => {
    expect(adminModuleSource).not.toContain('onclick=');
  });

  it('renders malicious support subject and status as inert fallback text', () => {
    const tbody = new FakeElement('tbody');
    const context = loadAdminModule({ 'support-table-body': tbody });
    context.allSupportMessages = [{
      id: 'ticket-1',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      message: 'Necesito ayuda',
      status: '<img src=x onerror=alert(1)>',
      subject: '<svg onload=alert(1)>',
      userEmail: 'buyer@example.com'
    }];

    context.renderSupportMessages();

    expect(tbody.children).toHaveLength(1);
    expect(tbody.textContent).toContain('Desconocido');
    expect(tbody.textContent).toContain('Otro');
    expect(context.getStatusBadge(context.allSupportMessages[0].status)).toContain('Desconocido');
    expect(context.getStatusBadge(context.allSupportMessages[0].status)).not.toContain('<img');
    expect(tbody.innerHTML).not.toContain('<img');
    expect(tbody.innerHTML).not.toContain('<svg');
    expect(tbody.innerHTML).not.toMatch(/\son\w+=/i);
  });

  it('preserves legitimate support labels, content, and button behavior', () => {
    const tbody = new FakeElement('tbody');
    const context = loadAdminModule({ 'support-table-body': tbody });
    context.allSupportMessages = [{
      id: 'ticket-2',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      message: 'La pantalla no carga',
      status: 'new',
      subject: 'technical',
      userEmail: 'buyer@example.com'
    }];

    context.renderSupportMessages();

    expect(tbody.textContent).toContain('Nuevo');
    expect(tbody.textContent).toContain('Problema Técnico');
    expect(tbody.textContent).toContain('La pantalla no carga');
    const buttons = findElements(tbody, element => element.tagName === 'BUTTON');
    expect(buttons).toHaveLength(3);
    expect(buttons.every(button => typeof button.listeners.click === 'function')).toBe(true);
  });

  it('keeps a legacy quote-bearing lead email inside DOM properties', () => {
    const tbody = new FakeElement('tbody');
    const context = loadAdminModule({ 'leads-table-body': tbody });
    const maliciousEmail = 'x"onpointerenter="alert(document.domain)"x="@b.co';
    context.allLeads = [{
      id: 'lead-1',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      email: maliciousEmail,
      name: 'Legacy lead',
      status: 'new',
      interest: 'premium',
      businessType: 'services'
    }];

    context.renderLeads();

    const links = findElements(tbody, element => element.tagName === 'A');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe(`mailto:${maliciousEmail}`);
    expect(Object.keys(links[0].attributes)).toEqual(['href']);
    expect(tbody.innerHTML).not.toMatch(/\sonpointerenter=/i);
  });

  it('preserves legitimate lead labels and mail action', () => {
    const tbody = new FakeElement('tbody');
    const context = loadAdminModule({ 'leads-table-body': tbody });
    context.allLeads = [{
      id: 'lead-2',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      email: 'sales@example.com',
      name: 'Ada Lovelace',
      status: 'new',
      interest: 'premium',
      businessType: 'services'
    }];

    context.renderLeads();

    expect(tbody.textContent).toContain('Ada Lovelace');
    expect(tbody.textContent).toContain('Premium');
    expect(tbody.textContent).toContain('Servicios');
    const mailLink = findElements(tbody, element => element.tagName === 'A')[0];
    expect(mailLink.getAttribute('href')).toBe('mailto:sales@example.com');
  });
});
