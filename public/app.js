const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** @type {any} */
let currentPortfolio = null;
let selectedWalletFilter = 'all';
let selectedTypeFilter = 'all';
/** @type {{ key: string | null, direction: 'descending' | 'ascending' | null }} */
let sortState = { key: null, direction: null };
let providerInfo = { blockchain: 'Mempool.space', prices: 'Mempool.space' };

const els = {
  spotPrice: document.getElementById('spot-price'),
  refreshBtn: document.getElementById('refresh-btn'),
  globalStatus: document.getElementById('global-status'),
  lastUpdated: document.getElementById('last-updated'),
  kpiTotalPnl: document.getElementById('kpi-total-pnl'),
  kpiTotalPnlPct: document.getElementById('kpi-total-pnl-pct'),
  kpiUnrealizedPnl: document.getElementById('kpi-unrealized-pnl'),
  kpiRealizedPnl: document.getElementById('kpi-realized-pnl'),
  kpiHoldingsBtc: document.getElementById('kpi-holdings-btc'),
  kpiAvgBuy: document.getElementById('kpi-avg-buy'),
  kpiCostBasis: document.getElementById('kpi-cost-basis'),
  kpiCurrentValue: document.getElementById('kpi-current-value'),
  walletCount: document.getElementById('wallet-count'),
  addWalletForm: document.getElementById('add-wallet-form'),
  walletAddressInput: document.getElementById('wallet-address'),
  walletLabelInput: document.getElementById('wallet-label'),
  cosignersFields: document.getElementById('cosigners-fields'),
  walletCosigner2Input: document.getElementById('wallet-cosigner-2'),
  walletCosigner3Input: document.getElementById('wallet-cosigner-3'),
  addressError: document.getElementById('address-error'),
  addWalletBtn: document.getElementById('add-wallet-btn'),
  walletsList: document.getElementById('wallets-list'),
  typeFilter: document.getElementById('type-filter'),
  walletFilter: document.getElementById('wallet-filter'),
  txTable: document.getElementById('tx-table'),
  txSortStatus: document.getElementById('tx-sort-status'),
  txTbody: document.getElementById('tx-tbody'),
  removeDialog: document.getElementById('remove-wallet-dialog'),
  removeDialogName: document.getElementById('remove-dialog-wallet-name'),
  removeDialogAddress: document.getElementById('remove-dialog-wallet-address'),
};

/** @type {any} */
let pendingRemoveWallet = null;

function formatUsd(value) {
  return usdFormatter.format(value);
}

function formatSignedUsd(value) {
  if (value > 0) return `+${usdFormatter.format(value)}`;
  if (value < 0) return `-${usdFormatter.format(Math.abs(value))}`;
  return usdFormatter.format(0);
}

function formatBtc(value) {
  return `${Number(value).toFixed(8).replace(/\.?0+$/, '') || '0'} ₿`;
}

function formatPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function maskSix(value) {
  if (!value || value.length <= 12) return value;
  return `${value.slice(0, 6)}...${value.slice(-6)}`;
}

function truncateAddress(address) {
  if (address.startsWith('Zpub2of3:')) {
    const keys = address.slice('Zpub2of3:'.length).split(',');
    const first = keys[0] || address;
    return maskSix(first);
  }
  return maskSix(address);
}

function formatWalletAddressFull(address) {
  if (address.startsWith('Zpub2of3:')) {
    const keys = address.slice('Zpub2of3:'.length).split(',');
    return keys.map(maskSix).join(' · ');
  }
  return maskSix(address);
}

function applyPnlClass(el, value) {
  el.classList.remove('pnl-positive', 'pnl-negative');
  if (value > 0) el.classList.add('pnl-positive');
  else if (value < 0) el.classList.add('pnl-negative');
}

