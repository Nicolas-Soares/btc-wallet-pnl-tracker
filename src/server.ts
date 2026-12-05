import { resolve } from 'node:path';
import { createApp } from './app.ts';
import { WalletRepository } from './db/wallets.ts';
import { MempoolClient } from './services/mempool.ts';

const port = Number(process.env.PORT ?? 3000);
const dbPath = resolve(process.env.DB_PATH ?? './data/wallets.db');
const mempoolBaseUrl = process.env.MEMPOOL_API_BASE_URL ?? 'https://mempool.space/api';
const esploraBaseUrl = process.env.ESPLORA_API_BASE_URL?.trim() || mempoolBaseUrl;
const parsedGapLimit = Number(process.env.MEMPOOL_GAP_LIMIT);
const mempoolGapLimit =
  Number.isInteger(parsedGapLimit) && parsedGapLimit > 0 ? parsedGapLimit : 20;

const walletRepo = new WalletRepository(dbPath);
const mempool = new MempoolClient(esploraBaseUrl, mempoolGapLimit, {
  pricesBaseUrl: mempoolBaseUrl,
});
const app = createApp({ walletRepo, mempool });

const server = app.listen(port, () => {
  console.log(`Bitcoin PnL Tracker running at http://localhost:${port}`);
});

function shutdown() {
  server.close(() => {
    walletRepo.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
