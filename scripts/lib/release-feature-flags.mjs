function enabled(value) {
  return String(value || '').trim().toLowerCase() === 'true';
}

export function dashboardCustomDomainsEnabled(html) {
  const rootTag = String(html || '').match(/<html\b[^>]*>/i)?.[0] || '';
  return /\bdata-feature-custom-domains\s*=\s*["']true["']/i.test(rootTag);
}

export function assertProductionFeatureParity({ dashboardHtml, environment = process.env }) {
  if (String(environment.VERCEL_ENV || '').trim().toLowerCase() !== 'production') return;
  if (!dashboardCustomDomainsEnabled(dashboardHtml)) return;
  if (enabled(environment.CUSTOM_DOMAINS_ENABLED)) return;

  throw new Error(
    'Production build refused: dashboard custom domains are visible but CUSTOM_DOMAINS_ENABLED is not true.'
  );
}
