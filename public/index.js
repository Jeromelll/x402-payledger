/* global window, document, fetch, btoa, encodeURIComponent */
(function () {
  'use strict';

  var cfg = JSON.parse(document.getElementById('config').textContent);
  var LIMIT = 20;
  var state = { offset: 0, filters: {} };

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        if (key === 'text') node.textContent = attrs[key];
        else if (key === 'html') node.innerHTML = attrs[key];
        else if (key === 'className') node.className = attrs[key];
        else if (attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, attrs[key]);
      });
    }
    (children || []).forEach(function (child) {
      if (child === null || child === undefined) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function short(value, head, tail) {
    var s = String(value || '');
    var h = head || 6;
    var t = tail || 4;
    if (s.length <= h + t + 1) return s;
    return s.slice(0, h) + '…' + s.slice(-t);
  }

  function isoShort(iso) {
    if (!iso) return '—';
    return String(iso).replace('T', ' ').replace(/\.\d+Z$/, 'Z').replace(/Z$/, ' UTC');
  }

  function receiptParam(receipt) {
    var json = JSON.stringify(receipt);
    var b64 = btoa(unescape(encodeURIComponent(json)));
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function explorerTx(hash) {
    return cfg.explorer + '/tx/' + hash;
  }

  function queryString(extra) {
    var params = new URLSearchParams();
    Object.keys(state.filters).forEach(function (key) {
      if (state.filters[key]) params.set(key, state.filters[key]);
    });
    Object.keys(extra || {}).forEach(function (key) {
      params.set(key, extra[key]);
    });
    var s = params.toString();
    return s ? '?' + s : '';
  }

  // --- summary cards -------------------------------------------------------
  function renderSummary(summary) {
    document.getElementById('stat-count').textContent = String(summary.count);
    document.getElementById('stat-payers').textContent = String(summary.payers);
    var volume = '0';
    if (summary.assets && summary.assets.length > 0) {
      volume = summary.assets
        .map(function (a) {
          var display = formatBaseUnits(a.amount, cfg.decimals);
          return display + ' ' + a.assetCode;
        })
        .join(' · ');
    }
    document.getElementById('stat-volume').textContent = volume;
    document.getElementById('stat-latest').textContent = summary.lastClosedAt ? isoShort(summary.lastClosedAt) : '—';
  }

  function formatBaseUnits(units, decimals) {
    var s = String(units);
    var negative = s.charAt(0) === '-';
    if (negative) s = s.slice(1);
    while (s.length <= decimals) s = '0' + s;
    var whole = s.slice(0, s.length - decimals);
    var frac = s.slice(s.length - decimals).replace(/0+$/, '');
    return (negative ? '-' : '') + whole + (frac ? '.' + frac : '');
  }

  // --- receipts table ------------------------------------------------------
  function renderReceipts(result) {
    var body = document.getElementById('receipts-body');
    body.textContent = '';
    if (!result.receipts || result.receipts.length === 0) {
      body.appendChild(el('tr', null, [el('td', { colspan: '6', className: 'empty', text: 'No receipts yet. Run a paid request to create the first one.' })]));
    }
    result.receipts.forEach(function (entry) {
      var verifyHref = '/verify?receipt=' + receiptParam(entry.receipt);
      var row = el('tr', null, [
        el('td', { title: entry.closedAt, text: isoShort(entry.closedAt) }),
        el('td', null, [el('code', { text: entry.endpoint })]),
        el('td', { title: entry.payer }, [
          el('a', { href: cfg.explorer + '/account/' + entry.payer, target: '_blank', rel: 'noreferrer', text: short(entry.payer, 8, 6) }),
        ]),
        el('td', { className: 'num', title: entry.amount + ' base units', text: entry.amountDisplay + ' ' + entry.assetCode }),
        el('td', null, [
          el('a', { href: explorerTx(entry.txHash), target: '_blank', rel: 'noreferrer', title: entry.txHash, text: short(entry.txHash, 10, 6) }),
        ]),
        el('td', null, [
          el('a', { href: verifyHref, title: 'Verify this receipt', text: 'verify' }),
          el('span', { text: ' · ' }),
          el('span', { title: entry.id, className: 'hint', text: short(entry.id, 8, 4) }),
        ]),
      ]);
      body.appendChild(row);
    });

    var pager = document.getElementById('pager');
    pager.textContent = '';
    var from = result.total === 0 ? 0 : result.offset + 1;
    var to = result.offset + result.count;
    pager.appendChild(el('span', { text: 'Showing ' + from + '–' + to + ' of ' + result.total }));
    if (result.offset > 0) {
      var prev = el('button', { className: 'button ghost', type: 'button', text: '← Newer' });
      prev.addEventListener('click', function () {
        state.offset = Math.max(0, state.offset - LIMIT);
        refreshReceipts();
      });
      pager.appendChild(prev);
    }
    if (result.offset + result.count < result.total) {
      var next = el('button', { className: 'button ghost', type: 'button', text: 'Older →' });
      next.addEventListener('click', function () {
        state.offset += LIMIT;
        refreshReceipts();
      });
      pager.appendChild(next);
    }
  }

  function refreshReceipts() {
    var url = '/api/receipts' + queryString({ limit: String(LIMIT), offset: String(state.offset) });
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (result.error) throw new Error(result.error);
        renderReceipts(result);
      })
      .catch(function (err) {
        var body = document.getElementById('receipts-body');
        body.textContent = '';
        body.appendChild(el('tr', null, [el('td', { colspan: '6', className: 'empty', text: 'Could not load receipts: ' + err.message })]));
      });
    document.getElementById('csv-link').setAttribute('href', '/api/receipts.csv' + queryString({}));
  }

  function refreshSummary() {
    fetch('/api/receipts/summary')
      .then(function (r) { return r.json(); })
      .then(renderSummary)
      .catch(function () { /* cards keep their placeholder */ });
  }

  function refresh() {
    refreshSummary();
    refreshReceipts();
  }

  // --- filters -------------------------------------------------------------
  function setupFilters() {
    var form = document.getElementById('filters');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var data = new FormData(form);
      state.filters = {};
      data.forEach(function (value, key) {
        if (String(value).trim() !== '') state.filters[key] = String(value).trim();
      });
      state.offset = 0;
      refreshReceipts();
    });
    document.getElementById('clear-filters').addEventListener('click', function () {
      form.reset();
      state.filters = {};
      state.offset = 0;
      refreshReceipts();
    });
  }

  // --- demo payment --------------------------------------------------------
  function renderSteps(steps) {
    var list = document.getElementById('pay-steps');
    list.textContent = '';
    (steps || []).forEach(function (s) {
      var li = el('li', { className: s.status && s.status >= 400 ? 'fail' : s.status === 200 ? 'ok' : '' });
      li.appendChild(el('span', { className: 'step-name', text: s.step }));
      li.appendChild(document.createTextNode(s.detail || ''));
      if (s.txHash) {
        li.appendChild(document.createTextNode(' '));
        li.appendChild(el('a', { href: explorerTx(s.txHash), target: '_blank', rel: 'noreferrer', text: 'tx ' + short(s.txHash, 10, 6) }));
      }
      list.appendChild(li);
    });
  }

  function runDemo(path) {
    var buttons = document.querySelectorAll('#pay-buttons button');
    buttons.forEach(function (b) { b.disabled = true; });
    var steps = document.getElementById('pay-steps');
    steps.textContent = '';
    var waiting = el('li', { className: '', text: 'Requesting a 402 quote, paying on Stellar testnet, waiting for confirmation…' });
    steps.appendChild(waiting);
    fetch('/api/demo/pay', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: path }),
    })
      .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body }; }); })
      .then(function (res) {
        var body = res.body || {};
        if (body.steps) {
          renderSteps(body.steps);
        } else {
          steps.textContent = '';
          steps.appendChild(el('li', { className: 'fail', text: body.error || 'payment failed' }));
        }
        if (body.ok && body.receipt) {
          var verifyUrl = '/verify?receipt=' + receiptParam(body.receipt);
          steps.appendChild(el('li', { className: 'ok' }, [
            document.createTextNode('Signed receipt ' + short(body.receiptId, 12, 6) + ' — '),
            el('a', { href: verifyUrl, text: 'open the verifier →' }),
          ]));
        }
        buttons.forEach(function (b) { b.disabled = false; });
        refresh();
      })
      .catch(function (err) {
        steps.textContent = '';
        steps.appendChild(el('li', { className: 'fail', text: 'Payment failed: ' + err.message }));
        buttons.forEach(function (b) { b.disabled = false; });
      });
  }

  function setupDemo() {
    if (!cfg.demoPayerEnabled) return;
    var wrap = document.getElementById('pay-buttons');
    (cfg.resources || []).forEach(function (resource) {
      var btn = el('button', {
        className: 'button',
        type: 'button',
        text: 'Pay ' + resource.priceDisplay + ' ' + cfg.assetCode + ' → GET ' + resource.path,
      });
      btn.addEventListener('click', function () { runDemo(resource.path); });
      wrap.appendChild(btn);
    });
  }

  setupFilters();
  setupDemo();
  refresh();
})();
