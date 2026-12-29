#!/usr/bin/env bash
# Runs the same checks as ci.yml and the build job in mcp-server.yml, cheapest first.
# Change them together. CI also builds the MCP server on Node 22 and 24.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run lint
npm run format:check
npm run type-check
npm run lint:api
npm run lint:claude
npm run lint:deps -- --no-exit-code
node scripts/security-exception.mjs --offline
npm audit --audit-level=critical --omit=dev

npm run test:automation-policy
npm test
npm run test:cd-artwork

npm run test:zod3-backport
npm run test:docs
npm run docs:check
npm run docs:validate
npm run docs:links
npm ci --prefix docs-site --ignore-scripts
npm run www:build

npm run build
npm run build:cd-artwork

npm ci --prefix mcp-server
npm --prefix mcp-server run build
npm --prefix mcp-server test
(cd mcp-server && node scripts/check-docs.mjs && npm pack --dry-run)

# release-please owns this version. A bump by hand makes the two files disagree.
node -e '
  const pkg = require("./mcp-server/package.json").version;
  const manifest = require("./.release-please-manifest.json")["mcp-server"];
  if (pkg !== manifest) {
    console.error("mcp-server is " + pkg + " but the release manifest says " + manifest);
    process.exit(1);
  }
'
