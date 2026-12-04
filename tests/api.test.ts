import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { WalletRepository } from '../src/db/wallets.ts';
import type { MempoolService } from '../src/services/mempool.ts';
import { SATS_PER_BTC } from '../src/services/pnl.ts';
import type { MempoolTx, PricePoint } from '../src/types.ts';

function createMockMempool(txsByAddress: Map<string, MempoolTx[]>): MempoolService {
  const historical: PricePoint[] = [
    { time: 1768910400, USD: 150 }, // 2026-01-20T12:00:00Z
    { time: 1766664000, USD: 100 }, // 2025-12-25T12:00:00Z
  ];

  return {
    async validateAddressOnline(address: string) {
      if (address.endsWith('bad')) {
        return { valid: false, error: 'Invalid checksum.' };
      }
      return { valid: true };
    },
    async fetchAddressTransactions(address: string) {
      return txsByAddress.get(address) ?? [];
    },
    async fetchCurrentBtcPriceUsd() {
      return 150;
    },
    async fetchHistoricalPricesUsd() {
      return historical;
    },
  };
}

describe('REST API & SQLite Persistence', () => {
  it('supports wallet CRUD, validation, duplicate rejection, and portfolio PnL calculation', async () => {
    const addr = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const txsByAddress = new Map<string, MempoolTx[]>([
      [
        addr,
        [
          {
            txid: 'tx-1',
            fee: 0,
            status: { confirmed: true, block_time: 1766664000 },
            vin: [{ prevout: { scriptpubkey_address: '1Ext1111111111111111111111111111111', value: SATS_PER_BTC } }],
            vout: [{ scriptpubkey_address: addr, value: SATS_PER_BTC }],
          },
          {
            txid: 'tx-2',
            fee: 0,
            status: { confirmed: true, block_time: 1768910400 },
            vin: [{ prevout: { scriptpubkey_address: '1Ext1111111111111111111111111111111', value: SATS_PER_BTC } }],
            vout: [{ scriptpubkey_address: addr, value: SATS_PER_BTC }],
          },
        ],
      ],
    ]);

    const repo = new WalletRepository(':memory:');
    const app = createApp({ walletRepo: repo, mempool: createMockMempool(txsByAddress) });
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Health check
      const healthRes = await fetch(`${base}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { status: string; provider: string };
      assert.equal(health.status, 'ok');
      assert.equal(health.provider, 'mempool.space');

      // Reject invalid address
      const badRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: 'not-a-btc-address' }),
      });
      assert.equal(badRes.status, 400);

      // Add valid wallet
      const addRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: addr, label: 'Cold Vault' }),
      });
      assert.equal(addRes.status, 201);
      const added = (await addRes.json()) as { wallet: { id: number; address: string; label: string } };
      assert.equal(added.wallet.address, addr);
      assert.equal(added.wallet.label, 'Cold Vault');

      // Duplicate rejected with 409
      const dupRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: addr }),
      });
      assert.equal(dupRes.status, 409);

      // Portfolio returns accurate PnL
      const portfolioRes = await fetch(`${base}/api/portfolio`);
      assert.equal(portfolioRes.status, 200);
      const portfolio = (await portfolioRes.json()) as {
        walletCount: number;
        totalHoldingsBtc: number;
        totalPnlUsd: number;
        wallets: Array<{ totalPnlUsd: number }>;
      };
      assert.equal(portfolio.walletCount, 1);
      assert.equal(portfolio.totalHoldingsBtc, 2);
      assert.equal(portfolio.totalPnlUsd, 50);
      assert.equal(portfolio.wallets[0]?.totalPnlUsd, 50);

      // Delete wallet
      const delRes = await fetch(`${base}/api/wallets/${added.wallet.id}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 204);

      const listRes = await fetch(`${base}/api/wallets`);
      const listed = (await listRes.json()) as { wallets: unknown[] };
      assert.equal(listed.wallets.length, 0);
    } finally {
      server.close();
      repo.close();
    }
  });

  it('persists wallet addresses in SQLite across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'btc-pnl-test-'));
    const dbFile = join(dir, 'wallets.db');
    const addr = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';

    try {
      const repo1 = new WalletRepository(dbFile);
      repo1.addWallet(addr, 'Genesis');
      repo1.close();

      const repo2 = new WalletRepository(dbFile);
      const wallets = repo2.listWallets();
      assert.equal(wallets.length, 1);
      assert.equal(wallets[0]?.address, addr);
      assert.equal(wallets[0]?.label, 'Genesis');
      repo2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