function setHighlightedText(el, text) {
  el.replaceChildren();
  const parts = String(text).split(/(₿|\bBTC\b|\bUSD\b)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part === '₿' || part === 'BTC') {
      const span = document.createElement('span');
      span.className = 'hl-btc';
      span.textContent = part;
      el.append(span);
    } else if (part === 'USD') {
      const span = document.createElement('span');
      span.className = 'hl-usd';
      span.textContent = 'USD';
      el.append(span);
    } else {
      el.append(document.createTextNode(part));
    }
  }
}

function setBanner(message, type = 'info') {
  if (!message) {
    els.globalStatus.hidden = true;
    els.globalStatus.textContent = '';
    els.globalStatus.className = 'status-banner';
    return;
  }
  els.globalStatus.hidden = false;
  setHighlightedText(els.globalStatus, message);
  els.globalStatus.className = `status-banner is-${type}`;
}

function setAddressError(message) {
  if (!message) {
    els.addressError.hidden = true;
    els.addressError.textContent = '';
    els.walletAddressInput.removeAttribute('aria-invalid');
    return;
  }
  els.addressError.hidden = false;
  els.addressError.textContent = message;
  els.walletAddressInput.setAttribute('aria-invalid', 'true');
}

function renderSummary(portfolio) {
  els.spotPrice.textContent = formatUsd(portfolio.currentBtcPriceUsd);
  els.lastUpdated.textContent = `Updated ${dateFormatter.format(new Date(portfolio.updatedAt))}`;

  els.kpiTotalPnl.textContent = formatSignedUsd(portfolio.totalPnlUsd);
  applyPnlClass(els.kpiTotalPnl, portfolio.totalPnlUsd);
  els.kpiTotalPnlPct.textContent =
    portfolio.totalPnlPercent !== null
      ? `${formatPercent(portfolio.totalPnlPercent)} across ${portfolio.walletCount} wallet${portfolio.walletCount === 1 ? '' : 's'}`
      : '';

  els.kpiUnrealizedPnl.textContent = formatSignedUsd(portfolio.unrealizedPnlUsd);
  applyPnlClass(els.kpiUnrealizedPnl, portfolio.unrealizedPnlUsd);

  els.kpiRealizedPnl.textContent = formatSignedUsd(portfolio.realizedPnlUsd);
  applyPnlClass(els.kpiRealizedPnl, portfolio.realizedPnlUsd);

  setHighlightedText(els.kpiHoldingsBtc, formatBtc(portfolio.totalHoldingsBtc));
  els.kpiAvgBuy.textContent =
    portfolio.averageBuyPriceUsd > 0
      ? `Avg buy: ${formatUsd(portfolio.averageBuyPriceUsd)}`
      : 'Avg buy: --';

  els.kpiCostBasis.textContent = formatUsd(portfolio.totalCostBasisUsd);
  els.kpiCurrentValue.textContent = formatUsd(portfolio.totalCurrentValueUsd);
}

function createMetric(label, value, pnlValue = null) {
  const wrap = document.createElement('div');
  wrap.className = 'wallet-metric';

  const labelEl = document.createElement('span');
  labelEl.className = 'wallet-metric-label';
  labelEl.textContent = label;

  const valEl = document.createElement('span');
  valEl.className = 'wallet-metric-val tabular';
  setHighlightedText(valEl, value);
  if (pnlValue !== null) {
    applyPnlClass(valEl, pnlValue);
  }

  wrap.append(labelEl, valEl);
  return wrap;
}

function createWalletTitleButton(wallet, titleEl) {
  const displayName = wallet.label || truncateAddress(wallet.address);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'wallet-title-btn';
  btn.textContent = displayName;
  btn.title = 'Click to rename wallet';
  btn.setAttribute('aria-label', `Edit label for ${displayName}`);
  btn.addEventListener('click', () => startInlineLabelEdit(wallet, titleEl));
  return btn;
}

