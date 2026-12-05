import type {
  BitcoinScriptType,
  DiscoveredWalletData,
  MempoolAddressStats,
  MempoolTx,
  PricePoint,
} from '../types.ts';
import {
  defaultScriptTypeForPrefix,
  deriveBitcoinAddress,
  deriveMultisigP2wshAddress,
  isExtendedPublicKey,
  isMultisigZpubDescriptor,
  parseExtendedPublicKey,
  parseMultisigZpubDescriptor,
} from '../utils/xpub.ts';

export interface ProviderInfo {
  blockchain: string;
  prices: string;
}

export interface MempoolService {
  discoverWalletData(addressOrXpub: string): Promise<DiscoveredWalletData>;
  fetchAddressTransactions(address: string): Promise<MempoolTx[]>;
  fetchCurrentBtcPriceUsd(): Promise<number>;
  fetchHistoricalPricesUsd(): Promise<PricePoint[]>;
  getProviderInfo?(): ProviderInfo;
}

export interface MempoolClientOptions {
  pricesBaseUrl?: string;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  batchDelayMs?: number;
  requestTimeoutMs?: number;
}

const DEFAULT_BASE_URL = 'https://mempool.space/api';
const PAGE_SIZE = 25;
const MAX_RETRIES = 4;
const DEFAULT_GAP_LIMIT = 20;
const DEFAULT_RETRY_BASE_DELAY_MS = 1000;
const DEFAULT_BATCH_DELAY_MS = 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const MAX_RETRY_AFTER_MS = 15_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const code = 'code' in cause && typeof cause.code === 'string' ? cause.code : null;
    const causeMsg = 'message' in cause && typeof cause.message === 'string' ? cause.message : null;
    if (code) {
      return `${error.message} (${code})`;
    }
    if (causeMsg) {
      return `${error.message} (${causeMsg})`;
    }
  }

  return error.message;
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }

  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS);
  }

  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const deltaMs = dateMs - Date.now();
    return Math.min(Math.max(0, deltaMs), MAX_RETRY_AFTER_MS);
  }

  return null;
}

function formatProviderName(url: string): string {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname === 'mempool.space' || hostname.endsWith('.mempool.space')) {
      return 'Mempool.space';
    }
    if (hostname === 'blockstream.info' || hostname.endsWith('.blockstream.info')) {
      return 'Blockstream';
    }
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

export class MempoolClient implements MempoolService {
  private readonly baseUrl: string;
  private readonly pricesBaseUrl: string;
  private readonly gapLimit: number;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly batchDelayMs: number;
  private readonly requestTimeoutMs: number;

