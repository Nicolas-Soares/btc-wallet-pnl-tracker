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
  addressError: document.getElementById('address-error'),
  addWalletBtn: document.getElementById('add-wallet-btn'),
  walletsList: document.getElementById('wallets-list'),
  walletFilter: document.getElementById('wallet-filter'),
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

function truncateAddress(address) {
  if (address.length <= 18) return address;
  return `${address.slice(0, 10)}...${address.slice(-8)}`;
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

function renderWallets(portfolio) {
  const count = portfolio.wallets.length;
  els.walletCount.textContent = `${count} wallet${count === 1 ? '' : 's'}`;
  els.walletsList.replaceChildren();

  if (count === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      'No Bitcoin wallets tracked yet. Add a mainnet address above to calculate your PnL.';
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
    title.textContent = wallet.label || truncateAddress(wallet.address);

    const addrText = document.createElement('div');
    addrText.className = 'wallet-address-text';
    addrText.textContent = wallet.address;
    titleWrap.append(title, addrText);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-danger-ghost';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => handleRemoveWallet(wallet));

    header.append(titleWrap, removeBtn);

    const metrics = document.createElement('div');
    metrics.className = 'wallet-metrics';
    metrics.append(
      createMetric(
        'Wallet PnL',
        `${formatSignedUsd(wallet.totalPnlUsd)} (${formatPercent(wallet.totalPnlPercent)})`,
        wallet.totalPnlUsd
      ),
      createMetric('Holdings', formatBtc(wallet.holdingsBtc)),
      createMetric('Unrealized PnL', formatSignedUsd(wallet.unrealizedPnlUsd), wallet.unrealizedPnlUsd),
      createMetric('Realized PnL', formatSignedUsd(wallet.realizedPnlUsd), wallet.realizedPnlUsd),
      createMetric('Cost Basis', formatUsd(wallet.costBasisUsd)),
      createMetric('Current Value', formatUsd(wallet.currentValueUsd))
    );

    const footer = document.createElement('div');
    footer.className = 'wallet-card-footer';

    const txCount = document.createElement('span');
    txCount.className = 'muted-text';
    txCount.textContent = `${wallet.transactionCount} transaction${wallet.transactionCount === 1 ? '' : 's'}`;

    const filterBtn = document.createElement('button');
    filterBtn.type = 'button';
    filterBtn.className = 'btn btn-ghost';
    filterBtn.textContent = 'View Transactions';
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

function renderTransactions(portfolio) {
  els.txTbody.replaceChildren();

  const txs =
    selectedWalletFilter === 'all'
      ? portfolio.transactions
      : portfolio.transactions.filter((tx) => String(tx.walletId) === selectedWalletFilter);

  if (txs.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 8;
    cell.className = 'empty-cell';
    cell.textContent =
      portfolio.walletCount === 0
        ? 'Add a Bitcoin wallet address to view its transaction history.'
        : 'No transactions found for the selected wallet.';
    row.append(cell);
    els.txTbody.append(row);
    return;
  }

  for (const tx of txs) {
    const row = document.createElement('tr');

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
    walletTd.title = tx.walletAddress;

    const typeTd = document.createElement('td');
    const typeBadge = document.createElement('span');
    typeBadge.className = `badge ${tx.type === 'BUY' ? 'badge-buy' : 'badge-sell'}`;
    typeBadge.textContent = tx.type === 'BUY' ? 'Buy' : 'Sell';
    typeTd.append(typeBadge);
    if (tx.isInternalTransfer) {
      const intBadge = document.createElement('span');
      intBadge.className = 'badge badge-internal';
      intBadge.textContent = 'Internal';
      intBadge.title = 'Internal transfer between your tracked wallets (excluded from Total Portfolio PnL)';
      typeTd.append(intBadge);
    }

    const amountTd = document.createElement('td');
    amountTd.className = 'num tabular';
    setHighlightedText(amountTd, `${tx.type === 'BUY' ? '+' : '-'}${formatBtc(tx.btcAmount)}`);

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
}

async function loadPortfolio() {
  els.refreshBtn.disabled = true;
  els.refreshBtn.textContent = 'Refreshing...';
  setBanner('Fetching live Bitcoin transactions and USD prices from Mempool.space...', 'info');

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

async function handleAddWallet(event) {
  event.preventDefault();
  setAddressError('');

  const address = els.walletAddressInput.value.trim();
  const label = els.walletLabelInput.value.trim();

  if (!address) {
    setAddressError('Please enter a Bitcoin mainnet wallet address.');
    els.walletAddressInput.focus();
    return;
  }

  els.addWalletBtn.disabled = true;
  els.addWalletBtn.textContent = 'Adding...';

  try {
    const response = await fetch('/api/wallets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, label: label || null }),
    });
    const data = await response.json();

    if (!response.ok) {
      setAddressError(data.error || 'Could not add wallet.');
      els.walletAddressInput.focus();
      return;
    }

    els.addWalletForm.reset();
    await loadPortfolio();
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
  els.removeDialogAddress.textContent = wallet.address;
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
    await loadPortfolio();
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
els.walletAddressInput.addEventListener('input', () => setAddressError(''));
els.refreshBtn.addEventListener('click', () => loadPortfolio());
els.walletFilter.addEventListener('change', () => {
  selectedWalletFilter = els.walletFilter.value;
  if (currentPortfolio) {
    renderTransactions(currentPortfolio);
  }
});

loadPortfolio();