function startInlineLabelEdit(wallet, titleEl) {
  const inputId = `edit-wallet-label-${wallet.id}`;
  const labelEl = document.createElement('label');
  labelEl.htmlFor = inputId;
  labelEl.className = 'visually-hidden';
  labelEl.textContent = 'Edit wallet label';

  const input = document.createElement('input');
  input.id = inputId;
  input.type = 'text';
  input.className = 'wallet-label-input';
  input.maxLength = 80;
  input.value = wallet.label || '';
  input.setAttribute('autocomplete', 'off');

  titleEl.replaceChildren(labelEl, input);
  input.focus();
  input.select();

  let finished = false;
  const restoreButton = () => {
    titleEl.replaceChildren(createWalletTitleButton(wallet, titleEl));
  };

  async function commitEdit() {
    if (finished) return;
    finished = true;

    const trimmed = input.value.trim().slice(0, 80);
    const nextLabel = trimmed.length > 0 ? trimmed : null;
    const prevLabel = wallet.label || null;

    if (nextLabel === prevLabel) {
      restoreButton();
      return;
    }

    input.disabled = true;
    try {
      const response = await fetch(`/api/wallets/${wallet.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: nextLabel }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || `Failed to update wallet label (HTTP ${response.status})`);
      }

      const savedLabel = data.wallet?.label ?? null;
      wallet.label = savedLabel;

      if (currentPortfolio) {
        for (const tx of wallet.transactions ?? []) {
          tx.walletLabel = savedLabel;
        }
        for (const tx of currentPortfolio.transactions ?? []) {
          if (tx.walletId === wallet.id) {
            tx.walletLabel = savedLabel;
          }
        }
      }

      restoreButton();
      if (currentPortfolio) {
        renderWalletFilterOptions(currentPortfolio);
      }

      const displayWalletName = savedLabel || truncateAddress(wallet.address);
      for (const row of els.txTbody.rows) {
        if (row.dataset.walletId === String(wallet.id) && row.cells[1]) {
          row.cells[1].textContent = displayWalletName;
        }
      }
      setBanner('');
    } catch (error) {
      restoreButton();
      setBanner(error instanceof Error ? error.message : 'Failed to update wallet label.', 'error');
    }
  }

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      void commitEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finished = true;
      restoreButton();
    }
  });

  input.addEventListener('blur', () => {
    if (!finished) {
      void commitEdit();
    }
  });
}

function renderWallets(portfolio) {
  const count = portfolio.wallets.length;
  els.walletCount.textContent = `${count} wallet${count === 1 ? '' : 's'}`;
  els.walletsList.replaceChildren();

  if (count === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      'No Bitcoin wallets tracked yet. Add a mainnet address or xpub/ypub/zpub above to calculate your PnL.';
    els.walletsList.append(empty);
    return;
  }

  for (const wallet of portfolio.wallets) {
    const card = document.createElement('article');
    card.className = 'wallet-card';

    const header = document.createElement('div');
    header.className = 'wallet-card-header';

    const titleWrap = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'wallet-title';
    title.append(createWalletTitleButton(wallet, title));

    const addrText = document.createElement('div');
    addrText.className = 'wallet-address-text';
    addrText.textContent = formatWalletAddressFull(wallet.address);
    titleWrap.append(title, addrText);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-danger-ghost';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => handleRemoveWallet(wallet));

    header.append(titleWrap, removeBtn);

    const metrics = document.createElement('div');
    metrics.className = 'wallet-metrics';
    if (wallet.synced === false) {
      metrics.append(
        createMetric('Wallet PnL', '--'),
        createMetric('Holdings', '--'),
        createMetric('Unrealized PnL', '--'),
        createMetric('Realized PnL', '--'),
        createMetric('Cost Basis', '--'),
        createMetric('Current Value', '--')
      );
    } else {
      const walletPnlDisplay =
        wallet.totalPnlPercent !== null
          ? `${formatSignedUsd(wallet.totalPnlUsd)} (${formatPercent(wallet.totalPnlPercent)})`
          : formatSignedUsd(wallet.totalPnlUsd);

      metrics.append(
        createMetric('Wallet PnL', walletPnlDisplay, wallet.totalPnlUsd),
        createMetric('Holdings', formatBtc(wallet.holdingsBtc)),
        createMetric('Unrealized PnL', formatSignedUsd(wallet.unrealizedPnlUsd), wallet.unrealizedPnlUsd),
        createMetric('Realized PnL', formatSignedUsd(wallet.realizedPnlUsd), wallet.realizedPnlUsd),
        createMetric('Cost Basis', formatUsd(wallet.costBasisUsd)),
        createMetric('Current Value', formatUsd(wallet.currentValueUsd))
      );
    }

    const footer = document.createElement('div');
    footer.className = 'wallet-card-footer';

    const txCount = document.createElement('span');
    if (wallet.synced === false) {
      txCount.className = 'wallet-sync-note';
      txCount.textContent = 'Not synced yet — click Refresh';
    } else {
      txCount.className = 'muted-text';
      const addrSuffix =
        wallet.kind && wallet.kind !== 'address'
          ? ` · ${wallet.derivedAddressCount} active address${wallet.derivedAddressCount === 1 ? '' : 'es'}`
          : '';
      txCount.textContent = `${wallet.transactionCount} transaction${wallet.transactionCount === 1 ? '' : 's'}${addrSuffix}`;
    }

    const filterBtn = document.createElement('button');
    filterBtn.type = 'button';
    filterBtn.className = 'btn btn-ghost';
    filterBtn.textContent = 'View Transactions';
    filterBtn.disabled = wallet.synced === false;
    filterBtn.addEventListener('click', () => {
      selectedWalletFilter = String(wallet.id);
      els.walletFilter.value = selectedWalletFilter;
      renderTransactions(currentPortfolio);
      document.getElementById('tx-heading')?.scrollIntoView({ behavior: 'smooth' });
    });

    footer.append(txCount, filterBtn);
    card.append(header, metrics, footer);
    els.walletsList.append(card);
  }
}

function renderWalletFilterOptions(portfolio) {
  const previous = selectedWalletFilter;
  els.walletFilter.replaceChildren();

  const allOption = document.createElement('option');
  allOption.value = 'all';
  allOption.textContent = `All Wallets (${portfolio.wallets.length})`;
  els.walletFilter.append(allOption);

  let foundPrevious = previous === 'all';
  for (const wallet of portfolio.wallets) {
    const opt = document.createElement('option');
    opt.value = String(wallet.id);
    opt.textContent = wallet.label
      ? `${wallet.label} (${truncateAddress(wallet.address)})`
      : truncateAddress(wallet.address);
    if (opt.value === previous) foundPrevious = true;
    els.walletFilter.append(opt);
  }

  selectedWalletFilter = foundPrevious ? previous : 'all';
  els.walletFilter.value = selectedWalletFilter;
}

function matchesTypeFilter(tx, filterValue) {
  if (filterValue === 'all') return true;
  const isInternal = tx.type === 'INTERNAL' || tx.isInternalTransfer;
  if (filterValue === 'BUY') return tx.type === 'BUY' && !isInternal;
  if (filterValue === 'SELL') return tx.type === 'SELL' && !isInternal;
  if (filterValue === 'INTERNAL') return isInternal;
  if (filterValue === 'INTERNAL_IN') return isInternal && tx.transferDirection === 'IN';
  if (filterValue === 'INTERNAL_OUT') return isInternal && tx.transferDirection === 'OUT';
  return true;
}

function applySortToTbody(announce, columnLabel = '') {
  const rows = Array.from(els.txTbody.rows).filter((row) => row.dataset.defaultIndex !== undefined);
  if (rows.length === 0) {
    if (announce && els.txSortStatus) {
      els.txSortStatus.textContent = sortState.key
        ? `Sorted by ${columnLabel}, ${sortState.direction}, 0 rows`
        : 'Sort cleared, default order, 0 rows';
    }
    return;
  }

  const key = sortState.key;
  const direction = sortState.direction;

  rows.sort((a, b) => {
    const defaultDiff = Number(a.dataset.defaultIndex) - Number(b.dataset.defaultIndex);
    if (!key || !direction) {
      return defaultDiff;
    }

    const factor = direction === 'ascending' ? 1 : -1;

    if (key === 'realizedPnl') {
      const rawA = a.dataset.realizedPnl;
      const rawB = b.dataset.realizedPnl;
      const hasA = rawA !== undefined && rawA !== '';
      const hasB = rawB !== undefined && rawB !== '';
      if (!hasA && !hasB) return defaultDiff;
      if (!hasA) return 1;
      if (!hasB) return -1;
      const diff = Number(rawA) - Number(rawB);
      return diff !== 0 ? factor * diff : defaultDiff;
    }

    const diff = Number(a.dataset[key]) - Number(b.dataset[key]);
    return diff !== 0 ? factor * diff : defaultDiff;
  });

  const canMoveBefore = typeof els.txTbody.moveBefore === 'function';
  for (const row of rows) {
    if (canMoveBefore) {
      els.txTbody.moveBefore(row, null);
    } else {
      els.txTbody.append(row);
    }
  }

  if (announce && els.txSortStatus) {
    els.txSortStatus.textContent = key
      ? `Sorted by ${columnLabel}, ${direction}, ${rows.length} rows`
      : `Sort cleared, default order, ${rows.length} rows`;
  }
}

function handleSort(button) {
  const th = button.closest('th');
  if (!th || !els.txTable) return;
  const key = th.dataset.sortKey;
  if (!key) return;

  if (sortState.key !== key) {
    sortState = { key, direction: 'descending' };
  } else if (sortState.direction === 'descending') {
    sortState = { key, direction: 'ascending' };
  } else {
    sortState = { key: null, direction: null };
  }

  for (const header of els.txTable.tHead.rows[0].cells) {
    header.removeAttribute('aria-sort');
  }
  if (sortState.key && sortState.direction) {
    th.setAttribute('aria-sort', sortState.direction);
  }

  applySortToTbody(true, button.textContent.trim());
}

function renderTransactions(portfolio) {
  els.txTbody.replaceChildren();

  const txs = portfolio.transactions.filter((tx) => {
    const matchesWallet =
      selectedWalletFilter === 'all' || String(tx.walletId) === selectedWalletFilter;
    return matchesWallet && matchesTypeFilter(tx, selectedTypeFilter);
  });

  if (txs.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 8;
    cell.className = 'empty-cell';
    cell.textContent =
      portfolio.walletCount === 0
        ? 'Add a Bitcoin wallet address to view its transaction history.'
        : 'No transactions match the selected filters.';
    row.append(cell);
    els.txTbody.append(row);
    return;
  }

  for (let index = 0; index < txs.length; index++) {
    const tx = txs[index];
    const row = document.createElement('tr');
    row.dataset.walletId = String(tx.walletId);
    row.dataset.defaultIndex = String(index);
    row.dataset.date = String(tx.blockTime);
    row.dataset.amount = String(tx.btcAmount);
    row.dataset.price = String(tx.btcPriceUsd);
    row.dataset.total = String(tx.usdValue);
    row.dataset.realizedPnl = tx.realizedPnlUsd === null ? '' : String(tx.realizedPnlUsd);

    const dateTh = document.createElement('th');
    dateTh.scope = 'row';
    dateTh.className = 'tabular';
    dateTh.textContent = dateFormatter.format(new Date(tx.date));
    if (!tx.confirmed) {
      const pendingBadge = document.createElement('span');
      pendingBadge.className = 'badge badge-pending';
      pendingBadge.textContent = 'Pending';
      dateTh.append(pendingBadge);
    }

    const walletTd = document.createElement('td');
    walletTd.textContent = tx.walletLabel || truncateAddress(tx.walletAddress);

    const isInternal = tx.type === 'INTERNAL' || tx.isInternalTransfer;
    const isInflow = tx.type === 'BUY' || (isInternal && tx.transferDirection === 'IN');

    const typeTd = document.createElement('td');
    if (isInternal) {
      const intBadge = document.createElement('span');
      intBadge.className = 'badge badge-internal';
      intBadge.textContent =
        tx.transferDirection === 'IN'
          ? 'Internal In'
          : tx.transferDirection === 'OUT'
            ? 'Internal Out'
            : 'Internal';
      intBadge.title =
        'Internal transfer between your tracked wallets (excluded from PnL; cost basis carried over)';
      typeTd.append(intBadge);
    } else {
      const typeBadge = document.createElement('span');
      typeBadge.className = `badge ${tx.type === 'BUY' ? 'badge-buy' : 'badge-sell'}`;
      typeBadge.textContent = tx.type === 'BUY' ? 'Buy' : 'Sell';
      typeTd.append(typeBadge);
    }

    const amountTd = document.createElement('td');
    amountTd.className = 'num tabular';
    setHighlightedText(amountTd, `${isInflow ? '+' : '-'}${formatBtc(tx.btcAmount)}`);

    const priceTd = document.createElement('td');
    priceTd.className = 'num tabular';
    priceTd.textContent = formatUsd(tx.btcPriceUsd);

    const totalTd = document.createElement('td');
    totalTd.className = 'num tabular';
    totalTd.textContent = formatUsd(tx.usdValue);

    const realizedTd = document.createElement('td');
    realizedTd.className = 'num tabular';
    if (tx.realizedPnlUsd === null) {
      realizedTd.textContent = '--';
    } else {
      realizedTd.textContent = formatSignedUsd(tx.realizedPnlUsd);
      applyPnlClass(realizedTd, tx.realizedPnlUsd);
    }

    const linkTd = document.createElement('td');
    const link = document.createElement('a');
    link.className = 'tx-link';
    link.href = `https://mempool.space/tx/${encodeURIComponent(tx.txid)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `${tx.txid.slice(0, 8)}...`;
    link.title = tx.txid;
    linkTd.append(link);

    row.append(dateTh, walletTd, typeTd, amountTd, priceTd, totalTd, realizedTd, linkTd);
    els.txTbody.append(row);
  }

  if (sortState.key) {
    applySortToTbody(false);
  }
}

async function loadProviderInfo() {
  try {
    const response = await fetch('/api/health');
    if (!response.ok) return;
    const data = await response.json();
    if (data?.providers?.blockchain && data?.providers?.prices) {
      providerInfo = {
        blockchain: data.providers.blockchain,
        prices: data.providers.prices,
      };
    }
  } catch {
    // Keep default provider names if /api/health is unavailable
  }
}

async function loadPortfolio() {
  els.refreshBtn.disabled = true;
  els.refreshBtn.textContent = 'Refreshing...';
  const loadingMessage =
    providerInfo.blockchain === providerInfo.prices
      ? `Fetching live Bitcoin transactions and USD prices from ${providerInfo.blockchain}...`
      : `Fetching live Bitcoin transactions from ${providerInfo.blockchain} and USD prices from ${providerInfo.prices}...`;
  setBanner(loadingMessage, 'info');

  try {
    const response = await fetch('/api/portfolio');
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || `Request failed with HTTP ${response.status}`);
    }

    currentPortfolio = data;
    renderSummary(data);
    renderWallets(data);
    renderWalletFilterOptions(data);
    renderTransactions(data);
    setBanner('');
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to load portfolio data.';
    setBanner(msg, 'error');
  } finally {
    els.refreshBtn.disabled = false;
    els.refreshBtn.textContent = 'Refresh';
  }
}