  constructor(
    baseUrl: string = DEFAULT_BASE_URL,
    gapLimit: number = DEFAULT_GAP_LIMIT,
    options: MempoolClientOptions = {}
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.pricesBaseUrl = (options.pricesBaseUrl?.trim() || this.baseUrl).replace(/\/+$/, '');
    this.gapLimit = gapLimit;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxRetries = options.maxRetries ?? MAX_RETRIES;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
    this.batchDelayMs = options.batchDelayMs ?? DEFAULT_BATCH_DELAY_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  getProviderInfo(): ProviderInfo {
    return {
      blockchain: formatProviderName(this.baseUrl),
      prices: formatProviderName(this.pricesBaseUrl),
    };
  }

  private computeBackoffMs(attempt: number): number {
    return this.retryBaseDelayMs * 2 ** attempt + Math.floor(Math.random() * 150);
  }

  private async fetchJsonWithRetry<T>(url: string): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await this.fetchImpl(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'bitcoin-pnl-tracker/1.0',
          },
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });

        if (response.ok) {
          return (await response.json()) as T;
        }

        if ((response.status === 429 || response.status >= 500) && attempt < this.maxRetries) {
          const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
          await sleep(retryAfterMs ?? this.computeBackoffMs(attempt));
          continue;
        }

        const body = await response.text().catch(() => '');
        lastError = new Error(
          `Mempool API request failed (${response.status} ${response.statusText}) for ${url}${body ? `: ${body.slice(0, 140)}` : ''}`
        );
        break;
      } catch (error) {
        lastError = new Error(
          `Mempool API network error (${describeNetworkError(error)}) for ${url}`,
          { cause: error }
        );

        if (attempt < this.maxRetries) {
          await sleep(this.computeBackoffMs(attempt));
          continue;
        }
        break;
      }
    }

    throw lastError ?? new Error(`Mempool API request failed for ${url}`);
  }

  async fetchAddressStats(address: string): Promise<MempoolAddressStats> {
    const encoded = encodeURIComponent(address);
    return this.fetchJsonWithRetry<MempoolAddressStats>(`${this.baseUrl}/address/${encoded}`);
  }

  async fetchAddressTransactions(address: string): Promise<MempoolTx[]> {
    const encoded = encodeURIComponent(address);
    const firstPage = await this.fetchJsonWithRetry<MempoolTx[]>(
      `${this.baseUrl}/address/${encoded}/txs`
    );

    const byTxid = new Map<string, MempoolTx>();
    for (const tx of firstPage) {
      byTxid.set(tx.txid, tx);
    }

    let confirmedInPage = firstPage.filter((tx) => tx.status.confirmed);

    while (confirmedInPage.length >= PAGE_SIZE) {
      const lastTx = confirmedInPage[confirmedInPage.length - 1];
      if (!lastTx) {
        break;
      }

      const nextPage = await this.fetchJsonWithRetry<MempoolTx[]>(
        `${this.baseUrl}/address/${encoded}/txs/chain/${encodeURIComponent(lastTx.txid)}`
      );

      if (nextPage.length === 0) {
        break;
      }

      let addedAny = false;
      for (const tx of nextPage) {
        if (!byTxid.has(tx.txid)) {
          byTxid.set(tx.txid, tx);
          addedAny = true;
        }
      }

      if (!addedAny || nextPage.length < PAGE_SIZE) {
        break;
      }

      confirmedInPage = nextPage;
    }

    return Array.from(byTxid.values());
  }

  private async detectScriptTypeForXpub(
    hdKey: ReturnType<typeof parseExtendedPublicKey>['hdKey']
  ): Promise<BitcoinScriptType> {
    const candidates: BitcoinScriptType[] = ['p2wpkh', 'p2sh-p2wpkh', 'p2pkh'];
    for (const scriptType of candidates) {
      const addr0 = deriveBitcoinAddress(hdKey, 0, 0, scriptType);
      const stats = await this.fetchAddressStats(addr0);
      const txCount = stats.chain_stats.tx_count + stats.mempool_stats.tx_count;
      if (txCount > 0) {
        return scriptType;
      }
    }

    return 'p2wpkh';
  }

  private async scanChainByAddressDeriver(
    deriveAt: (index: number) => string
  ): Promise<{ addresses: string[]; txs: MempoolTx[] }> {
    const activeAddresses: string[] = [];
    const uniqueTxs = new Map<string, MempoolTx>();
    let index = 0;
    let consecutiveUnused = 0;

    while (consecutiveUnused < this.gapLimit) {
      const address = deriveAt(index);
      const txs = await this.fetchAddressTransactions(address);

      if (txs.length > 0) {
        activeAddresses.push(address);
        for (const tx of txs) {
          if (!uniqueTxs.has(tx.txid)) {
            uniqueTxs.set(tx.txid, tx);
          }
        }
        consecutiveUnused = 0;
      } else {
        consecutiveUnused++;
      }

      index++;
      if (consecutiveUnused < this.gapLimit && this.batchDelayMs > 0) {
        await sleep(this.batchDelayMs);
      }
    }

    return {
      addresses: activeAddresses,
      txs: Array.from(uniqueTxs.values()),
    };
  }

  private mergeUniqueTransactions(
    txLists: readonly (readonly MempoolTx[])[]
  ): MempoolTx[] {
    const uniqueTxs = new Map<string, MempoolTx>();
    for (const list of txLists) {
      for (const tx of list) {
        if (!uniqueTxs.has(tx.txid)) {
          uniqueTxs.set(tx.txid, tx);
        }
      }
    }
    return Array.from(uniqueTxs.values());
  }

  async discoverWalletData(addressOrXpub: string): Promise<DiscoveredWalletData> {
    if (isMultisigZpubDescriptor(addressOrXpub)) {
      const cosignerKeys = parseMultisigZpubDescriptor(addressOrXpub);
      const receive = await this.scanChainByAddressDeriver((idx) =>
        deriveMultisigP2wshAddress(cosignerKeys, 0, idx, 2)
      );
      if (this.batchDelayMs > 0) {
        await sleep(this.batchDelayMs);
      }
      const change = await this.scanChainByAddressDeriver((idx) =>
        deriveMultisigP2wshAddress(cosignerKeys, 1, idx, 2)
      );

      return {
        kind: 'Zpub',
        scriptType: 'p2wsh',
        addresses: [...receive.addresses, ...change.addresses],
        txs: this.mergeUniqueTransactions([receive.txs, change.txs]),
      };
    }

    if (!isExtendedPublicKey(addressOrXpub)) {
      const txs = await this.fetchAddressTransactions(addressOrXpub);
      return {
        kind: 'address',
        scriptType: null,
        addresses: [addressOrXpub],
        txs,
      };
    }

    const { prefix, hdKey } = parseExtendedPublicKey(addressOrXpub);
    if (prefix === 'Zpub') {
      throw new Error('Zpub requires all 3 cosigner keys (stored as Zpub2of3 descriptor).');
    }

    const scriptType =
      prefix === 'xpub'
        ? await this.detectScriptTypeForXpub(hdKey)
        : defaultScriptTypeForPrefix(prefix);

    const receive = await this.scanChainByAddressDeriver((idx) =>
      deriveBitcoinAddress(hdKey, 0, idx, scriptType)
    );
    if (this.batchDelayMs > 0) {
      await sleep(this.batchDelayMs);
    }
    const change = await this.scanChainByAddressDeriver((idx) =>
      deriveBitcoinAddress(hdKey, 1, idx, scriptType)
    );

    return {
      kind: prefix,
      scriptType,
      addresses: [...receive.addresses, ...change.addresses],
      txs: this.mergeUniqueTransactions([receive.txs, change.txs]),
    };
  }

  async fetchCurrentBtcPriceUsd(): Promise<number> {
    const data = await this.fetchJsonWithRetry<{ USD?: number }>(`${this.pricesBaseUrl}/v1/prices`);
    if (typeof data.USD !== 'number' || !Number.isFinite(data.USD) || data.USD <= 0) {
      throw new Error('Mempool.space returned an invalid current BTC/USD price.');
    }
    return data.USD;
  }

  async fetchHistoricalPricesUsd(): Promise<PricePoint[]> {
    const data = await this.fetchJsonWithRetry<{ prices?: PricePoint[] }>(
      `${this.pricesBaseUrl}/v1/historical-price?currency=USD`
    );

    if (!Array.isArray(data.prices) || data.prices.length === 0) {
      throw new Error('Mempool.space returned an empty historical price dataset.');
    }

    const validPoints = data.prices.filter(
      (p) => typeof p.time === 'number' && typeof p.USD === 'number' && Number.isFinite(p.USD)
    );

    // Ensure descending order by timestamp for O(log N) binary search
    validPoints.sort((a, b) => b.time - a.time);
    return validPoints;
  }
}

