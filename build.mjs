import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { header, CONFIG_BLOCK } from './scripts/header.mjs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

const result = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  target: 'safari15',
  write: false,
  legalComments: 'none',
  define: { CT_VERSION: JSON.stringify(version) },
});

mkdirSync('dist', { recursive: true });
const head = header(version);
writeFileSync('dist/clean-tube.user.js', head + CONFIG_BLOCK + result.outputFiles[0].text);
writeFileSync('dist/clean-tube.meta.js', head);
console.log(`built clean-tube ${version}`);
