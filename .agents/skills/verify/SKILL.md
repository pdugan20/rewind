---
name: verify
description: Check a Rewind change before a pull request, with one command and a look at any docs or site page it touched.
---

# Verify a change

1. Run `npm run verify`. It runs what CI runs, on your current Node version.
2. If you changed an endpoint, start `npm run dev` and request it. Compare the response with its schema.
3. If you changed a page, look at it in a browser.

| Changed                    | Look at                                                      |
| -------------------------- | ------------------------------------------------------------ |
| `docs-mintlify/`           | The page in `npm run docs:dev`, and its place in the sidebar |
| `docs-site/`               | The page in `npm run www:dev`, at phone and desktop widths   |
| An MCP card or tool result | The card in `npm --prefix mcp-server run dev:workbench`      |

4. Report what ran, what you looked at and what you skipped. Don't deploy, run a remote migration or call the live
   admin API to test something.
