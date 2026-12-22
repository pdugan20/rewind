#!/usr/bin/env node
/**
 * Build each HTML entry in web/ via Vite's programmatic API and emit
 * src/ui-bundles.ts with one exported constant per HTML file.
 *
 * Why programmatic + Promise.all over per-entry `vite build` CLI calls:
 * each `vite build` cold start is ~5-7s of Node + plugin loader overhead.
 * Paid once and amortized across all 11 entries it's ~0.5s total; paid
 * 11x via execSync it's ~70-90s. Same byte-for-byte output, no plugin
 * surgery needed — vite-plugin-singlefile is single-input by design but
 * "single Node process running 11 builds" satisfies that constraint.
 *
 * Called from `build:web`. Takes no arguments — entries are discovered
 * from web/*.html.
 */
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import {
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isStringLiteral,
  isVariableStatement,
} from 'typescript/ast';
import { API } from 'typescript/sync';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARD_BG_DARK, CARD_BG_LIGHT } from '../web/lib/colors.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webDir = join(root, 'web');
const distDir = join(webDir, 'dist');
const outFile = join(root, 'src', 'ui-bundles.ts');
const checkOnly = process.argv.includes('--check');

const entries = readdirSync(webDir).filter(
  (f) => f.endsWith('.html') && f !== 'dist'
);
if (!entries.length) {
  console.error(`No .html entries found in ${webDir}`);
  process.exit(1);
}

const t0 = Date.now();

// Inject the card bg directly into each HTML's <head> so the browser
// paints it as soon as the iframe document loads — before our JS
// bundle parses and before card-tokens.ts runs its runtime CSS
// injection. Values come from web/lib/colors.mjs (single source of
// truth), shared with card-tokens.ts and host-styles.ts. Earlier
// versions tried Claude's loading-surface color (#F3F0EF / #121212)
// to blend with the host shimmer, but that produced two visible
// transitions (shimmer → loading-match → card). Using the card bg
// collapses to one transition: shimmer → card-shape (briefly
// empty) → content fills in.
const LOADING_BG_STYLE = `<style>
html, body {
  margin: 0;
  padding: 0;
  background: ${CARD_BG_LIGHT};
}
@media (prefers-color-scheme: dark) {
  html, body {
    background: ${CARD_BG_DARK};
  }
}
</style>`;
const injectLoadingBg = {
  name: 'rewind-inject-loading-bg',
  // Run after vite-plugin-singlefile has inlined the bundle. We
  // do TWO injections to kill the white flash on iOS:
  //
  //   1. Inline `style` attribute on the <html> tag — applied at
  //      the moment WebKit parses the opening tag, before head,
  //      before any <style> block, before <body>. This is the
  //      earliest possible bg signal. Uses light-dark() so a
  //      single attribute covers both schemes.
  //
  //   2. Backup <style> at the top of <head> — defensive
  //      (CSP / sandbox edge cases) and gives html+body the
  //      same explicit bg if anything strips the inline attr.
  //
  // Earlier attempts (style at end of <head>, style at start of
  // <head>) didn't fix the flash because WebKit doesn't paint
  // body bg until it has a <body> element to render on. The
  // 450KB inline <script> in <head> meant the parser took
  // long enough to reach <body> that the iframe showed its
  // intrinsic white default for several frames.
  enforce: 'post',
  transformIndexHtml(html) {
    let out = html.replace(
      /<html\b/,
      `<html style="color-scheme:light dark;background:light-dark(${CARD_BG_LIGHT},${CARD_BG_DARK})"`
    );
    out = out.replace(/<head>\s*/, `<head>\n${LOADING_BG_STYLE}\n`);
    return out;
  },
};

// allSettled so a syntax error in one component doesn't mask which other
// entries succeeded. We surface the failure list explicitly afterward.
const results = await Promise.allSettled(
  entries.map((entry) =>
    build({
      root: webDir,
      plugins: [react(), injectLoadingBg, viteSingleFile()],
      logLevel: 'warn',
      build: {
        outDir: distDir,
        emptyOutDir: false, // each build writes only its own entry
        rollupOptions: { input: join(webDir, entry) },
      },
    })
  )
);

