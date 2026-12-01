import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function creationMethodInput(html, value) {
  const match = new RegExp(`<input[^>]*name="creation-method"[^>]*value="${value}"[^>]*>`).exec(html);
  expect(match, `Missing creation method input for ${value}`).toBeTruthy();
  return match[0];
}

describe('store creation journey UX contract', () => {
  const dashboard = readRepoFile('dashboard.html');
  const dashboardBusiness = readRepoFile('js/dashboard-business.js');
  const aiAssistant = readRepoFile('js/ai-assistant.js');

  it('defaults creation to the recommended AI path', () => {
    expect(creationMethodInput(dashboard, 'ai')).toMatch(/\bchecked\b/);
    expect(creationMethodInput(dashboard, 'manual')).not.toMatch(/\bchecked\b/);
    expect(dashboard).toContain('method-badge">Recomendado');
    expect(dashboard).toContain('Continuar con IA');
    expect(dashboardBusiness).toContain("document.querySelector('input[name=\"creation-method\"]:checked')?.value || 'ai'");
    expect(dashboardBusiness).toContain('if (radio.checked) selectCreationMethod(radio.value, { focus: true })');
  });

  it('keeps CTA labels method-aware', () => {
    expect(dashboardBusiness).toContain("cta: 'Continuar con IA'");
    expect(dashboardBusiness).toContain("cta: 'Crear desde plantilla'");
    expect(dashboardBusiness).toContain("cta: 'Crear borrador e importar'");
    expect(dashboardBusiness).toContain("cta: 'Crear tienda vacía'");
  });

  it('allows AI to continue with either name or description', () => {
    const nameInput = /<input[^>]*id="business-name"[\s\S]*?>/.exec(dashboard)?.[0] || '';

    expect(nameInput).not.toMatch(/\brequired\b/);
    expect(dashboardBusiness).toContain("creationMethod === 'ai' && !businessName && !businessDescription");
    expect(dashboardBusiness).toContain('nameInput.required = config.nameRequired');
  });

  it('uses template card selection as the source of truth', () => {
    expect(dashboard).toContain('id="selected-template-summary"');
    expect(dashboard).toContain('role="listbox"');
    expect(dashboardBusiness).toContain('function selectTemplateOption');
    expect(dashboardBusiness).toContain("method === 'template' && !getSelectedTemplateId()");
    expect(dashboardBusiness).not.toContain('const useTemplate =');
  });

  it('keeps import and post-create next steps connected', () => {
    expect(dashboardBusiness).toContain("cta: 'Crear borrador e importar'");
    expect(dashboardBusiness).toContain("showCreationSuccessPanel('import'");
    expect(dashboardBusiness).toContain('openImportModal()');
    expect(dashboardBusiness).toContain("showCreationSuccessPanel('manual'");
    expect(dashboardBusiness).toContain("showCreationSuccessPanel('template'");
  });

  it('adds publish-readiness checks after AI/template/manual/import creation', () => {
    expect(dashboardBusiness).toContain('getCreationReadinessItems');
    expect(dashboardBusiness).toContain('renderCreationReadinessList');
    expect(dashboardBusiness).toContain("action: 'publish-checklist'");
    expect(dashboardBusiness).toContain('Agrega al menos 3 productos antes de compartir');
    expect(dashboardBusiness).toContain('Agrega WhatsApp para recibir pedidos');
    expect(dashboardBusiness).toContain('Publica cuando termines de revisar el borrador');
  });

  it('claims one operation key before permission checks and threads it through writes', () => {
    const handler = dashboardBusiness.slice(
      dashboardBusiness.indexOf('async function handleBusinessCreation'),
      dashboardBusiness.indexOf('// Create store for import flow')
    );

    expect(handler).toContain("state === 'saving' || state === 'saved'");
    expect(handler.indexOf("setAttemptState('saving'")).toBeGreaterThan(-1);
    expect(handler.indexOf("setAttemptState('saving'")).toBeLessThan(handler.indexOf('await canCreateStore'));
    expect(handler).toContain('createStoreForImport(businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey)');
    expect(handler).toContain('handleTemplateCreation(form, businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey)');
    expect(handler).toContain('handleManualCreation(businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey)');
    expect(dashboardBusiness).toContain('idempotencyKey: operationKey || modalOperationKey');
  });

  it('persists AI creation success across the dashboard redirect', () => {
    expect(dashboardBusiness).toContain('minitiendai:creation-success');
    expect(aiAssistant).toContain('minitiendai:creation-success');
    expect(aiAssistant).toContain("method: 'ai'");
    expect(dashboardBusiness).toContain('consumeCreationSuccess()');
  });

  it('opens drafts through authenticated preview and published stores through their public URL', () => {
    const viewer = dashboardBusiness.slice(
      dashboardBusiness.indexOf('function viewBusinessStore'),
      dashboardBusiness.indexOf('// Business switcher toggle')
    );
    expect(viewer).toContain('MiniTiendAIStorePublication?.isStorePublished?.(business) === true');
    expect(viewer).toContain('{ preview: !isPublished }');
    expect(viewer).toContain("const previewSuffix = isPublished ? '' : '&preview=1';");
  });

  it('uses one resolved Store Studio design for preview, review, templates, and persistence', () => {
    expect(dashboardBusiness).toContain('function getStoreStudioEffectiveDesign');
    expect(dashboardBusiness).toContain('const effectiveDesign = getStoreStudioEffectiveDesign();');
    expect(dashboardBusiness).toContain('const effectiveDesign = getStoreStudioEffectiveDesign(store);');
    expect(dashboardBusiness).toContain('const template = getSelectedStoreStudioTemplate();');
    expect(dashboardBusiness).toContain('refreshStoreStudioPreviewFixture();');
    expect(dashboardBusiness).toContain('store.designSettings = effectiveDesign.designSettings;');
    expect(dashboardBusiness).toContain('theme: effectiveDesign?.theme');
    expect(dashboardBusiness).toContain('designPreset: effectiveDesign?.designPreset');
    expect(dashboardBusiness).toContain('layoutId: effectiveDesign?.designSettings?.layoutId');
  });

  it('refreshes preview content whenever the creation method changes', () => {
    const selector = dashboardBusiness.slice(
      dashboardBusiness.indexOf('function selectCreationMethod'),
      dashboardBusiness.indexOf('function selectBusinessType')
    );
    expect(selector).toContain('refreshStoreStudioPreviewFixture();');
    expect(selector).toContain('sendStoreStudioPreview();');
  });

  it('resolves Auto before handing an AI creation to the server contract', () => {
    const handoff = dashboardBusiness.slice(
      dashboardBusiness.indexOf('function buildStoreCraftAIContext'),
      dashboardBusiness.indexOf('// Create store with AI')
    );
    expect(handoff).toContain('const effectiveDesign = isStoreStudioEnabled()');
    expect(handoff.indexOf('getStoreStudioEffectiveDesign')).toBeLessThan(handoff.indexOf('StoreCraftAI.open(context)'));
    expect(handoff).toContain('theme: effectiveDesign?.theme');
    expect(handoff).toContain('designPreset: effectiveDesign?.designPreset');
    expect(handoff).toContain('layoutId: effectiveDesign?.designSettings?.layoutId');
    expect(handoff).toContain('preparedContext');

    const creationSwitch = dashboardBusiness.indexOf('// Handle different creation methods');
    const aiCase = dashboardBusiness.indexOf("case 'ai':", creationSwitch);
    const importCase = dashboardBusiness.indexOf("case 'import':", aiCase);
    const aiSubmit = dashboardBusiness.slice(aiCase, importCase);
    expect(aiSubmit.indexOf('buildStoreCraftAIContext')).toBeLessThan(aiSubmit.indexOf('requestCloseDashboardModal'));
    expect(aiSubmit).toContain('openStoreCraftAIForBusiness(businessType, businessName, businessPhone, businessDescription, aiContext)');
  });

  it('only exposes testimonial layout controls when the store has testimonial content', () => {
    expect(dashboardBusiness).toContain('const hasTestimonials = Array.isArray(currentStore?.testimonials)');
    expect(dashboardBusiness).toContain("allReorderable.filter(key => key !== 'testimonials' || hasTestimonials)");
  });

  it('uses native radios without duplicate wrapper semantics', () => {
    const nativeChoices = dashboard.match(
      /<input[^>]*type="radio"[^>]*(?:name="business-type"|name="creation-method")[^>]*>/g
    ) || [];
    const choiceWrappers = dashboard.match(
      /<label[^>]*class="(?:business-type-option|creation-method-option)[^"]*"[^>]*>/g
    ) || [];

    expect(nativeChoices).toHaveLength(6);
    nativeChoices.forEach(input => {
      expect(input).toContain('class="choice-input"');
      expect(input).not.toMatch(/\btabindex="-1"/);
    });
    expect(choiceWrappers).toHaveLength(6);
    choiceWrappers.forEach(wrapper => {
      expect(wrapper).not.toMatch(/\brole="radio"/);
      expect(wrapper).not.toMatch(/\btabindex=/);
      expect(wrapper).not.toMatch(/\baria-checked=/);
    });
    expect(dashboard).not.toContain('role="radiogroup"');
  });
});
