export type WalletInputKind = 'address' | 'xpub' | 'ypub' | 'zpub' | 'Zpub';

export type BitcoinScriptType = 'p2wpkh' | 'p2sh-p2wpkh' | 'p2pkh' | 'p2wsh';

export interface WalletRecord {
  id: number;
  address: string;
  label: string | null;
  createdAt: string;
}

export interface MempoolTxInput {
  txid?: string;
  vout?: number;
  is_coinbase?: boolean;
  prevout?: {
    scriptpubkey_address?: string;
    value?: number;
  } | null;
}

export interface MempoolTxOutput {
  scriptpubkey_address?: string;
  value?: number;
}

export interface MempoolTxStatus {
  confirmed: boolean;
  block_height?: number;
  block_time?: number;
}

export interface MempoolTx {
  txid: string;
  fee: number;
  status: MempoolTxStatus;
  vin: MempoolTxInput[];
  vout: MempoolTxOutput[];
}

export interface MempoolAddressStats {
  address: string;
  chain_stats: {
    tx_count: number;
    funded_txo_sum: number;
    spent_txo_sum: number;
  };
  mempool_stats: {
    tx_count: number;
    funded_txo_sum: number;
    spent_txo_sum: number;
  };
}

export interface PricePoint {
  time: number;
  USD: number;
}

export interface DiscoveredWalletData {
  kind: WalletInputKind;
  scriptType: BitcoinScriptType | null;
  addresses: string[];
  txs: MempoolTx[];
}

export type TransactionType = 'BUY' | 'SELL' | 'INTERNAL';

export type TransferDirection = 'IN' | 'OUT';

export interface WalletTransaction {
  txid: string;
  walletId: number;
  walletAddress: string;
  walletLabel: string | null;
  date: string;
  blockTime: number;
  confirmed: boolean;
  type: TransactionType;
  isInternalTransfer: boolean;
  transferDirection?: TransferDirection | null;
  btcAmount: number;
  btcPriceUsd: number;
  usdValue: number;
  realizedPnlUsd: number | null;
  feeBtc: number;
}

export interface WalletPnL {
  id: number;
  address: string;
  label: string | null;
  createdAt: string;
  kind: WalletInputKind;
  scriptType: BitcoinScriptType | null;
  derivedAddressCount: number;
  synced: boolean;
  transactionCount: number;
  holdingsBtc: number;
  totalBoughtBtc: number;
  totalSoldBtc: number;
  costBasisUsd: number;
  currentValueUsd: number;
  averageBuyPriceUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalPnlUsd: number;
  totalPnlPercent: number | null;
  transactions: WalletTransaction[];
}

export interface PortfolioSummary {
  updatedAt: string;
  currentBtcPriceUsd: number;
  walletCount: number;
  transactionCount: number;
  totalHoldingsBtc: number;
  totalBoughtBtc: number;
  totalSoldBtc: number;
  totalCostBasisUsd: number;
  totalCurrentValueUsd: number;
  averageBuyPriceUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalPnlUsd: number;
  totalPnlPercent: number | null;
  wallets: WalletPnL[];
  transactions: WalletTransaction[];
}
