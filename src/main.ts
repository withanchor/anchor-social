/**
 * Starts the social-data API.
 *
 * MONID_API_KEY   Monid's API key. Set it in the terminal (or the host's
 *                 secret store) that runs this; it is read from the
 *                 environment only, and never written, printed or logged.
 * PORT            default 4030. HOST default 127.0.0.1: only the seller,
 *                 on the same machine, should reach this API.
 */
import { createSocialApi } from './server.ts';

const WALLET_VARIABLES = ['EVM_PRIVATE_KEY', 'EVM_PRIVATE_KEY_MAINNET'];

function main(): void {
  for (const name of WALLET_VARIABLES) {
    if (process.env[name]) {
      console.error(`refusing to start: ${name} is set. This API holds no wallet key; start it in a terminal without one.`);
      process.exit(1);
    }
  }
  const apiKey = process.env.MONID_API_KEY;
  if (!apiKey || apiKey.trim() === '') {
    console.error('MONID_API_KEY is not set. Set it in this terminal, then start again. It is read from the environment only.');
    process.exit(1);
  }
  const port = Number(process.env.PORT ?? 4030);
  const host = process.env.HOST ?? '127.0.0.1';
  const { server, spending } = createSocialApi({ apiKey: apiKey.trim(), monidBaseUrl: process.env.MONID_API_URL });
  server.listen(port, host, () => {
    const address = server.address();
    const at = typeof address === 'object' && address ? `http://${address.address}:${address.port}` : `${host}:${port}`;
    console.log(`social API on ${at}; Monid key read from MONID_API_KEY (not shown)`);
  });
  const stop = () => {
    console.log(JSON.stringify({ stopping: true, totalRuns: spending.runs, totalUsd: Number(spending.usd.toFixed(6)) }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main();
