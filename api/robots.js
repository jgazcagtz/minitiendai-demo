/**
 * GET /api/robots
 *
 * Standard robots.txt for MiniTiendAI.
 * Allows all crawlers on public pages, blocks the /api/ path,
 * and points to the dynamic sitemap.
 */

import {
    getRequestHostname,
    isPlatformHostname,
    normalizeCustomHostname
} from './lib/custom-domain.js';

export default function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).end('Method Not Allowed');
    }

    res.setHeader('Content-Type', 'text/plain');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.setHeader('Vary', 'Host');

    const requestHostname = getRequestHostname(req);
    let sitemapOrigin = 'https://minitiendai.com';
    if (requestHostname && !isPlatformHostname(requestHostname)) {
        try {
            sitemapOrigin = `https://${normalizeCustomHostname(requestHostname)}`;
        } catch {
            sitemapOrigin = 'https://minitiendai.com';
        }
    }

    const disallowLines = [
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /dashboard.html',
        'Disallow: /admin-dashboard.html'
    ];

    // Search and answer crawlers are welcome on public pages; block the same
    // private paths for every group so AI answers cite real storefronts,
    // never dashboards.
    const crawlerGroups = [
        'User-agent: *',
        'User-agent: GPTBot',
        'User-agent: OAI-SearchBot',
        'User-agent: ChatGPT-User',
        'User-agent: ClaudeBot',
        'User-agent: PerplexityBot',
        'User-agent: Google-Extended',
        'User-agent: Applebot-Extended',
        'User-agent: Amazonbot',
        'User-agent: meta-externalagent'
    ];

    const body = [
        ...crawlerGroups.flatMap((group) => [group, ...disallowLines, '']),
        `Sitemap: ${sitemapOrigin}/sitemap.xml`,
        // Store-only sitemap (/tienda/<id> pages of published stores) so
        // crawlers can recrawl every storefront on its own cadence. Customer
        // hosts serve their own store's URLs from the same path.
        `Sitemap: ${sitemapOrigin}/sitemap-stores.xml`
    ].join('\n');

    return res.status(200).send(body);
}
