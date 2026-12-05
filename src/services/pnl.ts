import type {
  BitcoinScriptType,
  DiscoveredWalletData,
  MempoolTx,
  PortfolioSummary,
  TransactionType,
  TransferDirection,
  WalletInputKind,
  WalletPnL,
  WalletRecord,
  WalletTransaction,
} from '../types.ts';

export const SATS_PER_BTC = 100_000_000;

export type PriceLookupFn = (blockTime: number) => number;

interface WalletCalcState {
  wallet: WalletRecord;
  kind: WalletInputKind;
  scriptType: BitcoinScriptType | null;
  walletAddresses: ReadonlySet<string>;
  holdingsBtc: number;
  costBasisUsd: number;
  realizedPnlUsd: number;
  totalBoughtBtc: number;
  totalSoldBtc: number;
  totalInvestedUsd: number;
  transactions: WalletTransaction[];
}

function createWalletCalcState(
  wallet: WalletRecord,
  kind: WalletInputKind,
  scriptType: BitcoinScriptType | null,
  walletAddresses: ReadonlySet<string>
): WalletCalcState {
  return {
    wallet,
    kind,
    scriptType,
    walletAddresses,
    holdingsBtc: 0,
    costBasisUsd: 0,
    realizedPnlUsd: 0,
    totalBoughtBtc: 0,
    totalSoldBtc: 0,
    totalInvestedUsd: 0,
    transactions: [],
  };
}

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

function getTxTiming(
  tx: MempoolTx,
  nowSeconds: number
): { confirmed: boolean; blockTime: number } {
  const confirmed = Boolean(tx.status.confirmed && tx.status.block_time);
  const blockTime = confirmed && tx.status.block_time ? tx.status.block_time : nowSeconds;
  return { confirmed, blockTime };
}

function computeNetSats(tx: MempoolTx, addressSet: ReadonlySet<string>): number {
  let receivedSats = 0;
  for (const out of tx.vout) {
    if (out.scriptpubkey_address && addressSet.has(out.scriptpubkey_address)) {
      receivedSats += out.value ?? 0;
    }
  }

  let spentSats = 0;
  for (const inp of tx.vin) {
    const addr = inp.prevout?.scriptpubkey_address;
    if (addr && addressSet.has(addr)) {
      spentSats += inp.prevout?.value ?? 0;
    }
  }

  return receivedSats - spentSats;
}

function applySelfTransferFee(state: WalletCalcState, netSats: number): void {
  if (netSats < 0) {
    const feeBtc = Math.abs(netSats) / SATS_PER_BTC;
    state.holdingsBtc = Math.max(0, state.holdingsBtc - feeBtc);
  }
}

function removeCostBasisOut(state: WalletCalcState, amountBtc: number): number {
  const outQty = state.holdingsBtc > 0 ? Math.min(amountBtc, state.holdingsBtc) : 0;
  const avgCost = state.holdingsBtc > 0 ? state.costBasisUsd / state.holdingsBtc : 0;
  const costOut = avgCost * outQty;

  state.holdingsBtc = Math.max(0, state.holdingsBtc - outQty);
  state.costBasisUsd = Math.max(0, state.costBasisUsd - costOut);
  state.totalInvestedUsd = Math.max(0, state.totalInvestedUsd - costOut);

  return costOut;
}

function pushWalletTransaction(
  state: WalletCalcState,
  params: {
    tx: MempoolTx;
    blockTime: number;
    confirmed: boolean;
    type: TransactionType;
    isInternalTransfer: boolean;
    transferDirection: TransferDirection | null;
    amountBtc: number;
    btcPriceUsd: number;
    usdValue: number;
    realizedPnlUsd: number | null;
  }
): void {
  state.transactions.push({
    txid: params.tx.txid,
    walletId: state.wallet.id,
    walletAddress: state.wallet.address,
    walletLabel: state.wallet.label,
    date: new Date(params.blockTime * 1000).toISOString(),
    blockTime: params.blockTime,
    confirmed: params.confirmed,
    type: params.type,
    isInternalTransfer: params.isInternalTransfer,
    transferDirection: params.transferDirection,
    btcAmount: roundBtc(params.amountBtc),
    btcPriceUsd: roundUsd(params.btcPriceUsd),
    usdValue: roundUsd(params.usdValue),
    realizedPnlUsd: params.realizedPnlUsd,
    feeBtc: roundBtc((params.tx.fee ?? 0) / SATS_PER_BTC),
  });
}

