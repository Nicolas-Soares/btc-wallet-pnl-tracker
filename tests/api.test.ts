import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { HDKey } from '@scure/bip32';
import { createApp } from '../src/app.ts';
import { WalletRepository } from '../src/db/wallets.ts';
import type { MempoolService } from '../src/services/mempool.ts';
import { SATS_PER_BTC } from '../src/services/pnl.ts';
import type { DiscoveredWalletData, MempoolTx, PricePoint } from '../src/types.ts';

const BIP84_TEST_ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';

function createMockMempool(dataByInput: Map<string, DiscoveredWalletData>) {
  const historical: PricePoint[] = [
    { time: 1768910400, USD: 150 },
    { time: 1766664000, USD: 100 },
  ];

  let networkCalls = 0;

  const service: MempoolService = {
    async discoverWalletData(addressOrXpub: string) {
      networkCalls++;
      return (
        dataByInput.get(addressOrXpub) ?? {
          kind: 'address',
          scriptType: null,
          addresses: [addressOrXpub],
          txs: [],
        }
      );
    },
    async fetchAddressTransactions(_address: string) {
      networkCalls++;
      return [];
    },
    async fetchCurrentBtcPriceUsd() {
      networkCalls++;
      return 150;
    },
    async fetchHistoricalPricesUsd() {
      networkCalls++;
      return historical;
    },
  };

  return { service, getNetworkCalls: () => networkCalls };
}