function syncCosignerVisibility() {
  const cleaned = els.walletAddressInput.value.replace(/\s+/g, '');
  const isZpub = cleaned.startsWith('Zpub');
  els.cosignersFields.hidden = !isZpub;
  if (!isZpub) {
    els.walletCosigner2Input.value = '';
    els.walletCosigner3Input.value = '';
  }
}

async function handleAddWallet(event) {
  event.preventDefault();
  setAddressError('');

  const address = els.walletAddressInput.value.replace(/\s+/g, '');
  const label = els.walletLabelInput.value.trim();
  const isZpub = address.startsWith('Zpub');
  const cosigner2 = els.walletCosigner2Input.value.replace(/\s+/g, '');
  const cosigner3 = els.walletCosigner3Input.value.replace(/\s+/g, '');

  if (!address) {
    setAddressError('Please enter a Bitcoin mainnet address or xpub/ypub/zpub/Zpub.');
    els.walletAddressInput.focus();
    return;
  }

  if (isZpub && (!cosigner2 || !cosigner3)) {
    els.cosignersFields.hidden = false;
    setAddressError('Please enter all 3 Zpub cosigner keys (Keystores 1, 2, and 3 from Electrum).');
    if (!cosigner2) {
      els.walletCosigner2Input.focus();
    } else {
      els.walletCosigner3Input.focus();
    }
    return;
  }

  els.addWalletBtn.disabled = true;
  els.addWalletBtn.textContent = 'Adding...';

  try {
    const payload = {
      address,
      label: label || null,
      ...(isZpub ? { cosigners: [cosigner2, cosigner3] } : {}),
    };
    const response = await fetch('/api/wallets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json();

    if (!response.ok) {
      setAddressError(data.error || 'Could not add wallet.');
      els.walletAddressInput.focus();
      return;
    }

    els.addWalletForm.reset();
    syncCosignerVisibility();

    // Update UI list locally without fetching Mempool.space until user clicks Refresh
    if (!currentPortfolio) {
      currentPortfolio = {
        updatedAt: new Date().toISOString(),
        currentBtcPriceUsd: 0,
        walletCount: 0,
        transactionCount: 0,
        totalHoldingsBtc: 0,
        totalBoughtBtc: 0,
        totalSoldBtc: 0,
        totalCostBasisUsd: 0,
        totalCurrentValueUsd: 0,
        averageBuyPriceUsd: 0,
        realizedPnlUsd: 0,
        unrealizedPnlUsd: 0,
        totalPnlUsd: 0,
        totalPnlPercent: null,
        wallets: [],
        transactions: [],
      };
    }

    currentPortfolio.wallets.push({
      ...data.wallet,
      scriptType: null,
      derivedAddressCount: 0,
      synced: false,
      transactionCount: 0,
      holdingsBtc: 0,
      totalBoughtBtc: 0,
      totalSoldBtc: 0,
      costBasisUsd: 0,
      currentValueUsd: 0,
      averageBuyPriceUsd: 0,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      totalPnlUsd: 0,
      totalPnlPercent: null,
      transactions: [],
    });
    currentPortfolio.walletCount = currentPortfolio.wallets.length;

    renderWallets(currentPortfolio);
    renderWalletFilterOptions(currentPortfolio);
    setBanner('Wallet added. Click Refresh to fetch data from Mempool.space.', 'info');
  } catch (error) {
    setAddressError(error instanceof Error ? error.message : 'Network error adding wallet.');
    els.walletAddressInput.focus();
  } finally {
    els.addWalletBtn.disabled = false;
    els.addWalletBtn.textContent = 'Add Wallet';
  }
}

function handleRemoveWallet(wallet) {
  pendingRemoveWallet = wallet;
  els.removeDialogName.textContent = wallet.label || truncateAddress(wallet.address);
  els.removeDialogAddress.textContent = formatWalletAddressFull(wallet.address);
  els.removeDialog.returnValue = '';
  els.removeDialog.showModal();
}

async function confirmRemoveWallet(wallet) {
  try {
    const response = await fetch(`/api/wallets/${wallet.id}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 204) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Failed to remove wallet (HTTP ${response.status})`);
    }

    // Update UI list locally without fetching Mempool.space until user clicks Refresh
    if (currentPortfolio) {
      currentPortfolio.wallets = currentPortfolio.wallets.filter((w) => w.id !== wallet.id);
      currentPortfolio.transactions = currentPortfolio.transactions.filter(
        (tx) => tx.walletId !== wallet.id
      );
      currentPortfolio.walletCount = currentPortfolio.wallets.length;
      currentPortfolio.transactionCount = currentPortfolio.transactions.length;

      if (currentPortfolio.walletCount === 0) {
        currentPortfolio.totalHoldingsBtc = 0;
        currentPortfolio.totalBoughtBtc = 0;
        currentPortfolio.totalSoldBtc = 0;
        currentPortfolio.totalCostBasisUsd = 0;
        currentPortfolio.totalCurrentValueUsd = 0;
        currentPortfolio.averageBuyPriceUsd = 0;
        currentPortfolio.realizedPnlUsd = 0;
        currentPortfolio.unrealizedPnlUsd = 0;
        currentPortfolio.totalPnlUsd = 0;
        currentPortfolio.totalPnlPercent = null;
        renderSummary(currentPortfolio);
        setBanner('');
      } else {
        setBanner('Wallet removed. Click Refresh to recalculate portfolio PnL.', 'info');
      }

      renderWallets(currentPortfolio);
      renderWalletFilterOptions(currentPortfolio);
      renderTransactions(currentPortfolio);
    }
  } catch (error) {
    setBanner(error instanceof Error ? error.message : 'Failed to remove wallet.', 'error');
  }
}