const failures = results
  .map((r, i) =>
    r.status === 'rejected' ? { entry: entries[i], reason: r.reason } : null
  )
  .filter(Boolean);
if (failures.length) {
  for (const f of failures) {
    console.error(`\n[build:web] FAILED ${f.entry}:`);
    console.error(f.reason?.stack ?? f.reason);
  }
  process.exit(1);
}

function toConstName(filename) {
  const base = filename.replace(/\.html$/, '');
  return (
    base
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '') + '_HTML'
  );
}

const built = readdirSync(distDir).filter((f) => f.endsWith('.html'));
const parts = [
  '// Auto-generated by scripts/inline-bundles.mjs -- do not edit.',
];
const manifest = [];
for (const f of built) {
  const html = readFileSync(join(distDir, f), 'utf8');
  const name = toConstName(f);
  parts.push(`export const ${name} = ${JSON.stringify(html)};`);
  manifest.push({ file: f, name, size: html.length });
}

parts.push('');
parts.push('export const UI_BUNDLES: Record<string, string> = {');
for (const { file, name } of manifest) {
  parts.push(`  ${JSON.stringify(file)}: ${name},`);
}
parts.push('};');
parts.push('');

if (checkOnly) {
  const source = readFileSync(outFile, 'utf8');
  const ts = new API({ cwd: root });
  const { diagnostics } = ts.transpileModule(source, {
    fileName: outFile,
    reportDiagnostics: true,
  });
  if (diagnostics?.length > 0) {
    console.error(
      '[build:web] Committed bundle source is not valid TypeScript.'
    );
    process.exit(1);
  }
  const { sourceFile } = ts.createSourceFile(outFile, source);
  const isStringLiteralLike = (node) =>
    isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node);

  const actualBundles = new Map();
  const actualManifest = new Map();
  for (const statement of sourceFile.statements) {
    if (!isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!isIdentifier(declaration.name) || !declaration.initializer) {
        continue;
      }
      if (
        declaration.name.text.endsWith('_HTML') &&
        isStringLiteralLike(declaration.initializer)
      ) {
        actualBundles.set(declaration.name.text, declaration.initializer.text);
      }
      if (
        declaration.name.text === 'UI_BUNDLES' &&
        isObjectLiteralExpression(declaration.initializer)
      ) {
        for (const property of declaration.initializer.properties) {
          if (
            isPropertyAssignment(property) &&
            isStringLiteralLike(property.name) &&
            isIdentifier(property.initializer)
          ) {
            actualManifest.set(property.name.text, property.initializer.text);
          }
        }
      }
    }
  }
  ts.close();

  const expectedBundles = new Map(
    manifest.map(({ file, name }) => [
      name,
      readFileSync(join(distDir, file), 'utf8'),
    ])
  );
  const expectedManifest = new Map(
    manifest.map(({ file, name }) => [file, name])
  );
  const stale = [];
  for (const [name, html] of expectedBundles) {
    if (actualBundles.get(name) !== html) stale.push(name);
  }
  for (const name of actualBundles.keys()) {
    if (!expectedBundles.has(name)) stale.push(name);
  }
  for (const [file, name] of expectedManifest) {
    if (actualManifest.get(file) !== name) stale.push(file);
  }
  for (const file of actualManifest.keys()) {
    if (!expectedManifest.has(file)) stale.push(file);
  }
  if (stale.length > 0) {
    console.error(
      `[build:web] Committed UI bundles are stale: ${[...new Set(stale)].join(', ')}`
    );
    console.error('Run `npm run build:web` and commit src/ui-bundles.ts.');
    process.exit(1);
  }
  console.log(
    `[build:web] OK -- ${manifest.length} committed UI bundles are current.`
  );
} else {
  writeFileSync(outFile, parts.join('\n'));
}

const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
console.log(`\nBuilt ${entries.length} entries in ${elapsed}s.`);
console.log(`${checkOnly ? 'Verified' : 'Wrote'} ${outFile}:`);
for (const { file, size } of manifest) {
  console.log(`  - ${file}: ${size.toLocaleString()} chars`);
}