describe('REST API & SQLite Persistence', () => {
  it('supports adding/removing addresses and xpubs with ZERO Mempool calls, and fetches only on /api/portfolio', async () => {
    const addr = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const txs: MempoolTx[] = [
      {
        txid: 'tx-1',
        fee: 0,
        status: { confirmed: true, block_time: 1766664000 },
        vin: [
          {
            prevout: {
              scriptpubkey_address: '1Ext1111111111111111111111111111111',
              value: SATS_PER_BTC,
            },
          },
        ],
        vout: [{ scriptpubkey_address: addr, value: SATS_PER_BTC }],
      },
      {
        txid: 'tx-2',
        fee: 0,
        status: { confirmed: true, block_time: 1768910400 },
        vin: [
          {
            prevout: {
              scriptpubkey_address: '1Ext1111111111111111111111111111111',
              value: SATS_PER_BTC,
            },
          },
        ],
        vout: [{ scriptpubkey_address: addr, value: SATS_PER_BTC }],
      },
    ];

    const dataByInput = new Map<string, DiscoveredWalletData>([
      [addr, { kind: 'address', scriptType: null, addresses: [addr], txs }],
      [
        BIP84_TEST_ZPUB,
        {
          kind: 'zpub',
          scriptType: 'p2wpkh',
          addresses: ['bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'],
          txs: [],
        },
      ],
    ]);

    const repo = new WalletRepository(':memory:');
    const mock = createMockMempool(dataByInput);
    const app = createApp({ walletRepo: repo, mempool: mock.service });
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Reject invalid address/xpub offline
      const badRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: 'not-a-btc-address' }),
      });
      assert.equal(badRes.status, 400);

      // Add individual address + zpub -> ZERO Mempool network calls!
      const addRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: addr, label: 'Cold Vault' }),
      });
      assert.equal(addRes.status, 201);
      const added = (await addRes.json()) as {
        wallet: { id: number; address: string; label: string; kind: string };
      };
      assert.equal(added.wallet.kind, 'address');

      const addZpubRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: BIP84_TEST_ZPUB, label: 'Hardware HD' }),
      });
      assert.equal(addZpubRes.status, 201);
      const addedZpub = (await addZpubRes.json()) as {
        wallet: { id: number; kind: string };
      };
      assert.equal(addedZpub.wallet.kind, 'zpub');

      // Add Electrum 2FA Zpub 2-of-3 multisig -> ZERO Mempool calls!
      const zVersions = { private: 0x02aa7a99, public: 0x02aa7ed3 };
      const z1 = HDKey.fromMasterSeed(new Uint8Array(32).fill(11), zVersions).derive("m/1'").publicExtendedKey;
      const z2 = HDKey.fromMasterSeed(new Uint8Array(32).fill(12), zVersions).derive("m/1'").publicExtendedKey;
      const z3 = HDKey.fromMasterSeed(new Uint8Array(32).fill(13), zVersions).derive("m/1'").publicExtendedKey;

      const add2faRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: z1, cosigners: [z2, z3], label: 'Electrum 2FA' }),
      });
      assert.equal(add2faRes.status, 201);
      const added2fa = (await add2faRes.json()) as {
        wallet: { id: number; kind: string; address: string };
      };
      assert.equal(added2fa.wallet.kind, 'Zpub');
      assert.equal(added2fa.wallet.address.startsWith('Zpub2of3:'), true);

      // Duplicate rejected with 409 (including same 3 Zpubs in different order!)
      const dup2faRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: z3, cosigners: [z1, z2] }),
      });
      assert.equal(dup2faRes.status, 409);

      const dupRes = await fetch(`${base}/api/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: BIP84_TEST_ZPUB }),
      });
      assert.equal(dupRes.status, 409);

      // Verify ZERO Mempool calls occurred during adds!
      assert.equal(mock.getNetworkCalls(), 0);

      // Clean up 2FA wallet before portfolio assertion
      const del2fa = await fetch(`${base}/api/wallets/${added2fa.wallet.id}`, {
        method: 'DELETE',
      });
      assert.equal(del2fa.status, 204);

      // Only /api/portfolio triggers Mempool calls
      const portfolioRes = await fetch(`${base}/api/portfolio`);
      assert.equal(portfolioRes.status, 200);
      const portfolio = (await portfolioRes.json()) as {
        walletCount: number;
        totalHoldingsBtc: number;
        totalPnlUsd: number;
        wallets: Array<{ kind: string; totalPnlUsd: number }>;
      };
      assert.equal(portfolio.walletCount, 2);
      assert.equal(portfolio.totalHoldingsBtc, 2);
      assert.equal(portfolio.totalPnlUsd, 50);
      assert.equal(portfolio.wallets[1]?.kind, 'zpub');

      const callsAfterPortfolio = mock.getNetworkCalls();
      assert.ok(callsAfterPortfolio > 0);

      // Renaming or clearing a wallet label updates SQLite with ZERO Mempool calls
      const renameRes = await fetch(`${base}/api/wallets/${added.wallet.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: '  Renamed Vault  ' }),
      });
      assert.equal(renameRes.status, 200);
      const renamed = (await renameRes.json()) as {
        wallet: { id: number; label: string | null };
      };
      assert.equal(renamed.wallet.label, 'Renamed Vault');
      assert.equal(repo.getWalletById(added.wallet.id)?.label, 'Renamed Vault');

      const clearLabelRes = await fetch(`${base}/api/wallets/${added.wallet.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: '   ' }),
      });
      assert.equal(clearLabelRes.status, 200);
      const cleared = (await clearLabelRes.json()) as {
        wallet: { id: number; label: string | null };
      };
      assert.equal(cleared.wallet.label, null);

      const badPatchIdRes = await fetch(`${base}/api/wallets/abc`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Test' }),
      });
      assert.equal(badPatchIdRes.status, 400);

      const badPatchLabelRes = await fetch(`${base}/api/wallets/${added.wallet.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 123 }),
      });
      assert.equal(badPatchLabelRes.status, 400);

      const missingPatchRes = await fetch(`${base}/api/wallets/999999`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Missing' }),
      });
      assert.equal(missingPatchRes.status, 404);
      assert.equal(mock.getNetworkCalls(), callsAfterPortfolio);

      // Deleting wallets triggers ZERO Mempool calls
      const delRes = await fetch(`${base}/api/wallets/${added.wallet.id}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 204);
      assert.equal(mock.getNetworkCalls(), callsAfterPortfolio);
    } finally {
      server.close();
      repo.close();
    }
  });

  it('persists wallet addresses and xpubs in SQLite across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'btc-pnl-test-'));
    const dbFile = join(dir, 'wallets.db');

    try {
      const repo1 = new WalletRepository(dbFile);
      repo1.addWallet(BIP84_TEST_ZPUB, 'Ledger');
      repo1.close();

      const repo2 = new WalletRepository(dbFile);
      const wallets = repo2.listWallets();
      assert.equal(wallets.length, 1);
      assert.equal(wallets[0]?.address, BIP84_TEST_ZPUB);
      assert.equal(wallets[0]?.label, 'Ledger');
      repo2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