function applyExternalWalletTx(
  state: WalletCalcState,
  tx: MempoolTx,
  netSats: number,
  btcPriceUsd: number,
  blockTime: number,
  confirmed: boolean
): void {
  const amountBtc = Math.abs(netSats) / SATS_PER_BTC;
  const usdValue = amountBtc * btcPriceUsd;

  let type: TransactionType;
  let txRealizedPnlUsd: number | null = null;

  if (netSats > 0) {
    type = 'BUY';
    state.holdingsBtc += amountBtc;
    state.costBasisUsd += usdValue;
    state.totalBoughtBtc += amountBtc;
    state.totalInvestedUsd += usdValue;
  } else {
    type = 'SELL';
    const sellQty = state.holdingsBtc > 0 ? Math.min(amountBtc, state.holdingsBtc) : 0;
    const avgCost = state.holdingsBtc > 0 ? state.costBasisUsd / state.holdingsBtc : 0;
    const costRemoved = avgCost * sellQty;
    const proceeds = sellQty * btcPriceUsd;
    const realized = proceeds - costRemoved;

    state.realizedPnlUsd += realized;
    state.holdingsBtc = Math.max(0, state.holdingsBtc - sellQty);
    state.costBasisUsd = Math.max(0, state.costBasisUsd - costRemoved);
    state.totalSoldBtc += sellQty;
    txRealizedPnlUsd = roundUsd(realized);
  }

  pushWalletTransaction(state, {
    tx,
    blockTime,
    confirmed,
    type,
    isInternalTransfer: false,
    transferDirection: null,
    amountBtc,
    btcPriceUsd,
    usdValue,
    realizedPnlUsd: txRealizedPnlUsd,
  });
}

function finalizeWalletPnL(state: WalletCalcState, currentBtcPriceUsd: number): WalletPnL {
  const currentValueUsd = state.holdingsBtc * currentBtcPriceUsd;
  const unrealizedPnlUsd = currentValueUsd - state.costBasisUsd;
  const totalPnlUsd = state.realizedPnlUsd + unrealizedPnlUsd;
  const averageBuyPriceUsd = state.holdingsBtc > 0 ? state.costBasisUsd / state.holdingsBtc : 0;
  const totalPnlPercent =
    state.totalInvestedUsd > 0 ? roundUsd((totalPnlUsd / state.totalInvestedUsd) * 100) : null;

  // Present newest transactions first in the UI
  const transactions = [...state.transactions].sort(
    (a, b) => b.blockTime - a.blockTime || a.txid.localeCompare(b.txid)
  );

  return {
    id: state.wallet.id,
    address: state.wallet.address,
    label: state.wallet.label,
    createdAt: state.wallet.createdAt,
    kind: state.kind,
    scriptType: state.scriptType,
    derivedAddressCount: state.walletAddresses.size,
    synced: true,
    transactionCount: transactions.length,
    holdingsBtc: roundBtc(state.holdingsBtc),
    totalBoughtBtc: roundBtc(state.totalBoughtBtc),
    totalSoldBtc: roundBtc(state.totalSoldBtc),
    costBasisUsd: roundUsd(state.costBasisUsd),
    currentValueUsd: roundUsd(currentValueUsd),
    averageBuyPriceUsd: roundUsd(averageBuyPriceUsd),
    realizedPnlUsd: roundUsd(state.realizedPnlUsd),
    unrealizedPnlUsd: roundUsd(unrealizedPnlUsd),
    totalPnlUsd: roundUsd(totalPnlUsd),
    totalPnlPercent,
    transactions,
  };
}

/**
 * Returns true if every input address and every value-carrying output address
 * in the transaction belongs to the specified address set.
 */
