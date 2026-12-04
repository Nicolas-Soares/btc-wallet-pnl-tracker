import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findPriceAtTimestamp } from '../src/services/mempool.ts';
import { calculatePortfolioPnL, calculateWalletPnL, SATS_PER_BTC } from '../src/services/pnl.ts';
import type { MempoolTx, PricePoint, WalletRecord } from '../src/types.ts';
import { validateBitcoinAddressFormat } from '../src/utils/address.ts';

function makeWallet(id: number, address: string, label: string | null = null): WalletRecord {
  return {
    id,
    address,
    label,
    createdAt: '2026-01-01 00:00:00',
  };
}

function makeTx(params: {
  txid: string;
  blockTime: number;
  confirmed?: boolean;
  feeSats?: number;
  inputs: Array<{ address: string; sats: number }>;
  outputs: Array<{ address: string; sats: number }>;
}): MempoolTx {
  return {
    txid: params.txid,
    fee: params.feeSats ?? 0,
    status: {
      confirmed: params.confirmed ?? true,
      block_time: params.blockTime,
    },
    vin: params.inputs.map((inp) => ({
      prevout: {
        scriptpubkey_address: inp.address,
        value: inp.sats,
      },
    })),
    vout: params.outputs.map((out) => ({
      scriptpubkey_address: out.address,
      value: out.sats,
    })),
  };
}

