// Puts everything that a Raspberry Pi needs into release/dsignos-player.tar.gz. Run it through
// `pnpm player:package`, which builds the player first.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const release = path.join(root, 'release');
const target = path.join(release, 'dsignos-player');

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(path.join(root, 'apps/player-agent/dist'), path.join(target, 'agent'), {
  recursive: true,
});
await cp(path.join(root, 'apps/player-renderer/dist'), path.join(target, 'renderer'), {
  recursive: true,
});
await cp(path.join(root, 'deploy/player'), path.join(target, 'system'), { recursive: true });
await cp(path.join(target, 'system/install.sh'), path.join(target, 'install.sh'));
await rm(path.join(target, 'system/install.sh'));
execFileSync('tar', ['-czf', 'dsignos-player.tar.gz', 'dsignos-player'], { cwd: release });
console.log('Created release/dsignos-player.tar.gz');
