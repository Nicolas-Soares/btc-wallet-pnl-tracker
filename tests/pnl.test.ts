import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findPriceAtTimestamp } from '../src/services/mempool.ts';
import { calculatePortfolioPnL, calculateWalletPnL, SATS_PER_BTC } from '../src/services/pnl.ts';
import type { DiscoveredWalletData, MempoolTx, PricePoint, WalletRecord } from '../src/types.ts';
import { HDKey } from '@scure/bip32';
import { validateBitcoinAddressFormat } from '../src/utils/address.ts';
import {
  deriveBitcoinAddress,
  deriveMultisigP2wshAddress,
  formatMultisigZpubDescriptor,
  parseExtendedPublicKey,
  parseMultisigZpubDescriptor,
} from '../src/utils/xpub.ts';

// Official BIP84 test vector zpub (mnemonic: "abandon ... about", m/84'/0'/0')
const BIP84_TEST_ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
// Official BIP44 test vector xpub (same mnemonic, m/44'/0'/0')
const BIP44_TEST_XPUB =
  'xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj';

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

describe('validateBitcoinAddressFormat & xpub derivation', () => {
  it('accepts valid mainnet individual addresses and xpub/zpub keys', () => {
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

    const zpubRes = validateBitcoinAddressFormat(BIP84_TEST_ZPUB);
    assert.equal(zpubRes.valid, true);
    assert.equal(zpubRes.kind, 'zpub');

    const xpubRes = validateBitcoinAddressFormat(BIP44_TEST_XPUB);
    assert.equal(xpubRes.valid, true);
    assert.equal(xpubRes.kind, 'xpub');
  });

  it('derives exact BIP84 and BIP44 test vector addresses', () => {
    const { hdKey: zKey } = parseExtendedPublicKey(BIP84_TEST_ZPUB);
    // BIP84 official first receive (0/0) and first change (1/0) addresses
    assert.equal(
      deriveBitcoinAddress(zKey, 0, 0, 'p2wpkh'),
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
    );
    assert.equal(
      deriveBitcoinAddress(zKey, 1, 0, 'p2wpkh'),
      'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el'
    );

    const { hdKey: xKey } = parseExtendedPublicKey(BIP44_TEST_XPUB);
    assert.equal(
      deriveBitcoinAddress(xKey, 0, 0, 'p2pkh'),
      '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA'
    );
  });

  it('validates and derives Electrum 2FA / P2WSH 2-of-3 Zpub multisig order-independently and strips whitespace', () => {
    const zpubVersions = { private: 0x02aa7a99, public: 0x02aa7ed3 };
    const k1 = HDKey.fromMasterSeed(new Uint8Array(32).fill(1), zpubVersions).derive("m/1'");
    const k2 = HDKey.fromMasterSeed(new Uint8Array(32).fill(2), zpubVersions).derive("m/1'");
    const k3 = HDKey.fromMasterSeed(new Uint8Array(32).fill(3), zpubVersions).derive("m/1'");

    const z1 = k1.publicExtendedKey;
    const z2 = k2.publicExtendedKey;
    const z3 = k3.publicExtendedKey;

    assert.equal(z1.startsWith('Zpub'), true);

    // Strips internal line wraps/spaces copied from Electrum Qt box
    const z1Wrapped = `${z1.slice(0, 38)}\n  ${z1.slice(38, 76)} \r\n${z1.slice(76)}`;
    const res1 = validateBitcoinAddressFormat(z1Wrapped, [z2, z3]);
    const res2 = validateBitcoinAddressFormat(z3, [z1, z2]);

    assert.equal(res1.valid, true);
    assert.equal(res1.kind, 'Zpub');
    // Order-independent canonical descriptor
    assert.equal(res1.normalized, res2.normalized);
    assert.equal(res1.normalized, formatMultisigZpubDescriptor([z2, z3, z1]));

    // Derives valid 62-char bc1q P2WSH address identically regardless of cosigner order
    const keysA = parseMultisigZpubDescriptor(res1.normalized!);
    const addrA = deriveMultisigP2wshAddress([k1, k2, k3], 0, 0, 2);
    const addrB = deriveMultisigP2wshAddress([k3, k1, k2], 0, 0, 2);
    const addrC = deriveMultisigP2wshAddress(keysA, 0, 0, 2);
    assert.equal(addrA.startsWith('bc1q'), true);
    assert.equal(addrA.length, 62);
    assert.equal(addrA, addrB);
    assert.equal(addrA, addrC);

    // Rejects missing cosigners or duplicate cosigner keys
    assert.equal(validateBitcoinAddressFormat(z1).valid, false);
    assert.equal(validateBitcoinAddressFormat(z1, [z1, z2]).valid, false);
  });

  it('normalizes uppercase Bech32 addresses and rejects private/invalid keys', () => {
    const res = validateBitcoinAddressFormat('BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4');
    assert.equal(res.valid, true);
    assert.equal(res.normalized, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');

    const badXpub = validateBitcoinAddressFormat('xpub1234invalidchecksum');
    assert.equal(badXpub.valid, false);

    const xprv = validateBitcoinAddressFormat(
      'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'
    );
    assert.equal(xprv.valid, false);
    assert.match(xprv.error ?? '', /Private keys/i);

    assert.equal(validateBitcoinAddressFormat('').valid, false);
    assert.equal(
      validateBitcoinAddressFormat('0x742d35Cc6634C0532925a3b844Bc454e4438f44e').valid,
      false
    );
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

  it('nets out change sent to a derived xpub change address (1/0) without creating a fake sell', () => {
    const wallet = makeWallet(1, BIP84_TEST_ZPUB, 'Hardware Wallet');
    const recv0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
    const change0 = 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el';

    const t1 = 1700000000;
    const t2 = 1700100000;

    // Receive 2 BTC on recv0 @ $100, then spend 2 BTC sending 0.5 BTC external + 1.5 BTC to change0 @ $200
    const txs: MempoolTx[] = [
      makeTx({
        txid: 'tx-recv',
        blockTime: t1,
        inputs: [{ address: '1Ext1111111111111111111111111111111', sats: 2 * SATS_PER_BTC }],
        outputs: [{ address: recv0, sats: 2 * SATS_PER_BTC }],
      }),
      makeTx({
        txid: 'tx-spend-with-change',
        blockTime: t2,
        inputs: [{ address: recv0, sats: 2 * SATS_PER_BTC }],
        outputs: [
          { address: '1Merchant11111111111111111111111111', sats: 0.5 * SATS_PER_BTC },
          { address: change0, sats: 1.5 * SATS_PER_BTC },
        ],
      }),
    ];

    const walletAddrs = new Set([recv0, change0]);
    const priceMap = new Map([
      [t1, 100],
      [t2, 200],
    ]);

    const res = calculateWalletPnL(
      wallet,
      txs,
      (ts) => priceMap.get(ts) ?? 300,
      300,
      walletAddrs,
      undefined,
      { kind: 'zpub', scriptType: 'p2wpkh', walletAddresses: walletAddrs }
    );

    // Only 0.5 BTC sold @ $200 (cost $50 -> realized PnL +$50); 1.5 BTC remains (cost $150 -> @ $300 = $450 -> unrealized +$300)
    assert.equal(res.holdingsBtc, 1.5);
    assert.equal(res.costBasisUsd, 150);
    assert.equal(res.realizedPnlUsd, 50);
    assert.equal(res.unrealizedPnlUsd, 300);
    assert.equal(res.totalPnlUsd, 350);
    assert.equal(res.derivedAddressCount, 2);
  });

  it('excludes internal transfers between tracked wallets from Total Portfolio PnL', () => {
    const addrA = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const addrB = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';
    const walletA = makeWallet(1, addrA, 'Wallet A');
    const walletB = makeWallet(2, addrB, 'Wallet B');

    const t1 = 1700000000;
    const t2 = 1700100000;

    const txBuy = makeTx({
      txid: 'tx-buy',
      blockTime: t1,
      inputs: [{ address: '1Exchange11111111111111111111111111', sats: 1 * SATS_PER_BTC }],
      outputs: [{ address: addrA, sats: 1 * SATS_PER_BTC }],
    });

    const txInternal = makeTx({
      txid: 'tx-internal',
      blockTime: t2,
      feeSats: 10_000,
      inputs: [{ address: addrA, sats: 1 * SATS_PER_BTC }],
      outputs: [{ address: addrB, sats: 99_990_000 }],
    });

    const discovered = new Map<number, DiscoveredWalletData>([
      [1, { kind: 'address', scriptType: null, addresses: [addrA], txs: [txBuy, txInternal] }],
      [2, { kind: 'address', scriptType: null, addresses: [addrB], txs: [txInternal] }],
    ]);

    const priceMap = new Map([
      [t1, 100],
      [t2, 500],
    ]);

    const portfolio = calculatePortfolioPnL(
      [walletA, walletB],
      discovered,
      (ts) => priceMap.get(ts) ?? 200,
      200
    );

    assert.equal(portfolio.realizedPnlUsd, 0);
    assert.equal(portfolio.totalCostBasisUsd, 100);
    assert.equal(portfolio.totalHoldingsBtc, 0.9999);
    assert.equal(portfolio.totalCurrentValueUsd, 199.98);
    assert.equal(portfolio.unrealizedPnlUsd, 99.98);
    assert.equal(portfolio.totalPnlUsd, 99.98);

    const [resA, resB] = portfolio.wallets;
    assert.ok(resA && resB);

    // Sender wallet should have zero holdings/cost basis and zero fake realized PnL
    assert.equal(resA.holdingsBtc, 0);
    assert.equal(resA.costBasisUsd, 0);
    assert.equal(resA.realizedPnlUsd, 0);
    assert.equal(resA.unrealizedPnlUsd, 0);
    assert.equal(resA.totalPnlUsd, 0);
    assert.equal(resA.totalPnlPercent, null);
    assert.equal(resA.totalSoldBtc, 0);

    // Receiver wallet should inherit sender's original $100 cost basis
    assert.equal(resB.holdingsBtc, 0.9999);
    assert.equal(resB.costBasisUsd, 100);
    assert.equal(resB.realizedPnlUsd, 0);
    assert.equal(resB.unrealizedPnlUsd, 99.98);
    assert.equal(resB.totalPnlUsd, 99.98);
    assert.equal(resB.totalBoughtBtc, 0);

    const internalRows = portfolio.transactions.filter((t) => t.txid === 'tx-internal');
    assert.equal(internalRows.length, 2);
    assert.equal(
      internalRows.every(
        (t) => t.type === 'INTERNAL' && t.isInternalTransfer && t.realizedPnlUsd === null
      ),
      true
    );
    const outRow = internalRows.find((t) => t.walletId === 1);
    const inRow = internalRows.find((t) => t.walletId === 2);
    assert.equal(outRow?.transferDirection, 'OUT');
    assert.equal(inRow?.transferDirection, 'IN');
  });

  it('keeps only external realized PnL when a wallet sweeps remaining balance internally at a lower price', () => {
    const addrA = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const addrB = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';
    const walletA = makeWallet(1, addrA, 'Electrum');
    const walletB = makeWallet(2, addrB, 'Cold Vault');

    const t1 = 1700000000;
    const t2 = 1700100000;
    const t3 = 1700200000;

    const txsA: MempoolTx[] = [
      makeTx({
        txid: 'tx-buy-a',
        blockTime: t1,
        inputs: [{ address: '1Exchange11111111111111111111111111', sats: 4_000_000 }],
        outputs: [{ address: addrA, sats: 4_000_000 }],
      }),
      makeTx({
        txid: 'tx-ext-sell-a',
        blockTime: t2,
        inputs: [{ address: addrA, sats: 4_000_000 }],
        outputs: [
          { address: '1Merchant11111111111111111111111111', sats: 500_000 },
          { address: addrA, sats: 3_500_000 },
        ],
      }),
    ];

    const txSweep = makeTx({
      txid: 'tx-sweep-a-to-b',
      blockTime: t3,
      feeSats: 10_000,
      inputs: [{ address: addrA, sats: 3_500_000 }],
      outputs: [{ address: addrB, sats: 3_490_000 }],
    });

    const discovered = new Map<number, DiscoveredWalletData>([
      [1, { kind: 'Zpub', scriptType: 'p2wsh', addresses: [addrA], txs: [...txsA, txSweep] }],
      [2, { kind: 'address', scriptType: null, addresses: [addrB], txs: [txSweep] }],
    ]);

    const priceMap = new Map([
      [t1, 100_000],
      [t2, 60_000],
      [t3, 50_000],
    ]);

    const portfolio = calculatePortfolioPnL(
      [walletA, walletB],
      discovered,
      (ts) => priceMap.get(ts) ?? 70_000,
      70_000
    );

    const [resA, resB] = portfolio.wallets;
    assert.ok(resA && resB);

    // Only the 0.005 BTC external sell ($300 proceeds - $500 cost = -$200) is realized on Electrum
    assert.equal(resA.holdingsBtc, 0);
    assert.equal(resA.costBasisUsd, 0);
    assert.equal(resA.realizedPnlUsd, -200);
    assert.equal(resA.unrealizedPnlUsd, 0);
    assert.equal(resA.totalPnlUsd, -200);
    assert.equal(resA.totalSoldBtc, 0.005);

    const sweepOutRow = resA.transactions.find((t) => t.txid === 'tx-sweep-a-to-b');
    assert.equal(sweepOutRow?.type, 'INTERNAL');
    assert.equal(sweepOutRow?.transferDirection, 'OUT');
    assert.equal(sweepOutRow?.realizedPnlUsd, null);

    // Cold Vault inherits the $3,500 remaining cost basis
    assert.equal(resB.holdingsBtc, 0.0349);
    assert.equal(resB.costBasisUsd, 3500);
    assert.equal(resB.realizedPnlUsd, 0);
    assert.equal(resB.unrealizedPnlUsd, -1057);
    assert.equal(resB.totalPnlUsd, -1057);

    // Wallet PnLs sum cleanly to Total Portfolio PnL
    assert.equal(portfolio.realizedPnlUsd, -200);
    assert.equal(portfolio.unrealizedPnlUsd, -1057);
    assert.equal(portfolio.totalPnlUsd, -1257);
  });

  it('carries cost basis chronologically across partial internal transfers, change, external sells, and return transfers', () => {
    const recvA = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
    const changeA = 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el';
    const addrB = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';

    const walletA = makeWallet(1, BIP84_TEST_ZPUB, 'Wallet A');
    const walletB = makeWallet(2, addrB, 'Wallet B');

    const t1 = 1700000000;
    const t2 = 1700100000;
    const t3 = 1700200000;
    const t4 = 1700300000;

    // 1. Wallet A buys 2 BTC @ $100
    const txBuyA = makeTx({
      txid: 'tx-1-buy-a',
      blockTime: t1,
      inputs: [{ address: '1Exchange11111111111111111111111111', sats: 2 * SATS_PER_BTC }],
      outputs: [{ address: recvA, sats: 2 * SATS_PER_BTC }],
    });

    // 2. Wallet A sends 1 BTC to Wallet B + 0.9999 BTC to changeA (0.0001 fee) @ $300
    const txAtoB = makeTx({
      txid: 'tx-2-a-to-b',
      blockTime: t2,
      feeSats: 10_000,
      inputs: [{ address: recvA, sats: 2 * SATS_PER_BTC }],
      outputs: [
        { address: addrB, sats: 1 * SATS_PER_BTC },
        { address: changeA, sats: 99_990_000 },
      ],
    });

    // 3. Wallet B sells 0.5 BTC externally @ $400
    const txSellB = makeTx({
      txid: 'tx-3-sell-b',
      blockTime: t3,
      inputs: [{ address: addrB, sats: 1 * SATS_PER_BTC }],
      outputs: [
        { address: '1Buyer11111111111111111111111111111', sats: 50_000_000 },
        { address: addrB, sats: 50_000_000 },
      ],
    });

    // 4. Wallet B returns remaining 0.5 BTC (0.4999 received, 0.0001 fee) back to Wallet A @ $500
    const txBtoA = makeTx({
      txid: 'tx-4-b-to-a',
      blockTime: t4,
      feeSats: 10_000,
      inputs: [{ address: addrB, sats: 50_000_000 }],
      outputs: [{ address: recvA, sats: 49_990_000 }],
    });

    const discovered = new Map<number, DiscoveredWalletData>([
      [
        1,
        {
          kind: 'zpub',
          scriptType: 'p2wpkh',
          addresses: [recvA, changeA],
          txs: [txBuyA, txAtoB, txBtoA],
        },
      ],
      [2, { kind: 'address', scriptType: null, addresses: [addrB], txs: [txAtoB, txSellB, txBtoA] }],
    ]);

    const priceMap = new Map([
      [t1, 100],
      [t2, 300],
      [t3, 400],
      [t4, 500],
    ]);

    const portfolio = calculatePortfolioPnL(
      [walletA, walletB],
      discovered,
      (ts) => priceMap.get(ts) ?? 200,
      200
    );

    const [resA, resB] = portfolio.wallets;
    assert.ok(resA && resB);

    assert.equal(resA.holdingsBtc, 1.4998);
    assert.equal(resA.costBasisUsd, 150);
    assert.equal(resA.realizedPnlUsd, 0);
    assert.equal(resA.unrealizedPnlUsd, 149.96);
    assert.equal(resA.totalPnlUsd, 149.96);

    assert.equal(resB.holdingsBtc, 0);
    assert.equal(resB.costBasisUsd, 0);
    assert.equal(resB.realizedPnlUsd, 150);
    assert.equal(resB.unrealizedPnlUsd, 0);
    assert.equal(resB.totalPnlUsd, 150);

    assert.equal(portfolio.totalHoldingsBtc, 1.4998);
    assert.equal(portfolio.totalCostBasisUsd, 150);
    assert.equal(portfolio.realizedPnlUsd, 150);
    assert.equal(portfolio.unrealizedPnlUsd, 149.96);
    assert.equal(portfolio.totalPnlUsd, 299.96);
  });

  it('treats single-address UTXO consolidation back to the same address as fee-only without fake sell', () => {
    const addr = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const wallet = makeWallet(1, addr, 'Single');

    const t1 = 1700000000;
    const t2 = 1700100000;
    const t3 = 1700200000;

    const txs: MempoolTx[] = [
      makeTx({
        txid: 'tx-in-1',
        blockTime: t1,
        inputs: [{ address: '1Ext1111111111111111111111111111111', sats: 1 * SATS_PER_BTC }],
        outputs: [{ address: addr, sats: 1 * SATS_PER_BTC }],
      }),
      makeTx({
        txid: 'tx-in-2',
        blockTime: t2,
        inputs: [{ address: '1Ext2222222222222222222222222222222', sats: 1 * SATS_PER_BTC }],
        outputs: [{ address: addr, sats: 1 * SATS_PER_BTC }],
      }),
      makeTx({
        txid: 'tx-consolidate',
        blockTime: t3,
        feeSats: 10_000,
        inputs: [
          { address: addr, sats: 1 * SATS_PER_BTC },
          { address: addr, sats: 1 * SATS_PER_BTC },
        ],
        outputs: [{ address: addr, sats: 199_990_000 }],
      }),
    ];

    const priceMap = new Map([
      [t1, 100],
      [t2, 200],
      [t3, 500],
    ]);

    const res = calculateWalletPnL(
      wallet,
      txs,
      (ts) => priceMap.get(ts) ?? 200,
      200,
      new Set([addr])
    );

    assert.equal(res.holdingsBtc, 1.9999);
    assert.equal(res.costBasisUsd, 300);
    assert.equal(res.realizedPnlUsd, 0);
    assert.equal(res.totalSoldBtc, 0);
    assert.equal(res.transactionCount, 2);
  });
});
