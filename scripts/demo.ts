/**
 * One command to start the demo:
 *
 *   npm run demo
 *
 * If there is no .env yet (fresh clone), this first runs the testnet setup
 * (throwaway keys, friendbot funding, SAC deployment, mint) and then starts
 * the seller server. Existing .env files are used as-is.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ENV_PATH = resolve(ROOT, '.env');

if (!existsSync(ENV_PATH)) {
  console.log('No .env found — provisioning throwaway testnet keys first…\n');
  const { setupTestnet } = await import('./setup-testnet.js');
  await setupTestnet();
  console.log('');
}

const { startServer } = await import('../src/demo/server.js');
await startServer();