export function isAllAddressesInSet(
  tx: MempoolTx,
  addressSet: ReadonlySet<string>
): boolean {
  if (addressSet.size === 0 || tx.vin.length === 0 || tx.vout.length === 0) {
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
    inputAddresses.every((addr) => addressSet.has(addr)) &&
    outputAddresses.every((addr) => addressSet.has(addr))
  );
}

/**
 * Returns true if the transaction is a pure internal transfer across tracked wallets
 * (all inputs and outputs belong to tracked wallets, and at least 2 tracked wallets exist).
 */
export function isInternalTransferTx(
  tx: MempoolTx,
  trackedAddresses: ReadonlySet<string>,
  trackedWalletCount: number
): boolean {
  if (trackedWalletCount < 2) {
    return false;
  }
  return isAllAddressesInSet(tx, trackedAddresses);
}

export interface WalletPnLOptions {
  kind?: WalletInputKind;
  scriptType?: BitcoinScriptType | null;
  walletAddresses?: ReadonlySet<string>;
  trackedWalletCount?: number;
}

export function calculateWalletPnL(
  wallet: WalletRecord,
  rawTxs: readonly MempoolTx[],
  priceLookup: PriceLookupFn,
  currentBtcPriceUsd: number,
  allTrackedAddresses: ReadonlySet<string>,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  options: WalletPnLOptions = {}
): WalletPnL {
  const walletAddresses = options.walletAddresses ?? new Set([wallet.address]);
  const kind = options.kind ?? 'address';
  const scriptType = options.scriptType ?? null;
  const trackedWalletCount = options.trackedWalletCount ?? 1;

  // Deduplicate by txid within the wallet (important for xpub wallets with change outputs)
  const uniqueWalletTxs = new Map<string, MempoolTx>();
  for (const tx of rawTxs) {
    if (!uniqueWalletTxs.has(tx.txid)) {
      uniqueWalletTxs.set(tx.txid, tx);
    }
  }

  const sorted = Array.from(uniqueWalletTxs.values()).sort(sortChronologicalAsc);
  const state = createWalletCalcState(wallet, kind, scriptType, walletAddresses);

  for (const tx of sorted) {
    const netSats = computeNetSats(tx, walletAddresses);

    // Self-transfer / UTXO consolidation within the same wallet:
    // keep cost basis intact and only subtract the on-chain mining fee from holdings.
    if (isAllAddressesInSet(tx, walletAddresses)) {
      applySelfTransferFee(state, netSats);
      continue;
    }

    if (netSats === 0) {
      continue;
    }

    const { confirmed, blockTime } = getTxTiming(tx, nowSeconds);
    const btcPriceUsd = priceLookup(blockTime);
    const isInternal = isInternalTransferTx(tx, allTrackedAddresses, trackedWalletCount);

    if (isInternal) {
      const amountBtc = Math.abs(netSats) / SATS_PER_BTC;
      const usdValue = amountBtc * btcPriceUsd;
      const transferDirection: TransferDirection = netSats > 0 ? 'IN' : 'OUT';

      if (netSats > 0) {
        // Standalone fallback when sender state isn't available
        state.holdingsBtc += amountBtc;
        state.costBasisUsd += usdValue;
        state.totalInvestedUsd += usdValue;
      } else {
        removeCostBasisOut(state, amountBtc);
      }

      pushWalletTransaction(state, {
        tx,
        blockTime,
        confirmed,
        type: 'INTERNAL',
        isInternalTransfer: true,
        transferDirection,
        amountBtc,
        btcPriceUsd,
        usdValue,
        realizedPnlUsd: null,
      });
    } else {
      applyExternalWalletTx(state, tx, netSats, btcPriceUsd, blockTime, confirmed);
    }
  }

  return finalizeWalletPnL(state, currentBtcPriceUsd);
}

