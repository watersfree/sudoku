import { existsSync, rmSync } from 'node:fs';

for (const target of [
  new URL('../dist/', import.meta.url),
  new URL('../server.js', import.meta.url),
]) {
  if (existsSync(target)) {
    rmSync(target, { recursive: true, force: true });
  }
}
