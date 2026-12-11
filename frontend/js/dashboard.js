// frontend/js/dashboard.js
// Asks the backend for the figures and draws them. The browser does no counting or adding up.

(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const money = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });
  const date = new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' });

  // One bad timestamp must not stop the whole table from drawing. If a value is missing or is
  // not a date, show it as it is stored (or a dash) instead of throwing "Invalid time value".
  function formatDate(value) {
    if (!value) return '—';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? String(value) : date.format(parsed);
  }

  // [badge text, badge style] for each status stored in the database
  const STATUS = {
    paid: ['Successful', 'success'],
    initialized: ['Pending: checkout started', 'pending'],
    pending: ['Pending: processing', 'pending'],
    unknown: ['Pending: status unclear', 'pending'],
    failed: ['Failed', 'error'],
    abandoned: ['Abandoned', 'neutral'],
    reversed: ['Reversed', 'neutral'],
  };

  // Kept in memory only: reloading the page asks for the password again.
  let password = '';
  let filter = 'all';
  let latestRequest = 0;
  let searchTimer;

  function showMessage(text) {
    $('message').textContent = text;
    $('message').className = 'alert alert--error';
    $('message').hidden = !text;
  }

  // SECURITY: customer names come from a public form, so they are untrusted. textContent
  // shows them as plain text. innerHTML would let a "name" containing HTML run as code (XSS).
  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function cell(label, ...children) {
    const td = element('td');
    td.dataset.label = label;           // CSS shows this label on narrow screens
    td.append(...children);
    return td;
  }

  function row(tx) {
    const [text, kind] = STATUS[tx.status] || [tx.status, 'neutral'];
    const status = cell('Status', element('span', text, `badge badge--${kind}`));
    if (tx.flag === 'mismatch') status.append(element('span', 'Needs review: details did not match', 'badge badge--error'));

    const amount = cell('Amount', element('span', money.format(tx.amountKobo / 100)));
    amount.className = 'num';

    const tr = element('tr');
    tr.append(
      cell('Date', element('span', formatDate(tx.createdAt))),
      cell('Customer', element('span', tx.name || 'No name'), element('small', tx.email || '')),
      cell('Reference', element('code', tx.reference)),
      status,
      amount,
    );
    return tr;
  }

  function render(data) {
    const { summary, transactions, matching, generatedAt } = data;
    $('value').textContent = money.format(summary.successfulValueKobo / 100);
    $('updated').textContent = `As recorded by PayBridge at ${formatDate(generatedAt)}`;
    document.querySelectorAll('[data-count]').forEach((el) => { el.textContent = summary[el.dataset.count]; });

    $('rows').replaceChildren(...transactions.map(row));
    $('table').hidden = transactions.length === 0;
    $('empty').hidden = transactions.length > 0;
    $('empty').textContent = summary.total === 0
      ? 'No transactions yet. Start a payment from the payment form and it will appear here.'
      : 'No transactions match. Clear the search or choose All.';
    $('showing').textContent = matching > transactions.length
      ? `Showing the newest ${transactions.length} of ${matching}`
      : `Showing ${matching} of ${summary.total}`;
  }

  async function load() {
    const requestNumber = ++latestRequest;
    const query = new URLSearchParams({ status: filter, search: $('search').value });
    try {
      const response = await fetch(`/api/dashboard?${query}`, {
        headers: { Authorization: `Bearer ${password}` },
        signal: AbortSignal.timeout(10000),
      });
      const payload = await response.json();
      if (requestNumber !== latestRequest) return;       // an older, slower answer: ignore it

      if (!response.ok) {
        if (response.status === 401 || response.status === 503) {
          $('content').hidden = true;
          $('login').hidden = false;
        }
        showMessage(payload.error?.message || 'The dashboard could not be loaded.');
        return;
      }
      showMessage('');
      try {
        render(payload.data);
      } catch (err) {
        // The server answered, but drawing the page failed. Say so, and log the real reason.
        console.error('Dashboard could not be displayed:', err);
        showMessage(`The server answered, but the page could not display the data (${err.name}: ${err.message}).`);
        return;
      }
      $('login').hidden = true;
      $('content').hidden = false;
    } catch (err) {
      if (requestNumber !== latestRequest) return;
      console.error('Dashboard request failed:', err);
      showMessage(`Could not reach the server (${err.name}: ${err.message}). Any figures shown may be out of date.`);
    }
  }

  $('login').addEventListener('submit', (event) => {
    event.preventDefault();
    password = $('password').value.trim();
    $('password').value = '';
    // HTTP headers cannot carry every character (for example emoji).
    if (!/^[\x20-\x7e]+$/.test(password)) { showMessage('Use letters, numbers and ordinary symbols only.'); return; }
    load();
  });

  $('filters').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-filter]');
    if (!button) return;
    filter = button.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    load();
  });

  $('search').addEventListener('input', () => {
    clearTimeout(searchTimer);                 // wait until typing pauses ("debouncing")
    searchTimer = setTimeout(load, 300);
  });

  $('refresh').addEventListener('click', load);
})();
