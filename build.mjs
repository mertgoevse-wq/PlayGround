import { cpSync, mkdirSync, rmSync, statSync } from 'node:fs';
const source = new URL('./src/', import.meta.url);
const dest = new URL('./dist/', import.meta.url);
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(source, dest, { recursive: true });
if (!statSync(new URL('./dist/index.html', import.meta.url)).isFile()) throw new Error('Missing dist/index.html');
console.log('Built static game in dist/');
