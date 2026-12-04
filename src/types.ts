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

export interface PricePoint {
  time: number;
  USD: number;
}

export type TransactionType = 'BUY' | 'SELL' | 'INTERNAL';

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
