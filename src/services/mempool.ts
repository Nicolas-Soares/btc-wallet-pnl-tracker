import type { MempoolTx, PricePoint } from '../types.ts';

export interface MempoolService {
  validateAddressOnline(address: string): Promise<{ valid: boolean; error?: string }>;
  fetchAddressTransactions(address: string): Promise<MempoolTx[]>;
  fetchCurrentBtcPriceUsd(): Promise<number>;
  fetchHistoricalPricesUsd(): Promise<PricePoint[]>;
}

const DEFAULT_BASE_URL = 'https://mempool.space/api';
const PAGE_SIZE = 25;
const MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry<T>(url: string): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'bitcoin-pnl-tracker/1.0',
      },
    });

    if (response.ok) {
      return (await response.json()) as T;
    }

    if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
      const backoffMs = 400 * 2 ** attempt;
      await sleep(backoffMs);
      continue;
    }

    const body = await response.text().catch(() => '');
    lastError = new Error(
      `Mempool API request failed (${response.status} ${response.statusText}) for ${url}${body ? `: ${body.slice(0, 140)}` : ''}`
    );
    break;
  }

  throw lastError ?? new Error(`Mempool API request failed for ${url}`);
}

export class MempoolClient implements MempoolService {
  private readonly baseUrl: string;

  constructor(baseUrl: string = DEFAULT_BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async validateAddressOnline(address: string): Promise<{ valid: boolean; error?: string }> {
    const url = `${this.baseUrl}/address/${encodeURIComponent(address)}`;
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'bitcoin-pnl-tracker/1.0',
      },
    });

    if (response.ok) {
      return { valid: true };
    }

    if (response.status === 400) {
      return {
        valid: false,
        error: 'Invalid Bitcoin mainnet address (failed checksum validation).',
      };
    }

    throw new Error(`Unable to validate address with Mempool.space (HTTP ${response.status}).`);
  }

  async fetchAddressTransactions(address: string): Promise<MempoolTx[]> {
    const encoded = encodeURIComponent(address);
    const firstPage = await fetchJsonWithRetry<MempoolTx[]>(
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

      const nextPage = await fetchJsonWithRetry<MempoolTx[]>(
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

  async fetchCurrentBtcPriceUsd(): Promise<number> {
    const data = await fetchJsonWithRetry<{ USD?: number }>(`${this.baseUrl}/v1/prices`);
    if (typeof data.USD !== 'number' || !Number.isFinite(data.USD) || data.USD <= 0) {
      throw new Error('Mempool.space returned an invalid current BTC/USD price.');
    }
    return data.USD;
  }

  async fetchHistoricalPricesUsd(): Promise<PricePoint[]> {
    const data = await fetchJsonWithRetry<{ prices?: PricePoint[] }>(
      `${this.baseUrl}/v1/historical-price?currency=USD`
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
