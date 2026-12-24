#!/usr/bin/env node

import('./lsp.ts')
  .then(({ createLanguageServer }) => createLanguageServer({ configDir: process.cwd() }).start())
  .catch(error => {
    process.stderr.write((error instanceof Error ? error.stack : String(error)) + '\n')
    process.exitCode = 1
  })
