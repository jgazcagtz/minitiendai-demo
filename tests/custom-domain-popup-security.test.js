import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const deploySource = readFileSync(new URL('../js/dashboard-deploy.js', import.meta.url), 'utf8');
const businessSource = readFileSync(new URL('../js/dashboard-business.js', import.meta.url), 'utf8');

function expectSafeStorePopup(source) {
  expect(source).toContain("window.open(storeUrl, '_blank', 'noopener,noreferrer');");
  expect(source).not.toMatch(/window\.open\(\s*storeUrl\s*,\s*['"]_blank['"]\s*\)/);
}

describe('custom-domain storefront popup isolation', () => {
  it('severs opener access from the deployment view', () => {
    expect(deploySource).toMatch(
      /function viewMyStore\(\)[\s\S]*?window\.open\(storeUrl, '_blank', 'noopener,noreferrer'\);/
    );
    expectSafeStorePopup(deploySource);
  });

  it('severs opener access from the business manager', () => {
    expect(businessSource).toMatch(
      /function viewBusinessStore\(businessId\)[\s\S]*?window\.open\(storeUrl, '_blank', 'noopener,noreferrer'\);/
    );
    expectSafeStorePopup(businessSource);
  });
});
