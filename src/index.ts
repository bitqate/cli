#!/usr/bin/env node
import module from 'node:module';

if (!process.versions.bun) module.enableCompileCache?.();

import('./main')
  .then(({ run }) => run(process.argv.slice(2)))
  .then((code) => {
    process.exitCode = code;
  });
