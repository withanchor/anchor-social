// Writes the seller's config for this server, then runs `sell start`.
//
// Behind Traefik, a buyer's address arrives in X-Forwarded-For. The seller
// believes that header only from the addresses in limits.forwardedFrom,
// so Traefik's address on the shared network is looked up at each start:
// it can change when Traefik is recreated. If the lookup fails, every
// buyer counts as Traefik and shares one limit: stricter, never looser.
import { readFileSync, writeFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { spawn } from 'node:child_process';

const config = JSON.parse(readFileSync('/app/seller.json', 'utf8'));
config.upstream.url = process.env.UPSTREAM_URL ?? 'http://anchor-social-api:4030';
config.listen = { host: '0.0.0.0', port: 4021 };

// SELLER_NETWORK=base-mainnet sells for real funds (PayAI settles there);
// left empty, the network in seller.json (Base Sepolia).
if (process.env.SELLER_NETWORK) {
  config.network = process.env.SELLER_NETWORK;
  if (config.network !== 'base-sepolia') config.realFunds = true;
}

const front = process.env.FRONT_HOST ?? 'dokploy-traefik';
let fronts = [];
try {
  fronts = (await lookup(front, { all: true })).map((entry) => entry.address);
} catch {
  console.error(`seller-start: could not look up ${front}; all buyers share one limit until the next start`);
}
config.limits.forwardedFrom = fronts.length > 0 ? fronts : ['127.0.0.1'];
console.log(`seller-start: trusting X-Forwarded-For from ${config.limits.forwardedFrom.join(', ')}`);

// On test networks the sales ledger is kept beside this file, in /data.
writeFileSync('/data/seller.json', JSON.stringify(config, null, 2) + '\n');

const child = spawn('node', ['/anchor/packages/cli/src/main.ts', 'sell', 'start', '--config', '/data/seller.json'], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