els.removeDialog.addEventListener('close', () => {
  const action = els.removeDialog.returnValue;
  els.removeDialog.returnValue = '';
  const wallet = pendingRemoveWallet;
  pendingRemoveWallet = null;

  if (action === 'confirm' && wallet) {
    confirmRemoveWallet(wallet);
  }
});

// Fallback light-dismiss for browsers without native <dialog closedby="any"> support
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutside = (event, dialog) => {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };
  let pressedOutside = false;
  els.removeDialog.addEventListener('pointerdown', (event) => {
    pressedOutside = isOutside(event, els.removeDialog);
  });
  els.removeDialog.addEventListener('pointerup', (event) => {
    if (pressedOutside && isOutside(event, els.removeDialog)) {
      els.removeDialog.close();
    }
    pressedOutside = false;
  });
}

els.addWalletForm.addEventListener('submit', handleAddWallet);
els.walletAddressInput.addEventListener('input', () => {
  setAddressError('');
  syncCosignerVisibility();
});
els.walletCosigner2Input.addEventListener('input', () => setAddressError(''));
els.walletCosigner3Input.addEventListener('input', () => setAddressError(''));
els.refreshBtn.addEventListener('click', () => loadPortfolio());
els.typeFilter.addEventListener('change', () => {
  selectedTypeFilter = els.typeFilter.value;
  if (currentPortfolio) {
    renderTransactions(currentPortfolio);
  }
});
els.walletFilter.addEventListener('change', () => {
  selectedWalletFilter = els.walletFilter.value;
  if (currentPortfolio) {
    renderTransactions(currentPortfolio);
  }
});

els.txTable.addEventListener('command', (event) => {
  if (event.command === '--sort' && event.source) {
    handleSort(event.source);
  }
});

if (!('commandForElement' in HTMLButtonElement.prototype)) {
  for (const button of els.txTable.tHead.querySelectorAll('button[command="--sort"]')) {
    button.addEventListener('click', () => handleSort(button));
  }
}

loadProviderInfo().finally(() => loadPortfolio());
