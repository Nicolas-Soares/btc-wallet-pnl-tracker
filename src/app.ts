import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WalletRepository } from './db/wallets.ts';
import { findPriceAtTimestamp, type MempoolService } from './services/mempool.ts';
import { calculatePortfolioPnL } from './services/pnl.ts';
import type { DiscoveredWalletData } from './types.ts';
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
    const providers = mempool.getProviderInfo?.() ?? {
      blockchain: 'Mempool.space',
      prices: 'Mempool.space',
    };
    res.json({
      status: 'ok',
      provider: providers.blockchain,
      providers,
    });
  });

  app.get('/api/wallets', (_req, res) => {
    const wallets = walletRepo.listWallets();
    res.json({ wallets });
  });

  app.post('/api/wallets', (req, res) => {
    try {
      const body = req.body as
        | { address?: unknown; cosigners?: unknown; label?: unknown }
        | undefined;
      const rawAddress = typeof body?.address === 'string' ? body.address : '';
      const rawLabel = typeof body?.label === 'string' ? body.label : null;
      const rawCosigners = Array.isArray(body?.cosigners)
        ? body.cosigners.filter((c): c is string => typeof c === 'string')
        : undefined;

      // Offline validation only — never call Mempool.space on wallet creation
      const formatCheck = validateBitcoinAddressFormat(rawAddress, rawCosigners);
      if (!formatCheck.valid || !formatCheck.normalized || !formatCheck.kind) {
        res.status(400).json({ error: formatCheck.error ?? 'Invalid Bitcoin address or xpub.' });
        return;
      }

      const normalizedAddress = formatCheck.normalized;

      const existing = walletRepo.getWalletByAddress(normalizedAddress);
      if (existing) {
        res.status(409).json({ error: 'This Bitcoin wallet is already tracked.' });
        return;
      }

      const created = walletRepo.addWallet(normalizedAddress, rawLabel);
      res.status(201).json({
        wallet: {
          ...created,
          kind: formatCheck.kind,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to add wallet.';
      res.status(500).json({ error: message });
    }
  });

  app.patch('/api/wallets/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid wallet ID.' });
      return;
    }

    const body = req.body as { label?: unknown } | undefined;
    const rawLabel = body?.label;
    if (rawLabel !== undefined && rawLabel !== null && typeof rawLabel !== 'string') {
      res.status(400).json({ error: 'Label must be a string or null.' });
      return;
    }

    const updated = walletRepo.updateWalletLabel(id, rawLabel ?? null);
    if (!updated) {
      res.status(404).json({ error: 'Wallet not found.' });
      return;
    }

    res.json({ wallet: updated });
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

      const discoveredByWalletId = new Map<number, DiscoveredWalletData>();

      if (wallets.length > 0) {
        // Discover wallets sequentially to stay polite to Mempool.space public rate limits
        for (const wallet of wallets) {
          const discovered = await mempool.discoverWalletData(wallet.address);
          discoveredByWalletId.set(wallet.id, discovered);
        }
      }

      const priceLookup = (blockTime: number) =>
        findPriceAtTimestamp(historicalPrices, blockTime, currentBtcPriceUsd);

      const summary = calculatePortfolioPnL(
        wallets,
        discoveredByWalletId,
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
