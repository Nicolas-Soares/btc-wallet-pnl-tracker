import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MempoolClient } from '../src/services/mempool.ts';

const BIP84_TEST_ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';

describe('MempoolClient resilience and concurrency', () => {
  it('retries transient socket/network errors (e.g. ECONNRESET) and succeeds', async () => {
    let attempts = 0;

    const mockFetch: typeof fetch = async () => {
      attempts++;
      if (attempts <= 2) {
        const cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
        throw new TypeError('fetch failed', { cause });
      }
      return new Response(JSON.stringify({ USD: 95_000 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const client = new MempoolClient('https://mempool.test/api', 20, {
      fetchImpl: mockFetch,
      maxRetries: 4,
      retryBaseDelayMs: 1,
      batchDelayMs: 0,
    });

    const price = await client.fetchCurrentBtcPriceUsd();
    assert.equal(price, 95_000);
    assert.equal(attempts, 3);
  });

  it('retries HTTP 429 and 503 responses and succeeds on retry', async () => {
    let attempts = 0;

    const mockFetch: typeof fetch = async () => {
      attempts++;
      if (attempts === 1) {
        return new Response('rate limited', {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Retry-After': '0' },
        });
      }
      if (attempts === 2) {
        return new Response('unavailable', {
          status: 503,
          statusText: 'Service Unavailable',
        });
      }
      return new Response(JSON.stringify({ USD: 96_500 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const client = new MempoolClient('https://mempool.test/api', 20, {
      fetchImpl: mockFetch,
      maxRetries: 4,
      retryBaseDelayMs: 1,
      batchDelayMs: 0,
    });

    const price = await client.fetchCurrentBtcPriceUsd();
    assert.equal(price, 96_500);
    assert.equal(attempts, 3);
  });

  it('includes the underlying network cause in the error message after exhausting retries', async () => {
    let attempts = 0;

    const mockFetch: typeof fetch = async () => {
      attempts++;
      const cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      throw new TypeError('fetch failed', { cause });
    };

    const client = new MempoolClient('https://mempool.test/api', 20, {
      fetchImpl: mockFetch,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      batchDelayMs: 0,
    });

    await assert.rejects(
      () => client.fetchCurrentBtcPriceUsd(),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /ECONNRESET/);
        assert.match(err.message, /fetch failed/);
        return true;
      }
    );
    assert.equal(attempts, 3);
  });

  it('scans receive and change chains sequentially via /txs with max 1 concurrent request', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      inFlight++;
      if (inFlight > maxInFlight) {
        maxInFlight = inFlight;
      }

      // Yield to event loop so any concurrent calls would overlap
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;

      if (requestedUrls.length === 1) {
        return new Response(
          JSON.stringify([
            {
              txid: 'tx-mock-1',
              fee: 100,
              status: { confirmed: true, block_time: 1766664000 },
              vin: [],
              vout: [{ scriptpubkey_address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', value: 100_000 }],
            },
          ]),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }

      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const client = new MempoolClient('https://mempool.test/api', 4, {
      fetchImpl: mockFetch,
      retryBaseDelayMs: 1,
      batchDelayMs: 0,
    });

    const data = await client.discoverWalletData(BIP84_TEST_ZPUB);
    assert.equal(data.kind, 'zpub');
    assert.equal(data.addresses.length, 1);
    assert.equal(data.txs.length, 1);
    assert.ok(requestedUrls.length > 0);
    assert.equal(maxInFlight, 1);
    for (const url of requestedUrls) {
      assert.ok(url.endsWith('/txs'), `Expected /txs endpoint, got ${url}`);
    }
  });

  it('routes address queries to baseUrl and price queries to pricesBaseUrl when configured separately', async () => {
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (url.endsWith('/v1/prices')) {
        return new Response(JSON.stringify({ USD: 98_000 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/v1/historical-price')) {
        return new Response(JSON.stringify({ prices: [{ time: 1766664000, USD: 90_000 }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const client = new MempoolClient('https://esplora.test/api', 20, {
      pricesBaseUrl: 'https://mempool-prices.test/api',
      fetchImpl: mockFetch,
      retryBaseDelayMs: 1,
      batchDelayMs: 0,
    });

    await client.fetchAddressTransactions('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    const spot = await client.fetchCurrentBtcPriceUsd();
    const history = await client.fetchHistoricalPricesUsd();

    assert.equal(spot, 98_000);
    assert.equal(history.length, 1);
    assert.deepEqual(requestedUrls, [
      'https://esplora.test/api/address/bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4/txs',
      'https://mempool-prices.test/api/v1/prices',
      'https://mempool-prices.test/api/v1/historical-price?currency=USD',
    ]);
  });

  it('formats active blockchain and price provider names in getProviderInfo()', () => {
    const defaultClient = new MempoolClient();
    assert.deepEqual(defaultClient.getProviderInfo(), {
      blockchain: 'Mempool.space',
      prices: 'Mempool.space',
    });

    const splitClient = new MempoolClient('https://blockstream.info/api', 20, {
      pricesBaseUrl: 'https://mempool.space/api',
    });
    assert.deepEqual(splitClient.getProviderInfo(), {
      blockchain: 'Blockstream',
      prices: 'Mempool.space',
    });
  });
});
