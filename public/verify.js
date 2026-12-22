/* global window, document, fetch */
(function () {
  'use strict';

  var cfg = JSON.parse(document.getElementById('config').textContent);
  var form = document.getElementById('verify-form');
  var input = document.getElementById('receipt-input');
  var statusEl = document.getElementById('verify-status');
  var resultEl = document.getElementById('verify-result');

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        if (key === 'text') node.textContent = attrs[key];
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

  function pill(ok, okText, failText) {
    return el('span', { className: 'pill ' + (ok ? 'ok' : 'fail'), text: ok ? (okText || 'pass') : (failText || 'fail') });
  }

  function kv(rows) {
    var dl = el('dl', { className: 'kv' });
    rows.forEach(function (row) {
      dl.appendChild(el('dt', { text: row[0] }));
      var dd = el('dd');
      dd.appendChild(row[1]);
      dl.appendChild(dd);
    });
    return dl;
  }

  function checksTable(checks) {
    if (!checks || checks.length === 0) return el('p', { className: 'hint', text: 'No on-chain checks ran.' });
    var tbody = el('tbody');
    checks.forEach(function (c) {
      tbody.appendChild(el('tr', { className: c.ok ? '' : 'bad' }, [
        el('td', { text: c.label }),
        el('td', null, [pill(c.ok)]),
        el('td', null, [el('code', { text: c.expected || '—' })]),
        el('td', null, [el('code', { text: c.actual || '—' })]),
      ]));
    });
    return el('table', { className: 'checks' }, [
      el('thead', null, [el('tr', null, [
        el('th', { text: 'Check' }), el('th', { text: 'Result' }), el('th', { text: 'Expected' }), el('th', { text: 'Observed' }),
      ])]),
      tbody,
    ]);
  }

  function renderReport(r) {
    resultEl.textContent = '';
    var wrap = el('div', { className: 'report ' + (r.valid ? 'valid' : 'invalid') });

    var verdict = el('div', { className: 'verdict' }, [
      el('span', { className: 'badge-big ' + (r.valid ? 'ok' : 'fail'), text: r.valid ? 'VALID RECEIPT' : 'INVALID RECEIPT' }),
    ]);
    if (r.receiptId) verdict.appendChild(el('span', { className: 'mono', text: r.receiptId }));
    wrap.appendChild(verdict);

    if (r.errors && r.errors.length > 0) {
      wrap.appendChild(el('ul', { className: 'errors' }, r.errors.map(function (e) { return el('li', { text: e }); })));
    }

    var sigRows = [
      ['Canonical hash matches payload', pill(r.hash.valid)],
      ['Ed25519 signature', pill(r.signature.valid)],
      ['Signer', el('code', { text: r.signature.signer || '—' })],
      ['Trusted seller key', r.signature.trusted
        ? el('span', { className: 'pill ok', text: 'yes' })
        : el('span', { className: 'pill neutral', text: 'no (unrecognised key)' })],
    ];
    var sigSection = el('section', null, [el('h3', { text: 'Signature' }), kv(sigRows)]);

    var chainSection = el('section', null, [el('h3', { text: 'On-chain re-check' })]);
    if (r.onchain.valid) {
      chainSection.appendChild(el('p', null, [el('span', { className: 'pill ok', text: 'payment re-verified against Stellar testnet' })]));
    } else {
      chainSection.appendChild(el('p', null, [
        el('span', { className: 'pill fail', text: r.onchain.code || 'failed' }),
        document.createTextNode(' ' + (r.onchain.detail || '')),
      ]));
    }
    var ev = r.onchain.evidence;
    if (ev) {
      var dl = el('dl', { className: 'facts compact' });
      function fact(label, node) {
        dl.appendChild(el('div', null, [el('dt', { text: label }), el('dd', null, [node])]));
      }
      var sourceLabel = r.onchain.source === 'horizon'
        ? 'Horizon fallback (RPC getTransaction returned NOT_FOUND; raw SEP-41 contract event unavailable)'
        : r.onchain.source === 'rpc'
          ? 'Stellar RPC getTransaction'
          : '—';
      fact('Verification source', el('span', { text: sourceLabel }));
      fact('Transaction', el('a', { href: cfg.explorer + '/tx/' + ev.txHash, target: '_blank', rel: 'noreferrer' }, [el('code', { text: ev.txHash })]));
      fact('Ledger', el('span', null, [el('code', { text: String(ev.ledger) }), document.createTextNode(' · closed ' + ev.closedAt)]));
      fact('Payer → pay-to', el('span', null, [el('code', { text: ev.payer }), document.createTextNode(' → '), el('code', { text: ev.payTo })]));
      fact('Matched transfer', el('span', null, [el('code', { text: ev.amount }), document.createTextNode(' base units of '), el('code', { text: ev.assetContractId })]));
      chainSection.appendChild(dl);
    }

    wrap.appendChild(el('div', { className: 'report-grid' }, [sigSection, chainSection]));
    wrap.appendChild(el('h3', { text: 'Checks performed' }));
    wrap.appendChild(checksTable(r.onchain.checks));

    if (r.receipt) {
      var details = el('details');
      details.appendChild(el('summary', { text: 'Receipt JSON' }));
      details.appendChild(el('pre', { className: 'json', text: JSON.stringify(r.receipt, null, 2) }));
      wrap.appendChild(details);
    }
    resultEl.appendChild(wrap);
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var value = input.value.trim();
    if (!value) {
      statusEl.textContent = 'Paste a receipt first.';
      return;
    }
    statusEl.textContent = 'Recomputing hash, checking signature and re-reading the chain…';
    var buttons = form.querySelectorAll('button');
    buttons.forEach(function (b) { b.disabled = true; });
    fetch('/api/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ receipt: value }),
    })
      .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body && res.body.error ? res.body.error : 'verification failed');
        renderReport(res.body);
        statusEl.textContent = '';
      })
      .catch(function (err) {
        statusEl.textContent = 'Error: ' + err.message;
      })
      .finally(function () {
        buttons.forEach(function (b) { b.disabled = false; });
      });
  });

  document.getElementById('clear-verify').addEventListener('click', function () {
    input.value = '';
    resultEl.textContent = '';
    statusEl.textContent = '';
  });
})();