/**
 * Finds the closest historical BTC/USD price for a Unix timestamp (seconds)
 * using binary search over a descending-sorted price array.
 */
export function findPriceAtTimestamp(
  pricesDescending: readonly PricePoint[],
  blockTime: number,
  fallbackCurrentPrice: number
): number {
  if (!Number.isFinite(blockTime) || blockTime <= 0 || pricesDescending.length === 0) {
    return fallbackCurrentPrice;
  }

  const newest = pricesDescending[0];
  const oldest = pricesDescending[pricesDescending.length - 1];
  if (!newest || !oldest) {
    return fallbackCurrentPrice;
  }

  if (blockTime >= newest.time) {
    return fallbackCurrentPrice;
  }

  if (blockTime <= oldest.time) {
    return oldest.USD;
  }

  let low = 0;
  let high = pricesDescending.length - 1;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const midPoint = pricesDescending[mid];
    if (!midPoint) {
      break;
    }

    if (midPoint.time === blockTime) {
      return midPoint.USD;
    }

    // Descending order: larger timestamps are at lower indices
    if (midPoint.time > blockTime) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const olderCandidate = pricesDescending[low];
  const newerCandidate = pricesDescending[high];

  if (!olderCandidate) {
    return newerCandidate ? newerCandidate.USD : fallbackCurrentPrice;
  }
  if (!newerCandidate) {
    return olderCandidate.USD;
  }

  const diffOlder = Math.abs(blockTime - olderCandidate.time);
  const diffNewer = Math.abs(newerCandidate.time - blockTime);
  return diffNewer <= diffOlder ? newerCandidate.USD : olderCandidate.USD;
}
