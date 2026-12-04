import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WalletRepository } from './db/wallets.ts';
import { findPriceAtTimestamp, type MempoolService } from './services/mempool.ts';
import { calculatePortfolioPnL } from './services/pnl.ts';
import type { MempoolTx } from './types.ts';
import { validateBitcoinAddressFormat } from './utils/address.ts';

export interface AppDependencies {
  walletRepo: WalletRepository;
  mempool: MempoolService;
  publicDir?: string;
}

const DEFAULT_PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp({ walletRepo, mempool, publicDir = DEFAULT_PUBLIC_DIR }: AppDependencies) {
  const app = express();

  app.use(express.json());
  app.use(express.static(publicDir));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      provider: 'mempool.space',
    });
  });

  app.get('/api/wallets', (_req, res) => {
    const wallets = walletRepo.listWallets();
    res.json({ wallets });
  });

  app.post('/api/wallets', async (req, res) => {
    try {
      const body = req.body as { address?: unknown; label?: unknown } | undefined;
      const rawAddress = typeof body?.address === 'string' ? body.address : '';
      const rawLabel = typeof body?.label === 'string' ? body.label : null;

      const formatCheck = validateBitcoinAddressFormat(rawAddress);
      if (!formatCheck.valid || !formatCheck.normalized) {
        res.status(400).json({ error: formatCheck.error ?? 'Invalid Bitcoin address.' });
        return;
      }

      const normalizedAddress = formatCheck.normalized;

      const existing = walletRepo.getWalletByAddress(normalizedAddress);
      if (existing) {
        res.status(409).json({ error: 'This Bitcoin wallet address is already tracked.' });
        return;
      }

      const onlineCheck = await mempool.validateAddressOnline(normalizedAddress);
      if (!onlineCheck.valid) {
        res.status(400).json({ error: onlineCheck.error ?? 'Invalid Bitcoin address.' });
        return;
      }

      const created = walletRepo.addWallet(normalizedAddress, rawLabel);
      res.status(201).json({ wallet: created });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to add wallet.';
      res.status(502).json({ error: message });
    }
  });

  app.delete('/api/wallets/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid wallet ID.' });
      return;
    }

    const removed = walletRepo.removeWallet(id);
    if (!removed) {
      res.status(404).json({ error: 'Wallet not found.' });
      return;
    }

    res.status(204).end();
  });

  app.get('/api/portfolio', async (_req, res) => {
    try {
      const wallets = walletRepo.listWallets();

      const [currentBtcPriceUsd, historicalPrices] = await Promise.all([
        mempool.fetchCurrentBtcPriceUsd(),
        wallets.length > 0 ? mempool.fetchHistoricalPricesUsd() : Promise.resolve([]),
      ]);

      const txsByAddress = new Map<string, MempoolTx[]>();

      if (wallets.length > 0) {
        const txResults = await Promise.all(
          wallets.map(async (wallet) => {
            const txs = await mempool.fetchAddressTransactions(wallet.address);
            return [wallet.address, txs] as const;
          })
        );

        for (const [address, txs] of txResults) {
          txsByAddress.set(address, txs);
        }
      }

      const priceLookup = (blockTime: number) =>
        findPriceAtTimestamp(historicalPrices, blockTime, currentBtcPriceUsd);

      const summary = calculatePortfolioPnL(
        wallets,
        txsByAddress,
        priceLookup,
        currentBtcPriceUsd
      );

      res.json(summary);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load portfolio data.';
      res.status(502).json({ error: message });
    }
  });

  return app;
}
