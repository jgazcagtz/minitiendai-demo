import { createHash } from 'node:crypto';

// The page and its lazy styles/scripts must share a cache identity even while
// an older service worker still controls an open storefront tab.
export async function createStorefrontAssetVersion({ html, loaderSource, readAsset }) {
  const assets = [...new Set([...loaderSource.matchAll(/\bload(?:Script|Style)\(['"]((?:css|js)\/[^'"]+)['"]\)/g)]
    .map(match => match[1].split('?')[0]))].sort();
  const hash = createHash('sha256').update(html).update('\0').update(loaderSource);
  for (const asset of assets) {
    hash.update('\0').update(asset).update('\0').update(await readAsset(asset));
  }
  return { version: hash.digest('hex').slice(0, 16), assets };
}