export function calculatePortfolioPnL(
  wallets: readonly WalletRecord[],
  discoveredByWalletId: ReadonlyMap<number, DiscoveredWalletData>,
  priceLookup: PriceLookupFn,
  currentBtcPriceUsd: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): PortfolioSummary {
  const allTrackedAddresses = new Set<string>();
  const walletStates: WalletCalcState[] = [];

  for (const wallet of wallets) {
    const discovered = discoveredByWalletId.get(wallet.id);
    const addrs = discovered ? discovered.addresses : [wallet.address];
    const set = new Set(addrs);
    for (const addr of set) {
      allTrackedAddresses.add(addr);
    }
    walletStates.push(
      createWalletCalcState(
        wallet,
        discovered?.kind ?? 'address',
        discovered?.scriptType ?? null,
        set
      )
    );
  }

  // Deduplicate transactions across all tracked wallets by txid for unified chronological PnL
  const uniqueTxs = new Map<string, MempoolTx>();
  for (const discovered of discoveredByWalletId.values()) {
    for (const tx of discovered.txs) {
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
    const { confirmed, blockTime } = getTxTiming(tx, nowSeconds);
    const portfolioNetSats = computeNetSats(tx, allTrackedAddresses);
    const isAllTracked = isAllAddressesInSet(tx, allTrackedAddresses);

    // 1. Portfolio-wide PnL update
    if (isAllTracked) {
      if (portfolioNetSats < 0) {
        const feeBtc = Math.abs(portfolioNetSats) / SATS_PER_BTC;
        holdingsBtc = Math.max(0, holdingsBtc - feeBtc);
      }
    } else if (portfolioNetSats !== 0) {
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

    // 2. Per-wallet chronological PnL update (carrying over cost basis on internal transfers)
    const selfOwner = walletStates.find((s) => isAllAddressesInSet(tx, s.walletAddresses));
    if (selfOwner) {
      const netSats = computeNetSats(tx, selfOwner.walletAddresses);
      applySelfTransferFee(selfOwner, netSats);
      continue;
    }

    if (isInternalTransferTx(tx, allTrackedAddresses, wallets.length)) {
      const participants: Array<{ state: WalletCalcState; netSats: number }> = [];
      for (const state of walletStates) {
        const netSats = computeNetSats(tx, state.walletAddresses);
        if (netSats !== 0) {
          participants.push({ state, netSats });
        }
      }

      const senders = participants.filter((p) => p.netSats < 0);
      const receivers = participants.filter((p) => p.netSats > 0);
      const btcPriceUsd = priceLookup(blockTime);

      let totalTransferredCostUsd = 0;
      for (const { state, netSats } of senders) {
        const amountBtc = Math.abs(netSats) / SATS_PER_BTC;
        totalTransferredCostUsd += removeCostBasisOut(state, amountBtc);

        pushWalletTransaction(state, {
          tx,
          blockTime,
          confirmed,
          type: 'INTERNAL',
          isInternalTransfer: true,
          transferDirection: 'OUT',
          amountBtc,
          btcPriceUsd,
          usdValue: amountBtc * btcPriceUsd,
          realizedPnlUsd: null,
        });
      }

      const totalReceivedBtc = receivers.reduce(
        (sum, r) => sum + r.netSats / SATS_PER_BTC,
        0
      );

      for (const { state, netSats } of receivers) {
        const amountBtc = netSats / SATS_PER_BTC;
        const costIn =
          totalReceivedBtc > 0 ? totalTransferredCostUsd * (amountBtc / totalReceivedBtc) : 0;

        state.holdingsBtc += amountBtc;
        state.costBasisUsd += costIn;
        state.totalInvestedUsd += costIn;

        pushWalletTransaction(state, {
          tx,
          blockTime,
          confirmed,
          type: 'INTERNAL',
          isInternalTransfer: true,
          transferDirection: 'IN',
          amountBtc,
          btcPriceUsd,
          usdValue: amountBtc * btcPriceUsd,
          realizedPnlUsd: null,
        });
      }
      continue;
    }

    const btcPriceUsd = priceLookup(blockTime);
    for (const state of walletStates) {
      const netSats = computeNetSats(tx, state.walletAddresses);
      if (netSats === 0) {
        continue;
      }
      applyExternalWalletTx(state, tx, netSats, btcPriceUsd, blockTime, confirmed);
    }
  }

  const walletPnLs = walletStates.map((state) => finalizeWalletPnL(state, currentBtcPriceUsd));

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
