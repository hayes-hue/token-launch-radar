// Token Launch Radar dashboard: renders window.RADAR (written beside dashboard/ by main.ts).
// A sortable, filterable board of pre-token protocols, a detail view per protocol with the model's
// factor breakdown and the farm plan from board.json, and a separate live view of protocols whose
// token already trades. No network: every figure on the page comes from data.js.
(function () {
  'use strict';
  var D = window.RADAR;
  var app = document.getElementById('app');
  var lede = document.getElementById('lede');
  if (!D || !app) return;
  app.setAttribute('aria-busy', 'false');

  var state = { tab: 'board', q: '', category: 'all', chain: 'all', watchOnly: false, sort: 'rank', dir: 1, selected: null };

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return days + ' days';
  }
  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function cell(row, cls, text) { var td = node('td', cls, text); row.appendChild(td); return td; }

  lede.textContent = 'Snapshot of ' + D.scanned + ' protocols from DefiLlama, as of ' + D.as_of + '. ' +
    D.board_size + ' protocols that record no token are ranked below by implied value; the ' +
    D.live_size + ' largest launched protocols are listed apart at market value, never ranked by the model.';

  function categories() {
    var seen = {};
    D.rows.forEach(function (r) { if (r.category) seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var seen = {};
    D.rows.forEach(function (r) { r.chains.forEach(function (c) { seen[c] = 1; }); });
    return Object.keys(seen).sort();
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (state.watchOnly && !r.on_watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var va = key === 'age' ? (a.age_days === null ? -1 : a.age_days) : a[key];
      var vb = key === 'age' ? (b.age_days === null ? -1 : b.age_days) : b[key];
      if (va === vb) return a.rank - b.rank;
      return (va < vb ? -1 : 1) * state.dir;
    });
    return rows;
  }

  function headerRow(cols) {
    var tr = node('tr');
    cols.forEach(function (c) {
      var th = node('th', c.num ? 'num' : '', c.label + (state.sort === c.key ? (state.dir === 1 ? ' ↑' : ' ↓') : ''));
      th.addEventListener('click', function () {
        if (state.sort === c.key) state.dir = -state.dir;
        else { state.sort = c.key; state.dir = c.key === 'rank' || c.key === 'name' ? 1 : -1; }
        render();
      });
      tr.appendChild(th);
    });
    return tr;
  }

  function boardTable(rows) {
    var table = node('table');
    var thead = node('thead');
    thead.appendChild(headerRow([
      { key: 'rank', label: 'Rank' }, { key: 'name', label: 'Protocol' }, { key: 'category', label: 'Category' },
      { key: 'tvl_usd', label: 'TVL', num: 1 }, { key: 'change_7d', label: '7d', num: 1 },
      { key: 'age', label: 'Tracked', num: 1 }, { key: 'implied_value_usd', label: 'Implied value', num: 1 },
    ]));
    table.appendChild(thead);
    var body = node('tbody');
    rows.forEach(function (r) {
      var tr = node('tr', 'row' + (state.selected === r.slug ? ' sel' : ''));
      var rankTd = cell(tr, 'num', '#' + r.rank);
      rankTd.style.color = 'var(--faint)';
      var nameTd = cell(tr, '');
      nameTd.appendChild(node('span', 'pname', r.name));
      if (r.on_watchlist) nameTd.appendChild(node('span', 'tag watch', 'watchlist'));
      nameTd.appendChild(node('div', 'pslug', r.slug + (r.chains.length ? ' · ' + r.chains.slice(0, 3).join(', ') : '')));
      cell(tr, '', r.category || '—');
      cell(tr, 'num', money(r.tvl_usd));
      var ch = cell(tr, 'num', pct(r.change_7d));
      if (r.change_7d !== null && r.change_7d !== undefined) ch.className = 'num ' + (r.change_7d >= 0 ? 'pos' : 'neg');
      cell(tr, 'num', ageText(r.age_days));
      cell(tr, 'num iv', money(r.implied_value_usd));
      tr.addEventListener('click', function () {
        state.selected = state.selected === r.slug ? null : r.slug;
        render();
      });
      body.appendChild(tr);
    });
    table.appendChild(body);
    return table;
  }

  function liveTable() {
    var table = node('table');
    var thead = node('thead');
    var tr = node('tr');
    ['Protocol', 'Category', 'TVL', 'Market cap', '7d'].forEach(function (label, i) {
      tr.appendChild(node('th', i >= 2 ? 'num' : '', label));
    });
    thead.appendChild(tr);
    table.appendChild(thead);
    var body = node('tbody');
    D.live.forEach(function (r) {
      var tr2 = node('tr');
      var nameTd = cell(tr2, '');
      nameTd.appendChild(node('span', 'pname', r.name));
      nameTd.appendChild(node('div', 'pslug', r.slug));
      cell(tr2, '', r.category || '—');
      cell(tr2, 'num', money(r.tvl_usd));
      cell(tr2, 'num', money(r.mcap_usd));
      var ch = cell(tr2, 'num', pct(r.change_7d));
      if (r.change_7d !== null && r.change_7d !== undefined) ch.className = 'num ' + (r.change_7d >= 0 ? 'pos' : 'neg');
      body.appendChild(tr2);
    });
    table.appendChild(body);
    return table;
  }

  function detail() {
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === state.selected) r = x; });
    if (!r) return null;
    var box = node('section', 'detail');
    box.appendChild(node('h2', '', r.name));
    box.appendChild(node('p', 'sub', (r.category || 'Uncategorised') + ' · ' + (r.chains.join(', ') || 'no chains listed') +
      ' · tracked by DefiLlama since ' + (r.listed_at || 'an unreported date') + (r.on_watchlist ? ' · on the house watchlist' : ' · early find below the $' + (D.floor_usd / 1e6) + 'M watchlist floor')));
    var f = node('div', 'factors');
    [
      [money(r.implied_value_usd), 'Implied value'],
      ['×' + r.factors.peer_multiple.toFixed(2), 'Peer multiple (category)'],
      ['×' + r.factors.growth_factor.toFixed(2), 'Growth factor (7d)'],
      ['×' + r.factors.tenure_factor.toFixed(2) + ' · ×' + r.factors.reach_factor.toFixed(2), 'Tenure · reach factors'],
    ].forEach(function (pair) {
      var d = node('div', 'factor');
      d.appendChild(node('b', '', pair[0]));
      d.appendChild(node('span', '', pair[1]));
      f.appendChild(d);
    });
    box.appendChild(f);
    var figs = node('div', 'figures');
    figs.innerHTML = '';
    [['TVL', money(r.tvl_usd)], ['7d change', pct(r.change_7d)], ['Age with no token', ageText(r.age_days)],
     ['Implied / TVL', (r.implied_value_usd / r.tvl_usd).toFixed(2) + '×'], ['Rank', '#' + r.rank + ' of ' + D.board_size]
    ].forEach(function (pair) {
      var s = node('span');
      s.appendChild(document.createTextNode(pair[0] + ': '));
      s.appendChild(node('b', '', pair[1]));
      figs.appendChild(s);
    });
    box.appendChild(figs);
    box.appendChild(node('h3', '', 'How to farm it'));
    var ol = node('ol', 'plan');
    r.farm_steps.forEach(function (s) { ol.appendChild(node('li', '', s)); });
    box.appendChild(ol);
    return box;
  }

  function render() {
    app.textContent = '';
    var stats = node('div', 'stats');
    [[String(D.scanned), 'Protocols scanned'], [String(D.watchlist_size), 'Watchlist covered'],
     [String(D.board_size), 'Pre-token rows ranked'], [String(D.early_size), 'Early finds below floor'],
     [String(D.live_size), 'Launched, listed apart']
    ].forEach(function (pair) {
      var d = node('div', 'stat');
      d.appendChild(node('b', '', pair[0]));
      d.appendChild(node('span', '', pair[1]));
      stats.appendChild(d);
    });
    app.appendChild(stats);

    var card = node('section', 'model-card');
    card.appendChild(node('h2', '', 'The model · ' + D.model_label));
    var p1 = node('p');
    p1.appendChild(document.createTextNode('Implied value = TVL × '));
    p1.appendChild(node('code', '', 'peer multiple'));
    p1.appendChild(document.createTextNode(' × growth × tenure × reach. The peer multiple is the median market-cap/TVL of launched protocols in the same category, learned from this snapshot; growth reads the 7-day TVL change; tenure rewards years run with no token; reach adds a small premium per extra chain. No protocol is scored by name.'));
    card.appendChild(p1);
    app.appendChild(card);

    var controls = node('div', 'controls');
    var tabs = node('div', 'tabs');
    [['board', 'Pre-token board'], ['live', 'Live tokens']].forEach(function (t) {
      var b = node('button', state.tab === t[0] ? 'on' : '', t[1]);
      b.addEventListener('click', function () { state.tab = t[0]; render(); });
      tabs.appendChild(b);
    });
    controls.appendChild(tabs);
    if (state.tab === 'board') {
      var search = node('input');
      search.type = 'search';
      search.placeholder = 'Search name or slug…';
      search.value = state.q;
      search.addEventListener('input', function () { state.q = search.value; state.selected = null; renderTable(); });
      controls.appendChild(search);
      var catSel = node('select');
      catSel.appendChild(node('option', '', 'All categories'));
      catSel.firstChild.value = 'all';
      categories().forEach(function (c) { var o = node('option', '', c); o.value = c; catSel.appendChild(o); });
      catSel.value = state.category;
      catSel.addEventListener('change', function () { state.category = catSel.value; state.selected = null; renderTable(); });
      controls.appendChild(catSel);
      var chainSel = node('select');
      chainSel.appendChild(node('option', '', 'All chains'));
      chainSel.firstChild.value = 'all';
      chains().forEach(function (c) { var o = node('option', '', c); o.value = c; chainSel.appendChild(o); });
      chainSel.value = state.chain;
      chainSel.addEventListener('change', function () { state.chain = chainSel.value; state.selected = null; renderTable(); });
      controls.appendChild(chainSel);
      var lab = node('label');
      var cb = node('input');
      cb.type = 'checkbox';
      cb.checked = state.watchOnly;
      cb.addEventListener('change', function () { state.watchOnly = cb.checked; state.selected = null; renderTable(); });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode('Watchlist only'));
      controls.appendChild(lab);
    }
    app.appendChild(controls);

    var holder = node('div');
    holder.id = 'table-holder';
    app.appendChild(holder);
    renderTable();
  }

  function renderTable() {
    var holder = document.getElementById('table-holder');
    if (!holder) return;
    holder.textContent = '';
    if (state.tab === 'live') {
      holder.appendChild(node('p', 'count-line', D.live_size + ' launched protocols at the market\u2019s own values. The model never ranks these: their tokens already trade.'));
      holder.appendChild(liveTable());
      return;
    }
    var rows = visibleRows();
    holder.appendChild(node('p', 'count-line', 'Showing ' + rows.length + ' of ' + D.board_size + ' ranked protocols. Click a row for its factor breakdown and farm plan; click a column head to sort.'));
    if (rows.length === 0) {
      holder.appendChild(node('div', 'empty', 'No protocol matches that filter. Loosen the search, category or chain.'));
    } else {
      holder.appendChild(boardTable(rows));
    }
    var d = detail();
    if (d) holder.appendChild(d);
  }

  render();
})();
