#!/usr/bin/env node
import { GoogleAuth } from 'google-auth-library';
import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();
const site = 'sc-domain:minitiendai.com';
const sitemap = 'https://minitiendai.com/sitemap.xml';
const submit = process.argv.includes('--submit');
const auth = new GoogleAuth({
  ...(process.env.FIREBASE_SERVICE_ACCOUNT ? { credentials: JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT) } : {}),
  scopes: [submit ? 'https://www.googleapis.com/auth/webmasters' : 'https://www.googleapis.com/auth/webmasters.readonly']
});
try {
  const client = await auth.getClient();
  const base = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}`;
  // Read permission and the exact property before any mutation.
  const property = await client.request({ url: base });
  console.log(JSON.stringify({ site: property.data.siteUrl, permission: property.data.permissionLevel }));
  if (submit) {
    const live = await fetch(sitemap);
    const xml = await live.text();
    if (!live.ok || !xml.includes('<urlset') || !xml.includes('https://minitiendai.com/')) throw new Error('sitemap_validation_failed');
    await client.request({ url: `${base}/sitemaps/${encodeURIComponent(sitemap)}`, method: 'PUT' });
    console.log('Sitemap submitted. Submission does not establish indexing.');
  }
  const response = await client.request({ url: `${base}/sitemaps` });
  console.log(JSON.stringify({ sitemaps: response.data.sitemap || [] }, null, 2));
} catch (error) {
  // Never serialize provider request objects: they can contain Authorization headers.
  console.error(JSON.stringify({ operation: submit ? 'submit_sitemap' : 'inspect_sitemaps', status: error.response?.status || null, code: error.code || 'discovery_failed', message: error.response?.data?.error?.message || (error.response ? 'Provider request failed' : 'Discovery unavailable; check credentials and sitemap validation') }));
  process.exitCode = 1;
}
