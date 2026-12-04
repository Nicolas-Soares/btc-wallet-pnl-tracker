import type {
  MempoolTx,
  PortfolioSummary,
  TransactionType,
  WalletPnL,
  WalletRecord,
  WalletTransaction,
} from '../types.ts';

export const SATS_PER_BTC = 100_000_000;

export type PriceLookupFn = (blockTime: number) => number;

function roundUsd(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundBtc(value: number): number {
  return Math.round((value + Number.EPSILON) * SATS_PER_BTC) / SATS_PER_BTC;
}

function sortChronologicalAsc(a: MempoolTx, b: MempoolTx): number {
  const aConfirmed = Boolean(a.status.confirmed && a.status.block_time);
  const bConfirmed = Boolean(b.status.confirmed && b.status.block_time);

  if (aConfirmed !== bConfirmed) {
    return aConfirmed ? -1 : 1;
  }

  const aTime = a.status.block_time ?? Number.MAX_SAFE_INTEGER;
  const bTime = b.status.block_time ?? Number.MAX_SAFE_INTEGER;

  if (aTime !== bTime) {
    return aTime - bTime;
  }

  return a.txid.localeCompare(b.txid);
}

/**
 * Returns true if every input address and every value-carrying output address
 * in the transaction belongs to the user's tracked wallet set.
 */
export function isInternalTransferTx(
  tx: MempoolTx,
  trackedAddresses: ReadonlySet<string>
): boolean {
  if (trackedAddresses.size < 2) {
    return false;
  }

  if (tx.vin.length === 0 || tx.vout.length === 0) {
    return false;
  }

  const inputAddresses: string[] = [];
  for (const input of tx.vin) {
    if (input.is_coinbase) {
      return false;
    }
    const addr = input.prevout?.scriptpubkey_address;
    if (!addr) {
      return false;
    }
    inputAddresses.push(addr);
  }

  const outputAddresses: string[] = [];
  for (const output of tx.vout) {
    const val = output.value ?? 0;
    if (val <= 0) {
      // Ignore zero-value OP_RETURN outputs
      continue;
    }
    if (!output.scriptpubkey_address) {
      return false;
    }
    outputAddresses.push(output.scriptpubkey_address);
  }

  if (inputAddresses.length === 0 || outputAddresses.length === 0) {
    return false;
  }

  return (
    inputAddresses.every((addr) => trackedAddresses.has(addr)) &&
    outputAddresses.every((addr) => trackedAddresses.has(addr))
  );
}

export function calculateWalletPnL(
  wallet: WalletRecord,
  rawTxs: readonly MempoolTx[],
  priceLookup: PriceLookupFn,
  currentBtcPriceUsd: number,
  trackedAddresses: ReadonlySet<string>,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): WalletPnL {
  const sorted = [...rawTxs].sort(sortChronologicalAsc);

  let holdingsBtc = 0;
  let costBasisUsd = 0;
  let realizedPnlUsd = 0;
  let totalBoughtBtc = 0;
  let totalSoldBtc = 0;
  let totalInvestedUsd = 0;

  const transactions: WalletTransaction[] = [];

  for (const tx of sorted) {
    let receivedSats = 0;
    for (const out of tx.vout) {
      if (out.scriptpubkey_address === wallet.address) {
        receivedSats += out.value ?? 0;
      }
    }

    let spentSats = 0;
    for (const inp of tx.vin) {
      if (inp.prevout?.scriptpubkey_address === wallet.address) {
        spentSats += inp.prevout.value ?? 0;
      }
    }

    const netSats = receivedSats - spentSats;
    if (netSats === 0) {
      continue;
    }

    const confirmed = Boolean(tx.status.confirmed && tx.status.block_time);
    const blockTime = confirmed && tx.status.block_time ? tx.status.block_time : nowSeconds;
    const btcPriceUsd = priceLookup(blockTime);
    const amountBtc = Math.abs(netSats) / SATS_PER_BTC;
    const usdValue = amountBtc * btcPriceUsd;
    const isInternal = isInternalTransferTx(tx, trackedAddresses);

    let type: TransactionType;
    let txRealizedPnlUsd: number | null = null;

    if (netSats > 0) {
      type = 'BUY';
      holdingsBtc += amountBtc;
      costBasisUsd += usdValue;
      totalBoughtBtc += amountBtc;
      totalInvestedUsd += usdValue;
    } else {
      type = 'SELL';
      const sellQty = holdingsBtc > 0 ? Math.min(amountBtc, holdingsBtc) : 0;
      const avgCost = holdingsBtc > 0 ? costBasisUsd / holdingsBtc : 0;
      const costRemoved = avgCost * sellQty;
      const proceeds = sellQty * btcPriceUsd;
      const realized = proceeds - costRemoved;

      realizedPnlUsd += realized;
      holdingsBtc = Math.max(0, holdingsBtc - sellQty);
      costBasisUsd = Math.max(0, costBasisUsd - costRemoved);
      totalSoldBtc += sellQty;
      txRealizedPnlUsd = roundUsd(realized);
    }

    transactions.push({
      txid: tx.txid,
      walletId: wallet.id,
      walletAddress: wallet.address,
      walletLabel: wallet.label,
      date: new Date(blockTime * 1000).toISOString(),
      blockTime,
      confirmed,
      type,
      isInternalTransfer: isInternal,
      btcAmount: roundBtc(amountBtc),
      btcPriceUsd: roundUsd(btcPriceUsd),
      usdValue: roundUsd(usdValue),
      realizedPnlUsd: txRealizedPnlUsd,
      feeBtc: roundBtc((tx.fee ?? 0) / SATS_PER_BTC),
    });
  }

  const currentValueUsd = holdingsBtc * currentBtcPriceUsd;
  const unrealizedPnlUsd = currentValueUsd - costBasisUsd;
  const totalPnlUsd = realizedPnlUsd + unrealizedPnlUsd;
  const averageBuyPriceUsd = holdingsBtc > 0 ? costBasisUsd / holdingsBtc : 0;
  const totalPnlPercent =
    totalInvestedUsd > 0 ? roundUsd((totalPnlUsd / totalInvestedUsd) * 100) : null;

  // Present newest transactions first in the UI
  transactions.sort((a, b) => b.blockTime - a.blockTime || a.txid.localeCompare(b.txid));

  return {
    id: wallet.id,
    address: wallet.address,
    label: wallet.label,
    createdAt: wallet.createdAt,
    transactionCount: transactions.length,
    holdingsBtc: roundBtc(holdingsBtc),
    totalBoughtBtc: roundBtc(totalBoughtBtc),
    totalSoldBtc: roundBtc(totalSoldBtc),
    costBasisUsd: roundUsd(costBasisUsd),
    currentValueUsd: roundUsd(currentValueUsd),
    averageBuyPriceUsd: roundUsd(averageBuyPriceUsd),
    realizedPnlUsd: roundUsd(realizedPnlUsd),
    unrealizedPnlUsd: roundUsd(unrealizedPnlUsd),
    totalPnlUsd: roundUsd(totalPnlUsd),
    totalPnlPercent,
    transactions,
  };
}

export function calculatePortfolioPnL(
  wallets: readonly WalletRecord[],
  txsByAddress: ReadonlyMap<string, readonly MempoolTx[]>,
  priceLookup: PriceLookupFn,
  currentBtcPriceUsd: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): PortfolioSummary {
  const trackedAddresses = new Set(wallets.map((w) => w.address));

  const walletPnLs = wallets.map((wallet) =>
    calculateWalletPnL(
      wallet,
      txsByAddress.get(wallet.address) ?? [],
      priceLookup,
      currentBtcPriceUsd,
      trackedAddresses,
      nowSeconds
    )
  );

  // Deduplicate transactions across all tracked wallets by txid for portfolio-wide PnL
  const uniqueTxs = new Map<string, MempoolTx>();
  for (const txs of txsByAddress.values()) {
    for (const tx of txs) {
      if (!uniqueTxs.has(tx.txid)) {
        uniqueTxs.set(tx.txid, tx);
      }
    }
  }

  const sortedPortfolioTxs = Array.from(uniqueTxs.values()).sort(sortChronologicalAsc);

  let holdingsBtc = 0;
  let costBasisUsd = 0;
  let realizedPnlUsd = 0;
  let totalBoughtBtc = 0;
  let totalSoldBtc = 0;
  let totalInvestedUsd = 0;

  for (const tx of sortedPortfolioTxs) {
    let portfolioReceivedSats = 0;
    for (const out of tx.vout) {
      if (out.scriptpubkey_address && trackedAddresses.has(out.scriptpubkey_address)) {
        portfolioReceivedSats += out.value ?? 0;
      }
    }

    let portfolioSpentSats = 0;
    for (const inp of tx.vin) {
      const addr = inp.prevout?.scriptpubkey_address;
      if (addr && trackedAddresses.has(addr)) {
        portfolioSpentSats += inp.prevout?.value ?? 0;
      }
    }

    const portfolioNetSats = portfolioReceivedSats - portfolioSpentSats;

    // Pure internal transfer between tracked wallets: ignore as buy/sell PnL event.
    // Only adjust holdings by the mining fee paid on-chain so total BTC stays accurate.
    if (isInternalTransferTx(tx, trackedAddresses)) {
      if (portfolioNetSats < 0) {
        const feeBtc = Math.abs(portfolioNetSats) / SATS_PER_BTC;
        holdingsBtc = Math.max(0, holdingsBtc - feeBtc);
      }
      continue;
    }

    if (portfolioNetSats === 0) {
      continue;
    }

    const confirmed = Boolean(tx.status.confirmed && tx.status.block_time);
    const blockTime = confirmed && tx.status.block_time ? tx.status.block_time : nowSeconds;
    const btcPriceUsd = priceLookup(blockTime);
    const amountBtc = Math.abs(portfolioNetSats) / SATS_PER_BTC;
    const usdValue = amountBtc * btcPriceUsd;

    if (portfolioNetSats > 0) {
      holdingsBtc += amountBtc;
      costBasisUsd += usdValue;
      totalBoughtBtc += amountBtc;
      totalInvestedUsd += usdValue;
    } else {
      const sellQty = holdingsBtc > 0 ? Math.min(amountBtc, holdingsBtc) : 0;
      const avgCost = holdingsBtc > 0 ? costBasisUsd / holdingsBtc : 0;
      const costRemoved = avgCost * sellQty;
      const proceeds = sellQty * btcPriceUsd;

      realizedPnlUsd += proceeds - costRemoved;
      holdingsBtc = Math.max(0, holdingsBtc - sellQty);
      costBasisUsd = Math.max(0, costBasisUsd - costRemoved);
      totalSoldBtc += sellQty;
    }
  }

  const currentValueUsd = holdingsBtc * currentBtcPriceUsd;
  const unrealizedPnlUsd = currentValueUsd - costBasisUsd;
  const totalPnlUsd = realizedPnlUsd + unrealizedPnlUsd;
  const averageBuyPriceUsd = holdingsBtc > 0 ? costBasisUsd / holdingsBtc : 0;
  const totalPnlPercent =
    totalInvestedUsd > 0 ? roundUsd((totalPnlUsd / totalInvestedUsd) * 100) : null;

  const allTransactions = walletPnLs
    .flatMap((w) => w.transactions)
    .sort((a, b) => b.blockTime - a.blockTime || a.txid.localeCompare(b.txid));

  return {
    updatedAt: new Date(nowSeconds * 1000).toISOString(),
    currentBtcPriceUsd: roundUsd(currentBtcPriceUsd),
    walletCount: wallets.length,
    transactionCount: allTransactions.length,
    totalHoldingsBtc: roundBtc(holdingsBtc),
    totalBoughtBtc: roundBtc(totalBoughtBtc),
    totalSoldBtc: roundBtc(totalSoldBtc),
    totalCostBasisUsd: roundUsd(costBasisUsd),
    totalCurrentValueUsd: roundUsd(currentValueUsd),
    averageBuyPriceUsd: roundUsd(averageBuyPriceUsd),
    realizedPnlUsd: roundUsd(realizedPnlUsd),
    unrealizedPnlUsd: roundUsd(unrealizedPnlUsd),
    totalPnlUsd: roundUsd(totalPnlUsd),
    totalPnlPercent,
    wallets: walletPnLs,
    transactions: allTransactions,
  };
}
