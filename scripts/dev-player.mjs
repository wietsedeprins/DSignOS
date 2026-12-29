// Runs the real player software on this computer, with a browser window as its screen:
//   pnpm player:dev [address of DSignOS]
// It remembers its pairing and its content in .player/. Remove that directory to start again.
import { spawn } from 'node:child_process';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const server = process.argv[2] ?? 'http://localhost:4000';

const player = spawn(
  process.execPath,
  ['--disable-warning=ExperimentalWarning', path.join(root, 'apps/player-agent/dist/agent.mjs')],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      DSIGNOS_SERVER: server,
      DSIGNOS_STATE_DIR: path.join(root, '.player'),
      DSIGNOS_RENDERER_DIR: path.join(root, 'apps/player-renderer/dist'),
    },
  },
);
player.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => player.kill(signal));
console.log('Open http://127.0.0.1:8750 in a browser. That window is the screen.');
