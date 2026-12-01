#!/usr/bin/env node

import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();

const errors = [];
const warnings = [];

function has(name) {
  return typeof process.env[name] === 'string' && process.env[name].trim().length > 0;
}

function enabled(name) {
  return String(process.env[name] || '').trim().toLowerCase() === 'true';
}

function validateServiceAccount() {
  if (!has('FIREBASE_SERVICE_ACCOUNT')) {
    if (!has('FIREBASE_PROJECT_ID')) {
      errors.push('Set FIREBASE_SERVICE_ACCOUNT or FIREBASE_PROJECT_ID with application-default credentials.');
    }
    return;
  }

  try {
    const value = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    const missing = ['project_id', 'client_email', 'private_key'].filter((field) => !value?.[field]);
    if (missing.length > 0) errors.push(`FIREBASE_SERVICE_ACCOUNT is missing: ${missing.join(', ')}.`);
  } catch {
    errors.push('FIREBASE_SERVICE_ACCOUNT must be valid JSON.');
  }
}

validateServiceAccount();

const providers = ['CEREBRAS_API_KEY', 'GLM_API_KEY', 'DEEPSEEK_API_KEY'].filter(has);
if (providers.length === 0) errors.push('Configure CEREBRAS_API_KEY, GLM_API_KEY or DEEPSEEK_API_KEY.');

if (has('RESEND_API_KEY') !== has('ADMIN_EMAIL')) {
  warnings.push('RESEND_API_KEY and ADMIN_EMAIL must both be set for admin email notifications.');
}

if (!has('TELEGRAM_BOT_TOKEN')) {
  warnings.push('TELEGRAM_BOT_TOKEN is not configured; Telegram actions will report unavailable.');
}

if (!has('ALLOWED_ORIGIN')) {
  warnings.push('ALLOWED_ORIGIN is not set; the production default will be used.');
}

if (enabled('CUSTOM_DOMAINS_ENABLED')) {
  const missingDomainConfig = ['VERCEL_TOKEN', 'VERCEL_PROJECT_ID'].filter(name => !has(name));
  if (!has('VERCEL_TEAM_ID') && !has('VERCEL_ORG_ID')) {
    missingDomainConfig.push('VERCEL_TEAM_ID or VERCEL_ORG_ID');
  }
  if (missingDomainConfig.length > 0) {
    errors.push(`CUSTOM_DOMAINS_ENABLED requires: ${missingDomainConfig.join(', ')}.`);
  }
}

console.log(`[env] Firebase credentials: ${errors.some((entry) => entry.startsWith('FIREBASE')) ? 'invalid' : 'configured'}`);
console.log(`[env] AI providers configured: ${providers.length}`);
console.log(`[env] Custom domains: ${enabled('CUSTOM_DOMAINS_ENABLED') ? 'enabled' : 'disabled'}`);
warnings.forEach((warning) => console.warn(`[env] warning: ${warning}`));

if (errors.length > 0) {
  errors.forEach((error) => console.error(`[env] error: ${error}`));
  process.exitCode = 1;
} else {
  console.log('[env] required deployment configuration is valid.');
}
