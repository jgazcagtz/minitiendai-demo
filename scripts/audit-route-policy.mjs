#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const API_DIR = path.join(ROOT, 'api');

function walk(dir, list = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const next = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(next, list);
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            list.push(next);
        }
    }
    return list;
}

function extractRequestMethods(content) {
    const methods = new Set();
    const directPattern = /req\.method\s*===?\s*['"]([A-Z]+)['"]/g;
    const inequalityPattern = /req\.method\s*!==\s*['"]([A-Z]+)['"]/g;
    let match;
    while ((match = directPattern.exec(content)) !== null) {
        methods.add(match[1]);
    }
    while ((match = inequalityPattern.exec(content)) !== null) {
        methods.add(match[1]);
    }
    return [...methods].sort();
}

function extractRateLimit(content) {
    const ratePattern = /checkRateLimit\(req,\s*res,\s*\{([\s\S]*?)\}\)/g;
    const matches = [...content.matchAll(ratePattern)];
    if (matches.length === 0) return null;
    const first = matches[0][1];
    const maxRequests = first.match(/maxRequests:\s*([0-9_]+)/)?.[1];
    const windowMs = first.match(/windowMs:\s*([0-9_]+)/)?.[1];
    return {
        maxRequests: maxRequests ? Number(maxRequests.replace(/_/g, '')) : null,
        windowMs: windowMs ? Number(windowMs.replace(/_/g, '')) : null
    };
}

function inferTrustLevel(content) {
    if (/verifyAuth\(req,\s*res,\s*\{[\s\S]*?required:\s*true/.test(content)) return 'auth-required';
    if (/verifyAuth\(req,\s*res,\s*\{[\s\S]*?required:\s*false/.test(content)) return 'auth-optional';
    if (/verifyAuth\(req,\s*res,\s*\)/.test(content)) return 'auth-optional';
    return 'public';
}

function detectFiles() {
    const files = walk(API_DIR).sort();
    return files.map((file) => {
        const rel = path.relative(API_DIR, file).replace(/\\/g, '/');
        if (rel.startsWith('lib/')) return null;
        const route = `/api/${rel.replace(/\.js$/, '').replace(/\/index$/, '')}`;
        const content = fs.readFileSync(file, 'utf8');
        const trustLevel = inferTrustLevel(content);
        const hasRateLimit = /checkRateLimit\(req,\s*res/.test(content);
        const rateLimit = extractRateLimit(content);
        return {
            route,
            trustLevel,
            cors: /handleCors\(req,\s*res/.test(content),
            csrf: /checkCsrf\(req,\s*res\)/.test(content),
            rateLimit: rateLimit || (hasRateLimit ? {
                maxRequests: '?',
                windowMs: '?'
            } : null),
            methods: extractRequestMethods(content),
            hasAdminCheck: /user\.admin\s*!==\s*true|admin_required|user\.admin\s*===\s*true/.test(content),
            file
        };
    }).filter(Boolean);
}

function badge(value) {
    return value ? 'yes' : 'no';
}

function buildMarkdown(rows) {
    const lines = [];
    lines.push('# API Security & Policy Matrix');
    lines.push('');
    lines.push('| Route | Trust level | CORS | CSRF | Rate limit | Methods | Admin guard | Notes |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const row of rows) {
        const methods = row.methods.length > 0 ? row.methods.join(', ') : 'unknown';
        const rate = row.rateLimit
            ? `${Number.isFinite(row.rateLimit.maxRequests) ? row.rateLimit.maxRequests : '?'} / ${Number.isFinite(row.rateLimit.windowMs) ? `${row.rateLimit.windowMs / 1000}s` : 'window?'}`
            : 'none';
        const fileName = row.file.replace(process.cwd() + path.sep, '').replace(/\\/g, '/');
        lines.push(`| ${row.route} | ${row.trustLevel} | ${badge(row.cors)} | ${badge(row.csrf)} | ${rate} | ${methods} | ${badge(row.hasAdminCheck)} | ${fileName} |`);
    }
    return `${lines.join('\n')}\n`;
}

const rows = detectFiles();
process.stdout.write(buildMarkdown(rows));
