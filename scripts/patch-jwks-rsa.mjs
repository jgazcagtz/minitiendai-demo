#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises';

const staticImport = "const jose = require('jose');";
const dynamicLoader = "const loadJose = () => import('jose');";

async function patchFile(relativePath, functionStart, patchedFunctionStart) {
  const fileUrl = new URL(`../node_modules/jwks-rsa/src/${relativePath}`, import.meta.url);
  let source = await readFile(fileUrl, 'utf8');

  if (source.includes(dynamicLoader) && source.includes(patchedFunctionStart)) return false;
  if (!source.includes(staticImport) || !source.includes(functionStart)) {
    throw new Error(`Unsupported jwks-rsa ${relativePath} layout; review the jose compatibility patch before installing.`);
  }

  source = source
    .replace(staticImport, dynamicLoader)
    .replace(functionStart, patchedFunctionStart);
  await writeFile(fileUrl, source, 'utf8');
  return true;
}

const parseUrlHelper = `
var parseUrl = function(value) {
  var parsed = new URL(value);
  var auth = parsed.username
    ? decodeURIComponent(parsed.username) + (parsed.password ? ':' + decodeURIComponent(parsed.password) : '')
    : null;
  return {
    auth: auth,
    protocol: parsed.protocol,
    pathname: parsed.pathname,
    search: parsed.search,
    host: parsed.host,
    hostname: parsed.hostname,
    port: parsed.port,
    href: parsed.href
  };
};
`;

async function patchLegacyUrlFile(packagePath) {
  const fileUrl = new URL(`../node_modules/${packagePath}`, import.meta.url);
  let source = await readFile(fileUrl, 'utf8');
  if (!source.includes('url.parse(') && source.includes('var parseUrl = function(value)')) return false;
  if (!source.includes("'use strict';") || !source.includes('url.parse(')) {
    throw new Error(`Unsupported ${packagePath} layout; review the URL compatibility patch before installing.`);
  }
  source = source
    .replace("'use strict';", `'use strict';${parseUrlHelper}`)
    .replaceAll('url.parse(', 'parseUrl(');
  await writeFile(fileUrl, source, 'utf8');
  return true;
}

const utilsStart = 'async function retrieveSigningKeys(jwks) {';
const passportStart = 'return function secretProvider(req, rawJwtToken, cb) {';
const changed = await Promise.all([
  patchFile('utils.js', utilsStart, `${utilsStart}\n  const jose = await loadJose();`),
  patchFile('integrations/passport.js', passportStart, `return async function secretProvider(req, rawJwtToken, cb) {\n    const jose = await loadJose();`),
  patchLegacyUrlFile('websocket-driver/lib/websocket/driver/client.js'),
  patchLegacyUrlFile('websocket-driver/lib/websocket/driver/proxy.js'),
  patchLegacyUrlFile('faye-websocket/lib/faye/websocket/client.js')
]);

console.log(changed.some(Boolean)
  ? '[postinstall] patched serverless dependencies for Vercel and Node 24.'
  : '[postinstall] serverless dependencies already have the compatibility patches.');