describe('validateBitcoinAddressFormat', () => {
  it('accepts valid mainnet address formats', () => {
    assert.equal(validateBitcoinAddressFormat('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa').valid, true);
    assert.equal(validateBitcoinAddressFormat('3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy').valid, true);
    assert.equal(
      validateBitcoinAddressFormat('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4').valid,
      true
    );
    assert.equal(
      validateBitcoinAddressFormat(
        'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
      ).valid,
      true
    );
  });

  it('normalizes uppercase Bech32 addresses to lowercase', () => {
    const res = validateBitcoinAddressFormat('BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4');
    assert.equal(res.valid, true);
    assert.equal(res.normalized, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
  });

  it('rejects extended public keys and invalid strings', () => {
    const xpub = validateBitcoinAddressFormat('xpub6CUGRUonZSQ4TWtTMmzXdrXDtypWKiKrhko4egpiMZbpiaQL2jkwSB1icqYh2cfDfVxdx4df189oLKnC5fSwqPfgyP3hooxujYzAu3fDVmz');
    assert.equal(xpub.valid, false);
    assert.match(xpub.error ?? '', /Extended public keys/i);

    assert.equal(validateBitcoinAddressFormat('').valid, false);
    assert.equal(validateBitcoinAddressFormat('0x742d35Cc6634C0532925a3b844Bc454e4438f44e').valid, false);
  });
});

describe('findPriceAtTimestamp', () => {
  const pricesDesc: PricePoint[] = [
    { time: 1700003600, USD: 40000 },
    { time: 1700000000, USD: 35000 },
    { time: 1699996400, USD: 30000 },
  ];

  it('returns exact and nearest timestamps via binary search', () => {
    assert.equal(findPriceAtTimestamp(pricesDesc, 1700000000, 50000), 35000);
    assert.equal(findPriceAtTimestamp(pricesDesc, 1700000500, 50000), 35000);
    assert.equal(findPriceAtTimestamp(pricesDesc, 1700003400, 50000), 40000);
    assert.equal(findPriceAtTimestamp(pricesDesc, 1690000000, 50000), 30000);
    assert.equal(findPriceAtTimestamp(pricesDesc, 1800000000, 50000), 50000);
    assert.equal(findPriceAtTimestamp(pricesDesc, 0, 50000), 50000);
  });
});

describe('Average Cost Basis PnL Engine', () => {
  it('matches the user example: buy 1 BTC @ $100 + buy 1 BTC @ $150 = $50 PnL at $150 spot', () => {
    const addr = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const wallet = makeWallet(1, addr, 'Main');

    const t1 = Math.floor(Date.parse('2025-12-25T12:00:00Z') / 1000);
    const t2 = Math.floor(Date.parse('2026-01-20T12:00:00Z') / 1000);

    const txs: MempoolTx[] = [
      makeTx({
        txid: 'tx-buy-1',
        blockTime: t1,
        inputs: [{ address: '1ExternalExchange1111111111111111111', sats: 2 * SATS_PER_BTC }],
        outputs: [{ address: addr, sats: 1 * SATS_PER_BTC }],
      }),
      makeTx({
        txid: 'tx-buy-2',
        blockTime: t2,
        inputs: [{ address: '1ExternalExchange1111111111111111111', sats: 2 * SATS_PER_BTC }],
        outputs: [{ address: addr, sats: 1 * SATS_PER_BTC }],
      }),
    ];

    const prices = new Map<number, number>([
      [t1, 100],
      [t2, 150],
    ]);

    const resAt150 = calculateWalletPnL(
      wallet,
      txs,
      (ts) => prices.get(ts) ?? 150,
      150,
      new Set([addr])
    );

    assert.equal(resAt150.holdingsBtc, 2);
    assert.equal(resAt150.costBasisUsd, 250);
    assert.equal(resAt150.averageBuyPriceUsd, 125);
    assert.equal(resAt150.currentValueUsd, 300);
    assert.equal(resAt150.realizedPnlUsd, 0);
    assert.equal(resAt150.unrealizedPnlUsd, 50);
    assert.equal(resAt150.totalPnlUsd, 50);

    const resAt200 = calculateWalletPnL(
      wallet,
      txs,
      (ts) => prices.get(ts) ?? 200,
      200,
      new Set([addr])
    );
    assert.equal(resAt200.totalPnlUsd, 150);
  });

  it('computes realized & unrealized PnL with partial sells and change outputs', () => {
    const addr = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const wallet = makeWallet(1, addr);

    const t1 = 1700000000;
    const t2 = 1700100000;
    const t3 = 1700200000;

    // Buy 1 BTC @ $100, Buy 1 BTC @ $200 (avg cost = $150),
    // Spend 2 BTC UTXO sending 1 BTC to external + 1 BTC change back to self (net sell = 1 BTC @ $250)
    const txs: MempoolTx[] = [
      makeTx({
        txid: 'tx1',
        blockTime: t1,
        inputs: [{ address: '1Ext1111111111111111111111111111111', sats: 1 * SATS_PER_BTC }],
        outputs: [{ address: addr, sats: 1 * SATS_PER_BTC }],
      }),
      makeTx({
        txid: 'tx2',
        blockTime: t2,
        inputs: [{ address: '1Ext1111111111111111111111111111111', sats: 1 * SATS_PER_BTC }],
        outputs: [{ address: addr, sats: 1 * SATS_PER_BTC }],
      }),
      makeTx({
        txid: 'tx3',
        blockTime: t3,
        inputs: [{ address: addr, sats: 2 * SATS_PER_BTC }],
        outputs: [
          { address: '1Buyer11111111111111111111111111111', sats: 1 * SATS_PER_BTC },
          { address: addr, sats: 1 * SATS_PER_BTC }, // change back to self
        ],
      }),
    ];

    const priceMap = new Map([
      [t1, 100],
      [t2, 200],
      [t3, 250],
    ]);

    // Current spot price = $300
    const res = calculateWalletPnL(
      wallet,
      txs,
      (ts) => priceMap.get(ts) ?? 300,
      300,
      new Set([addr])
    );

    assert.equal(res.holdingsBtc, 1);
    assert.equal(res.costBasisUsd, 150);
    assert.equal(res.realizedPnlUsd, 100); // sold 1 BTC @ $250 vs $150 avg cost
    assert.equal(res.unrealizedPnlUsd, 150); // remaining 1 BTC @ $300 vs $150 cost basis
    assert.equal(res.totalPnlUsd, 250);
  });

  it('excludes internal transfers between tracked wallets from Total Portfolio PnL', () => {
    const addrA = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const addrB = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';
    const walletA = makeWallet(1, addrA, 'Wallet A');
    const walletB = makeWallet(2, addrB, 'Wallet B');

    const t1 = 1700000000; // Buy 1 BTC into Wallet A @ $100
    const t2 = 1700100000; // Transfer 0.9999 BTC from Wallet A to Wallet B @ $500 (0.0001 BTC fee)

    const txBuy = makeTx({
      txid: 'tx-buy',
      blockTime: t1,
      inputs: [{ address: '1Exchange11111111111111111111111111', sats: 1 * SATS_PER_BTC }],
      outputs: [{ address: addrA, sats: 1 * SATS_PER_BTC }],
    });

    const txInternal = makeTx({
      txid: 'tx-internal',
      blockTime: t2,
      feeSats: 10_000, // 0.0001 BTC
      inputs: [{ address: addrA, sats: 1 * SATS_PER_BTC }],
      outputs: [{ address: addrB, sats: 99_990_000 }],
    });

    const txsByAddress = new Map<string, MempoolTx[]>([
      [addrA, [txBuy, txInternal]],
      [addrB, [txInternal]],
    ]);

    const priceMap = new Map([
      [t1, 100],
      [t2, 500],
    ]);

    // Current price = $200
    const portfolio = calculatePortfolioPnL(
      [walletA, walletB],
      txsByAddress,
      (ts) => priceMap.get(ts) ?? 200,
      200
    );

    // Portfolio should NOT realize a fake $400 gain on the internal transfer!
    assert.equal(portfolio.realizedPnlUsd, 0);
    assert.equal(portfolio.totalCostBasisUsd, 100);
    assert.equal(portfolio.totalHoldingsBtc, 0.9999);
    // Current value = 0.9999 * $200 = $199.98 -> Unrealized PnL = $99.98
    assert.equal(portfolio.totalCurrentValueUsd, 199.98);
    assert.equal(portfolio.unrealizedPnlUsd, 99.98);
    assert.equal(portfolio.totalPnlUsd, 99.98);

    // Transactions should be flagged as internal transfers
    const internalRows = portfolio.transactions.filter((t) => t.txid === 'tx-internal');
    assert.equal(internalRows.length, 2);
    assert.equal(internalRows.every((t) => t.isInternalTransfer), true);
  });
});
