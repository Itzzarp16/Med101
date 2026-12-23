// Copies the live API code into the Firebase function folders before each deploy,
// so there is only one version of it to maintain.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

for (const dir of ['backup/node/app', 'backup/python/app']) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(`${dir}/src/data`, { recursive: true });
  cpSync('api', `${dir}/api`, { recursive: true, filter: (p) => !p.includes('__pycache__') });
  cpSync('src/data/examSchedule.json', `${dir}/src/data/examSchedule.json`);
}
