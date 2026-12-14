
// Set by the background code at the end of this file (one background per section).
let setBackground = () => {};
const $ = id => document.getElementById(id);
let manualEnabled = false; // set from the database switch (manual sign-in for testing)
const state = { code: null, user: null, view: 'home', tab: 'wikelo', list: false };
// Every view or session change invalidates earlier loads,
// so a slow response cannot overwrite the current screen.
let renderId = 0;
// User text is always inserted as text, never as HTML.
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function card(...children) {
  const node = el('article', undefined, 'card');
  node.append(...children.filter(Boolean));
  return node;
}

// ---------- Priority levels: P1 (urgent, gold star), P2 (important, silver star), P3 (normal, cyan star) ----------
// Missions and items go from 1 (the most urgent) to 3 (normal). Needs patch_08_priority_levels.sql. Without it every mission
// and item counts as P3, except what was already a priority before (an item with the old star, a restock with nothing
// in the vault): that one is P1.
const PRIO_NAMES = { 1: 'Urgent', 2: 'Important', 3: 'Normal' };
const PRIO_STAR_SHAPE = 'five'; // 'five' = classic 5-point star, 'compass' = the 4-point star of the AzKz logo
const SVG_NS = 'http://www.w3.org/2000/svg';
(function addPrioSprite() {
  const shapes = {"five": "M12.00,1.60L14.91,8.60L22.46,9.20L16.71,14.13L18.47,21.50L12.00,17.55L5.53,21.50L7.29,14.13L1.54,9.20L9.09,8.60Z", "compass": "M12.00,0.50L14.44,9.56L23.50,12.00L14.44,14.44L12.00,23.50L9.56,14.44L0.50,12.00L9.56,9.56Z"};
  const d = shapes[PRIO_STAR_SHAPE] || shapes.five;
  const cy = PRIO_STAR_SHAPE === 'compass' ? 12 : 12.6;
  const look = { 1: ['gold', '#8a5d00', '#fff6cf'], 2: ['silver', '#4a4f55', '#ffffff'], 3: ['cyan', '#04607f', '#eafcff'] };
  const symbols = [1, 2, 3].map(n => `<symbol id="azp-p${n}" viewBox="0 0 24 24">` +
    `<path d="${d}" fill="url(#azp-${look[n][0]})" stroke="${look[n][1]}" stroke-width=".9" stroke-linejoin="miter"/>` +
    `<path d="${d}" fill="none" stroke="${look[n][2]}" stroke-opacity=".55" stroke-width=".5" stroke-linejoin="miter" ` +
    `transform="translate(12 ${cy}) scale(.8) translate(-12 -${cy})"/></symbol>`).join('');
  const grad = (id, stops) => `<linearGradient id="azp-${id}" x1="0" y1="0" x2="1" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
  document.body.insertAdjacentHTML('afterbegin', '<svg id="azp-sprite" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute;overflow:hidden"><defs>' +
    grad('gold', [[0, '#f7e7a3'], [.35, '#e8b429'], [.6, '#f4dd8c'], [1, '#d79a12']]) +
    grad('silver', [[0, '#f4f4f4'], [.4, '#8f9399'], [.62, '#dcdfe3'], [1, '#6f7378']]) +
    grad('cyan', [[0, '#d4f9ff'], [.4, '#4de3f0'], [.62, '#8defff'], [1, '#0aa6d8']]) + '</defs>' + symbols + '</svg>');
})();
const prioNumber = n => (Number(n) === 1 || Number(n) === 2 || Number(n) === 3 ? Number(n) : 3);
function prioStar(level, size) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'pstar');
  svg.setAttribute('width', String(size || 18));
  svg.setAttribute('height', String(size || 18));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#azp-p' + prioNumber(level));
  svg.append(use);
  return svg;
}
// The small badge: the colored star and "P1" / "P2" / "P3".
function prioChip(level) {
  const n = prioNumber(level);
  const chip = el('span', undefined, 'pchip p' + n);
  chip.title = `Priority P${n}: ${PRIO_NAMES[n]}`;
  chip.append(prioStar(n, 16), document.createTextNode('P' + n));
  return chip;
}
// The three choices as one row of radio buttons (the mission form). Native radios, so the keyboard works as usual.
function buildPrioSeg(box, name, current) {
  box.replaceChildren(...[1, 2, 3].map(n => {
    const label = el('label');
    const input = el('input');
    input.type = 'radio';
    input.name = name;
    input.value = String(n);
    input.defaultChecked = n === current;
    label.append(input, prioStar(n, 18), el('span', `P${n}`), el('small', PRIO_NAMES[n], 'muted'));
    return label;
  }));
}
// A small menu under a button to choose the level (the Item list). One menu at a time; Escape or a click outside closes it.
let prioMenuEl = null;
let prioMenuAnchor = null;
function closePrioMenu() {
  if (prioMenuEl) prioMenuEl.remove();
  if (prioMenuAnchor) prioMenuAnchor.setAttribute('aria-expanded', 'false');
  prioMenuEl = prioMenuAnchor = null;
}
function openPrioMenu(anchor, current, onPick) {
  const same = prioMenuAnchor === anchor;
  closePrioMenu();
  if (same) return;
  const menu = el('div', undefined, 'prio-menu');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Priority');
  [1, 2, 3].forEach(n => {
    const b = el('button', undefined, 'prio-opt' + (n === current ? ' on' : ''));
    b.type = 'button';
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', String(n === current));
    b.append(prioStar(n, 18), el('span', `P${n} · ${PRIO_NAMES[n]}`));
    b.onclick = () => { const a = anchor; closePrioMenu(); a.focus(); if (n !== current) onPick(n); };
    b.onkeydown = e => {
      const all = [...menu.querySelectorAll('button')];
      const at = all.indexOf(b);
      if (e.key === 'ArrowDown') { e.preventDefault(); all[(at + 1) % all.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); all[(at + all.length - 1) % all.length].focus(); }
    };
    menu.append(b);
  });
  document.body.append(menu);
  anchor.setAttribute('aria-expanded', 'true');
  prioMenuEl = menu;
  prioMenuAnchor = anchor;
  placePrioMenu();
  (menu.querySelector('.on') || menu.querySelector('button')).focus();
}
// The menu follows its button (a phone fires scroll and resize events when its address bar shows or hides).
function placePrioMenu() {
  if (!prioMenuEl || !prioMenuAnchor) return;
  if (!prioMenuAnchor.isConnected) { closePrioMenu(); return; }
  const box = prioMenuAnchor.getBoundingClientRect();
  if (box.bottom < 0 || box.top > window.innerHeight) { closePrioMenu(); return; }
  const width = prioMenuEl.offsetWidth;
  const height = prioMenuEl.offsetHeight;
  const below = box.bottom + 6 + height <= window.innerHeight;
  prioMenuEl.style.left = Math.min(Math.max(8, box.right - width), window.innerWidth - width - 8) + 'px';
  prioMenuEl.style.top = (below ? box.bottom + 6 : Math.max(8, box.top - 6 - height)) + 'px';
}
document.addEventListener('click', e => {
  if (prioMenuEl && !e.target.closest('.prio-menu') && !e.target.closest('[data-prio-anchor]')) closePrioMenu();
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && prioMenuEl) { e.preventDefault(); e.stopPropagation(); const a = prioMenuAnchor; closePrioMenu(); if (a) a.focus(); }
}, true);
window.addEventListener('resize', placePrioMenu);
window.addEventListener('scroll', placePrioMenu, { passive: true });
// In-app replacement for the browser confirm box. Resolves to true or false.
function askConfirm(message) {
  const dialog = $('confirm-dialog');
  if (dialog.open) return Promise.resolve(false);
  $('confirm-message').textContent = message;
  dialog.returnValue = ''; // Escape closes the dialog and counts as "no"
  dialog.showModal();
  $('confirm-cancel').focus(); // the safe option is the default
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}
// Floating notices: success messages fade on their own; others stay until dismissed.
let noticeTimer;
new MutationObserver(() => {
  clearTimeout(noticeTimer);
  const text = $('status').textContent;
  const success = /^(Published|Sale (submitted|approved|rejected)|Request updated|Handle saved|Sent |This transfer had|Item saved|Item deleted|Items imported|Event saved|Mission saved|Priority |Request cancelled|Listing |AKP updated|AKP were already|Cleanup (done|sent|rejected|cancelled)|Purchase (order sent|approved|rejected)|Order (approved|rejected)|Party loot (approved|rejected)|Conversion (requested|cancelled|approved|rejected|settings saved)|Logs? deleted|Add to Vault delivery sent|Mission (taken|left)|aUEC marked|AKP transfers (on|off))/.test(text);
  $('status').classList.toggle('success', success);
  $('notice').hidden = !text;
  if (success) noticeTimer = setTimeout(() => { $('status').textContent = ''; }, 6000);
}).observe($('status'), { childList: true });
$('notice-close').onclick = () => { $('status').textContent = ''; };
$('confirm-ok').onclick = () => $('confirm-dialog').close('ok');
$('confirm-cancel').onclick = () => $('confirm-dialog').close();
function rsiLink(handle) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(handle))) return null;
  const a = el('a', 'RSI profile: ' + handle + ' ↗');
  a.href = 'https://robertsspaceindustries.com/citizens/' + encodeURIComponent(handle);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
// Only files in the img/ folder or https URLs are accepted.
function imageSrc(value) {
  const url = String(value || '').trim();
  if (/^img\/[A-Za-z0-9_-]+\.(webp|png|jpe?g)$/i.test(url)) return url;
  return /^https:\/\/\S+$/i.test(url) ? url : null;
}
// Returns null when there is no image; if loading fails, it is removed and the plain background stays.
function image(value, alt, className, onError) {
  const src = imageSrc(value);
  if (!src) return null;
  const img = el('img', undefined, className);
  img.alt = alt;
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => { img.remove(); if (onError) onError(); };
  img.src = src;
  return img;
}
function openDetail(x) {
  const isOrg = x.seller_type === 'org';
  const missing = el('p', 'Image not available', 'muted');
  missing.hidden = !!imageSrc(x.image_url);
  const parts = [
    image(x.image_url, x.title, 'detail-image', () => { missing.hidden = false; }),
    missing, el('h2', x.title), el('p', x.description, 'description'), price(x),
    x.seller ? el('p', 'Posted by: ' + x.seller, 'muted') : null,
    x.seller && !isOrg ? rsiLink(x.seller) : null,
  ];
  $('detail-body').replaceChildren(...parts.filter(Boolean), ...requestButtons(x));
  $('detail').showModal();
}
// Card with a background image; opens from its button or by clicking it.
function imageCard(x, ...body) {
  const open = el('button', 'View listing');
  open.onclick = () => openDetail(x);
  // Same structure for every listing: title bar on top, fields anchored at the bottom.
  const header = el('div', undefined, 'listing-title');
  const title = el('h3', x.title);
  title.title = x.title;
  header.append(title);
  const content = el('div', undefined, 'listing-body');
  const actions = el('div', undefined, 'listing-actions');
  actions.append(open);
  content.append(...body, actions);
  const node = card(header, content);
  node.classList.add('listing', 'clickable');
  const bg = image(x.image_url, '', 'card-bg');
  if (bg) node.prepend(bg);
  node.addEventListener('click', e => { if (!e.target.closest('a, button')) openDetail(x); });
  return node;
}
// A line that keeps its place even when there is nothing to show.
function listingLine(content, className) {
  const line = el('div', undefined, 'listing-line' + (className ? ' ' + className : ''));
  if (content) line.append(content);
  return line;
}
// Request buttons shown inside a public listing: one per currency. The server repeats every check.
function requestButtons(x) {
  if (!(state.user && state.user.is_member) || state.view === 'shop' && state.tab === 'admin_listings') return [];
  if (state.user.needs_handle) return [el('p', 'Set your handle to send requests.', 'muted')];
  // Errors are shown inside the dialog, which covers the page status line.
  const message = el('p', '', 'muted');
  message.setAttribute('role', 'status');
  const bar = el('div', undefined, 'toolbar');
  [['AKP', x.price_points], ['AUEC', x.price_auec]].filter(([, value]) => hasPrice(value))
    .forEach(([currency, value], i) => {
      const label = formatNumber(value) + ' ' + currencyName(currency);
      const button = el('button', `Request for ${label}`, i === 0 ? 'primary' : undefined);
      button.onclick = async () => {
        const extra = currency === 'AUEC' ? ' You pay the aUEC in game on delivery. No AKP are used.' : '';
        if (!await askConfirm(`Request "${x.title}" for ${label}?${extra}`)) return;
        bar.querySelectorAll('button').forEach(b => { b.disabled = true; });
        message.textContent = 'Sending…';
        const code = state.code;
        try {
          await api.createRequest({ code, post_type: x.type, post_id: x.id, currency, expected_amount: value });
          if (code !== state.code) return;
          message.textContent = 'Request sent. Follow it in your account menu, under Requests.';
          refreshUser();
        } catch (err) {
          message.textContent = err.message;
          bar.querySelectorAll('button').forEach(b => { b.disabled = false; });
        }
      };
      bar.append(button);
    });
  return [bar, message];
}
const STATUS_NAMES = {
  quote: 'Waiting for a price', quoted: 'Price offered', pending: 'Pending', accepted: 'Accepted',
  completed: 'Completed', rejected: 'Rejected', cancelled: 'Cancelled',
};
function requestCard(r) {
  const buttons = el('div', undefined, 'toolbar');
  const price = r.amount === null ? '' : formatNumber(r.amount) + ' ' + currencyName(r.currency);
  const texts = {
    accept: 'Accept', reject: 'Reject', cancel: 'Cancel request', confirm: 'Confirm completion',
    accept_quote: 'Accept price',
  };
  const questions = {
    accept: 'Accept this request? You will be responsible for it.',
    reject: 'Reject this request?',
    cancel: 'Cancel this request?',
    confirm: r.currency === 'AUEC'
      ? 'Confirm that the delivery and the aUEC payment in game are done? This cannot be undone. No AKP move for this request.'
      : 'Confirm that the delivery or work is done? This cannot be undone. AKP move when both sides confirm.',
    accept_quote: `Accept ${price}? That amount is reserved until both sides confirm.`,
  };
  const run = async (send) => {
    buttons.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const code = state.code;
    try {
      await send(code);
      if (code !== state.code) return;
      $('status').textContent = 'Request updated.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      buttons.querySelectorAll('button').forEach(b => { b.disabled = false; });
    }
  };
  let quote = null;
  r.actions.forEach(action => {
    if (action === 'quote') {
      const amount = el('input');
      Object.assign(amount, { type: 'number', min: '1', step: '1', value: r.amount === null ? '' : r.amount });
      const note = el('input');
      Object.assign(note, { maxLength: 300, value: r.quote_note || '' });
      const amountLabel = el('label', 'Price in AKP');
      amountLabel.append(amount);
      const noteLabel = el('label', 'Note for the member (optional)');
      noteLabel.append(note);
      const send = el('button', r.status === 'quoted' ? 'Change price' : 'Send price',
        r.status === 'quote' ? 'primary' : undefined);
      send.onclick = async () => {
        if (!/^[1-9][0-9]*$/.test(amount.value)) { $('status').textContent = 'Enter a whole price in AKP.'; return; }
        if (!await askConfirm(`Offer ${formatNumber(amount.value)} AKP for "${r.title}"?`)) return;
        run(code => api.quoteRequest(code, r.id, amount.value, note.value));
      };
      quote = el('div');
      quote.append(amountLabel, noteLabel, send);
      return;
    }
    const main = ['accept', 'confirm', 'accept_quote'].includes(action);
    const button = el('button', texts[action], main ? 'primary' : undefined);
    button.onclick = async () => {
      if (!await askConfirm(questions[action])) return;
      run(code => (action === 'accept_quote'
        ? api.acceptQuote(code, r.id, r.amount) : api.updateRequest(code, r.id, action)));
    };
    buttons.append(button);
  });
  const role = r.side === 'buyer' ? 'Seller: ' : 'Buyer: ';
  const contact = r.side === 'buyer' ? r.handler : r.counterpart;
  const kinds = { item: 'Shop item', service: 'Shop service', custom: 'Custom service' };
  return card(...[
    el('h3', r.title),
    el('p', kinds[r.post_type] || '', 'muted'),
    el('p', STATUS_NAMES[r.status] || r.status, 'status-' + r.status),
    el('p', price || 'No price yet', price ? 'akp' : 'muted'),
    r.details ? el('p', r.details, 'description') : null,
    r.quote_note ? el('p', 'Note from the organization: ' + r.quote_note, 'description') : null,
    el('p', role + r.counterpart + (r.handler ? ' (handled by ' + r.handler + ')' : '')),
    contact && r.status === 'accepted' ? rsiLink(contact) : null,
    r.status === 'accepted'
      ? el('p', `Your OK: ${r.my_ok ? 'done' : 'pending'} · Other party: ${r.other_ok ? 'done' : 'pending'}`, 'muted') : null,
    el('p', new Date(r.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
    quote,
    buttons.children.length ? buttons : null,
  ].filter(Boolean));
}
// A request opened from My movements shows its buttons inside the floating detail window.
let detailRequest = false;
// Admin > Open requests: the requests the Org has to answer (needs the right to answer them).
async function renderReceived(code) {
  const id = renderId;
  const box = $('received-list');
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const data = await api.getMyRequests(code);
    if (id !== renderId || code !== state.code) return;
    const list = data.received || [];
    box.replaceChildren(...(list.length ? list.map(requestCard) : [el('p', 'Nothing waiting for an answer.', 'muted')]));
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
function updatePreview() {
  const id = $('post-form').elements.catalog_id.value;
  const entry = catalog.find(c => String(c.id) === id);
  const text = el('p', !entry ? 'Choose an option to see its image' : 'No valid image for this option', 'muted');
  const img = entry && image(entry.image_url, 'Preview of ' + entry.name, 'detail-image', () => {
    text.textContent = 'The image could not be loaded';
    $('preview').replaceChildren(text);
  });
  $('preview').replaceChildren(img || text);
}
let catalog = [];
let catalogId = 0;
function currencyName(c) { return c === 'AUEC' ? 'aUEC' : 'AKP'; }
const hasPrice = v => v !== null && v !== undefined && v !== '';
// Quality of an item: only the minimum is stored; the maximum is always 1000. It is shown as "700-1000Q".
const QUALITY_MAX = 1000;
const qualityText = q => (q === null || q === undefined || q === '' ? '' : `${q}-${QUALITY_MAX}Q`);
function price(x) {
  const line = el('p', undefined, 'price');
  if (hasPrice(x.price_points)) line.append(el('span', formatNumber(x.price_points) + ' AKP', 'akp'));
  if (hasPrice(x.price_auec)) line.append(el('span', formatNumber(x.price_auec) + ' aUEC', 'auec'));
  return line;
}
const formatNumber = value => Number(value).toLocaleString('en-US');
async function fill(containerId, load, toCard, empty) {
  const id = ++renderId;
  const box = $(containerId);
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const data = await load();
    if (id !== renderId) return;
    box.replaceChildren(...(data.length ? data.map(toCard) : [el('p', empty || 'Nothing here yet', 'muted')]));
    applySearch();
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
function applySearch() {
  const term = $('search').value.toLowerCase();
  $('shop-list').querySelectorAll('article').forEach(c => {
    c.hidden = !c.textContent.toLowerCase().includes(term);
  });
}
function postCard(x) {
  return imageCard(x, el('p', x.description, 'summary'), price(x),
    listingLine(x.type === 'item' ? 'Item' : 'Service', 'muted'));
}
function adminPostCard(x) {
  const button = el('button', 'Remove');
  button.onclick = async () => {
    if (!await askConfirm('Remove "' + x.title + '" from the shop?')) return;
    button.disabled = true;
    const code = state.code;
    try {
      await api.deactivatePost(code, x.type, x.id);
      if (code !== state.code) return;
      $('status').textContent = 'Listing removed.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      button.disabled = false;
    }
  };
  const node = postCard(x);
  node.querySelector('.listing-actions').append(button);
  return node;
}
// Every tab of the shop page belongs to one section.
const SECTIONS = {
  wikelo: 'market', crafted: 'market', services: 'market', custom: 'market',
  publish: 'admin', // services are posted from Admin > Shop listings only
  review: 'admin',
  admin_akp: 'admin', admin_listings: 'admin', admin_events: 'admin',
  admin_missions: 'admin', admin_inventory: 'admin', admin_items: 'admin', admin_requests: 'admin', admin_log: 'admin', admin_database: 'admin',
  admin_members: 'admin', admin_logs: 'admin', admin_deliveries: 'admin', admin_auec: 'admin',
};
const TITLES = { market: 'AKP Shop', admin: 'Admin' };
const ADMIN_TABS = ['admin_akp', 'admin_listings', 'admin_events', 'admin_missions',
  'admin_inventory', 'admin_items', 'admin_requests', 'admin_log', 'admin_database', 'admin_members', 'admin_logs',
  'admin_deliveries', 'admin_auec'];
// Tabs of older versions (and of notifications) now live somewhere else.
const LEGACY_TABS = { offers: 'wikelo', inventory: 'wikelo', sell: 'wikelo', wallet: 'wikelo', requests: 'wikelo', logs: 'admin_logs' };
// "Custom service" stays switched off until further notice (its code is kept).
const CUSTOM_SERVICE_ENABLED = false;
const GROUP_NAMES = { operation: 'Operation Assets', wikelo: 'Wikelo Items', crafted: 'Crafted Assets', ores_gems: 'Ores / Gems' };
// ---------- Admin > Database (needs 17_database_maintenance.sql) ----------
let maintenanceHealth = null;
let maintenanceTables = [];
let maintenanceIssue = null;
let notificationPreview = null;
let notificationDeleteRef = null;
const dbPanel = el('section');
dbPanel.id = 'admin_database-panel';
dbPanel.hidden = true;
const dbList = el('div'); dbList.id = 'admin-database-list'; dbPanel.append(dbList);
// The panels of this page are named admin_<tab>-panel (underscore). Put Database right after the last one
// that exists, and never fail if the HTML changes: fall back to the shop page itself.
const dbAnchor = ADMIN_TABS.filter(tab => tab !== 'admin_database').map(tab => $(tab + '-panel')).filter(Boolean).pop();
const dbHost = (dbAnchor && dbAnchor.parentNode) || document.querySelector('[data-page="shop"]');
if (dbAnchor && dbAnchor.parentNode === dbHost) dbHost.insertBefore(dbPanel, dbAnchor.nextSibling);
else if (dbHost) dbHost.append(dbPanel);
const dbTab = el('button', 'Database'); dbTab.type='button'; dbTab.dataset.tab='admin_database'; dbTab.dataset.group='admin'; $('tabs').append(dbTab);
(() => { const css=el('style'); css.textContent=
  '.db-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}.db-head h3{margin:0 auto 0 0}' +
  '.db-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:14px}' +
  '.db-metric{border:1px solid var(--line);border-radius:14px;background:var(--panel);padding:12px;display:grid;gap:3px;text-align:left}' +
  'button.db-metric{cursor:pointer;color:var(--text)}button.db-metric:hover{border-color:var(--accent)}' +
  '.db-metric strong{font-size:1.25rem}.db-ok strong{color:#4cd78a}.db-warn strong{color:#f0b323}.db-bad strong{color:#ff5573}' +
  '.db-box{border:1px solid var(--line);border-radius:14px;background:var(--panel);padding:12px;margin-bottom:12px;overflow:auto}' +
  '.db-box h4{margin:0 0 8px}.db-table{width:100%;border-collapse:collapse;font-size:.86rem}.db-table th,.db-table td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left}.db-table th{color:var(--muted)}' +
  '.db-clean{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:end}.db-clean label{margin:0}.db-clean input{width:100%}' +
  '@media(max-width:640px){.db-clean{grid-template-columns:1fr}.db-table{min-width:620px}}'; document.head.append(css); })();
const bytes = n => { n=Number(n||0); const u=['B','KB','MB','GB']; let i=0; while(n>=1024&&i<u.length-1){n/=1024;i++;} return n.toLocaleString('en-US',{maximumFractionDigits:i?1:0})+' '+u[i]; };
const issueDefs = [
  ['negative_akp','Negative AKP','negative_akp'],['wallet_mismatches','Wallet mismatches','wallet_mismatches'],
  ['vault_attention','Vault to check','vault_attention'],['disabled_with_stock','Disabled with stock','disabled_with_stock'],
  ['items_without_price','Items without price','items_without_price'],['old_party_loot','Party loot > 7 days','old_party_loot'],
  ['pending_cleanups','Pending cleanups','pending_cleanups']];
function dbMetric(label,value,detail,level,key){ const n=el(key?'button':'div',undefined,'db-metric db-'+level); if(key)n.type='button'; n.append(el('span',label,'muted'),el('strong',String(value)),el('span',detail||'', 'muted')); if(key)n.onclick=()=>loadMaintenanceIssue(key,label); return n; }
function issueText(x){ return Object.entries(x).filter(([,v])=>v!==null&&v!==undefined).map(([k,v])=>`${k.replaceAll('_',' ')}: ${Array.isArray(v)?v.join(', '):v}`).join(' · '); }
function drawMaintenance(){
  if(!maintenanceHealth){ dbList.replaceChildren(el('p','Loading…','muted')); return; }
  const h=maintenanceHealth, head=el('div',undefined,'db-head'), title=el('h3','Database health'), run=el('button','Run all checks','primary'); run.type='button'; run.onclick=runMaintenance; const stamp=el('span','Checked '+new Date(h.checked_at).toLocaleString('en-GB'),'muted'); head.append(title,stamp,run);
  const grid=el('div',undefined,'db-grid');
  const dbLevel=h.database_bytes>=425*1024*1024?'bad':h.database_bytes>=300*1024*1024?'warn':'ok';
  grid.append(dbMetric('Database size',bytes(h.database_bytes),`Largest: ${h.largest_table} (${bytes(h.largest_table_bytes)})`,dbLevel),
    dbMetric('Dead rows',Number(h.max_dead_percent).toFixed(1)+'%',h.max_dead_table,Number(h.max_dead_percent)>=30?'bad':Number(h.max_dead_percent)>=10?'warn':'ok'));
  issueDefs.forEach(([field,label,key])=>{const v=Number(h[field]||0);grid.append(dbMetric(label,formatNumber(v),v?'Open details':'OK',v?'warn':'ok',key));});
  grid.append(dbMetric('Vault rows',formatNumber(h.vault_rows),'active rows','ok'),dbMetric('Archived rows',formatNumber(h.archived_vault_rows),'recoverable','ok'),dbMetric('AKP ledger',formatNumber(h.ledger_entries),'entries','ok'),dbMetric('Notifications',formatNumber(h.notifications),`${formatNumber(h.old_read_notifications)} read > 1 year`,h.old_read_notifications?'warn':'ok'));
  const tables=el('div',undefined,'db-box'); tables.append(el('h4','Table sizes'));
  const tb=el('table',undefined,'db-table'), hr=el('tr'); ['Table','Total','Data','Indexes','Live rows','Dead','Dead %'].forEach(x=>hr.append(el('th',x))); const thead=el('thead');thead.append(hr);const body=el('tbody');
  maintenanceTables.slice(0,25).forEach(x=>{const r=el('tr');[x.table_name,bytes(x.total_bytes),bytes(x.data_bytes),bytes(x.index_bytes),formatNumber(x.live_rows),formatNumber(x.dead_rows),Number(x.dead_percent).toFixed(1)+'%'].forEach(v=>r.append(el('td',v)));body.append(r)});tb.append(thead,body);tables.append(tb);
  const vacuum=el('div',undefined,'db-box'); vacuum.append(el('h4','VACUUM ANALYZE'),el('p','PostgreSQL does not allow VACUUM to run inside an RPC function. Run this one command in Supabase SQL Editor when the dead-row check says it is needed:','muted'),el('code','vacuum (analyze);'));
  const clean=el('div',undefined,'db-box'); clean.append(el('h4','Old read notifications'));
  const p=notificationPreview||{count:h.old_read_notifications}; const reason=el('input'); reason.maxLength=300; reason.placeholder='Reason, for example: annual cleanup'; const label=el('label',`Preview: ${formatNumber(p.count||0)} read notifications older than one year`);label.append(reason);const del=el('button',`Delete ${formatNumber(p.count||0)}`,'danger');del.type='button';del.disabled=!(p.count>0);del.onclick=()=>deleteOldNotifications(p,reason.value,del);const refresh=el('button','Refresh preview');refresh.type='button';refresh.onclick=previewOldNotifications;const row=el('div',undefined,'db-clean');row.append(label,del);clean.append(row,refresh);
  const detail=el('div',undefined,'db-box'); detail.hidden=!maintenanceIssue; if(maintenanceIssue){detail.append(el('h4',maintenanceIssue.title)); const ul=el('ul'); maintenanceIssue.rows.forEach(x=>ul.append(el('li',issueText(x)))); detail.append(ul);}
  dbList.replaceChildren(head,grid,detail,tables,clean,vacuum);
}
async function runMaintenance(){ const code=state.code; dbList.replaceChildren(el('p','Running checks…','muted')); try{ const [h,t,p]=await Promise.all([rpc(code,'admin_database_health'),rpc(code,'admin_database_tables'),rpc(code,'admin_old_notifications_preview')]); if(code!==state.code)return; maintenanceHealth=h;maintenanceTables=Array.isArray(t)?t:[];notificationPreview=p;maintenanceIssue=null;drawMaintenance(); }catch(err){ if(code===state.code)dbList.replaceChildren(el('p',/could not find the function|not found/i.test(err.message)?'Run 17_database_maintenance.sql in Supabase first.':'Could not load: '+err.message)); } }
async function loadMaintenanceIssue(key,title){ const code=state.code; try{const rows=await rpc(code,'admin_maintenance_issues',{p_check:key});if(code!==state.code)return;maintenanceIssue={title,rows:Array.isArray(rows)?rows:[]};drawMaintenance();document.querySelector('#admin-database-list .db-box:not([hidden])')?.scrollIntoView({block:'nearest'});}catch(err){$('status').textContent=err.message;} }
async function previewOldNotifications(){ const code=state.code; try{notificationPreview=await rpc(code,'admin_old_notifications_preview');if(code===state.code)drawMaintenance();}catch(err){$('status').textContent=err.message;} }
async function deleteOldNotifications(preview,reason,button){ reason=reason.trim(); if(reason.length<3){$('status').textContent='Write a reason before deleting notifications.';return;} if(!await askConfirm(`Delete ${formatNumber(preview.count)} read notifications older than one year? This cannot be undone.`))return; button.disabled=true; const code=state.code; const ref=notificationDeleteRef||crypto.randomUUID(); notificationDeleteRef=ref; try{const r=await rpc(code,'admin_delete_old_notifications',{p_client_id:ref,p_expected:preview.count,p_reason:reason});if(code!==state.code)return;notificationDeleteRef=null;$('status').textContent=`Cleanup done: ${formatNumber(r.deleted)} old notifications deleted.`;await runMaintenance();}catch(err){if(code===state.code)$('status').textContent='Not deleted: '+err.message;}finally{button.disabled=false;} }
function renderDatabase(){ if(!maintenanceHealth)runMaintenance();else drawMaintenance(); }

function updateTabs() {
  const section = SECTIONS[state.tab];
  const isMember = !!(state.user && state.user.is_member);
  const canReview = !!(state.user && state.user.can_review);
  const isAdmin = !!(state.user && state.user.is_admin);
  $('section-title').textContent = TITLES[section];
  document.querySelectorAll('#tabs [data-tab]').forEach(b => {
    const tab = b.dataset.tab;
    const allowed = tab === 'custom' ? CUSTOM_SERVICE_ENABLED && isMember
      : tab === 'review' ? canReview || isAdmin
        : b.dataset.group === 'admin' ? isAdmin : isMember;
    b.hidden = b.dataset.group !== section || !allowed;
    b.setAttribute('aria-pressed', b.dataset.tab === state.tab);
  });
}
function renderShop() {
  updateTabs();
  const publishing = state.tab === 'publish';
  const reviewing = state.tab === 'review';
  const admin = ADMIN_TABS.includes(state.tab);
  const custom = state.tab === 'custom';
  const special = publishing || reviewing || admin || custom;
  $('custom-panel').hidden = !custom;
  ADMIN_TABS.forEach(tab => { const panel = $(tab + '-panel'); if (panel) panel.hidden = state.tab !== tab; });
  $('post-form').hidden = !publishing;
  $('review-list').hidden = !reviewing;
  ['shop-list', 'layout', 'search'].forEach(id => { $(id).hidden = special; });
  if (custom) { ++renderId; return; }
  if (admin) { renderAdmin(); return; }
  if (reviewing) {
    refreshUser();
    // The vault totals carry the quality each item asks for, so a reviewer can check it on every line.
    fill('review-list', async () => {
      try { await fetchVault(state.code); } catch (err) { /* without them the sale is shown without its quality */ }
      return api.getPendingSales(state.code);
    }, reviewCard);
    return;
  }
  if (publishing) { ++renderId; loadCatalog(); return; }
  const tabs = {
    wikelo: [() => vaultBuyItems('wikelo'), vaultBuyCard, 'Nothing in stock in this category right now.'],
    crafted: [() => vaultBuyItems('crafted'), vaultBuyCard, 'Nothing in stock in this category right now.'],
    services: [() => api.getServices(state.code), postCard],
  };
  fill('shop-list', ...tabs[state.tab]);
}
function walletCard(entry) {
  const delta = Number(entry.delta);
  // Hide the internal sale ID from the reason.
  const reason = String(entry.reason)
    .replace(/^(Sale to organization) .*/, '$1')
    .replace(/^(Purchase from organization) .*/, '$1')
    .replace(/ \[(request|transfer|conversion) [^\]]*\]$/, '');
  return card(
    el('h3', (delta > 0 ? '+' : '') + formatNumber(delta) + ' AKP', delta > 0 ? 'status-approved' : 'status-rejected'),
    el('p', reason),
    el('p', [new Date(entry.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
      entry.by && 'by ' + entry.by].filter(Boolean).join(' · '), 'muted'));
}
async function loadRecipients() {
  const code = state.code;
  const select = $('transfer-form').elements.recipient;
  try {
    const members = await api.getMembers(code);
    if (code !== state.code) return;
    const selected = select.value;
    const names = members.map(m => String(m.handle))
      .filter(h => h.toLowerCase() !== String(state.user.handle).toLowerCase())
      .sort((a, b) => a.localeCompare(b));
    select.replaceChildren(new Option('Choose a member', ''), ...names.map(h => new Option(h, h)));
    if (names.includes(selected)) select.value = selected;
  } catch (err) {
    if (code !== state.code) return;
    select.replaceChildren(new Option('Could not load members', ''));
    $('status').textContent = err.message;
  }
}
// The same unconfirmed transfer keeps its reference, even after a reload,
// so pressing Send again cannot move the AKP twice.
let unconfirmed = null;
function transferReference(key) {
  try { unconfirmed = JSON.parse(sessionStorage.getItem('portal_transfer')) || unconfirmed; } catch (e) { /* ignore */ }
  if (!unconfirmed || unconfirmed.key !== key) unconfirmed = { key, id: crypto.randomUUID() };
  try { sessionStorage.setItem('portal_transfer', JSON.stringify(unconfirmed)); } catch (e) { /* ignore */ }
  return unconfirmed.id;
}
function clearTransferReference() {
  unconfirmed = null;
  try { sessionStorage.removeItem('portal_transfer'); } catch (e) { /* ignore */ }
}
// The wallet is a floating window: balance, Send AKP and the last transactions.
let walletLoad = 0;
async function loadWallet() {
  const code = state.code;
  const id = ++walletLoad;
  const list = $('wallet-list');
  if (!list.children.length) list.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const wallet = await api.getWallet(code);
    if (id !== walletLoad || code !== state.code) return;
    $('wallet-balance').textContent = formatNumber(wallet.balance) + ' AKP';
    $('wallet-detail').textContent = 'Reserved: ' + formatNumber(wallet.reserved) +
      ' AKP · Available: ' + formatNumber(wallet.available) + ' AKP';
    if (state.user) { state.user.points_balance = wallet.balance; updateHeader(); }
    const entries = wallet.entries.slice(0, 15);
    list.replaceChildren(...(entries.length ? entries.map(walletRow) : [el('p', 'No transactions yet', 'muted')]));
  } catch (err) {
    if (id === walletLoad) list.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
function openWallet() {
  if (!state.user || !state.user.is_member || $('wallet-dialog').open) return;
  closeMenus();
  $('wallet-msg').textContent = '';
  $('wallet-dialog').showModal();
  $('convert-msg').textContent = '';
  loadWalletSwitches(); // shows or hides Send AKP, then loads the members when it is on
  loadWallet();
  loadConversions();
  loadMyAuec();
}
// One line per transaction: when, what, how much.
function walletRow(entry) {
  const delta = Number(entry.delta);
  const reason = String(entry.reason)
    .replace(/^(Sale to organization) .*/, '$1')
    .replace(/^(Purchase from organization) .*/, '$1')
    .replace(/ \[(request|transfer|conversion) [^\]]*\]$/, '');
  const row = el('div', undefined, 'wl');
  row.append(el('span', new Date(entry.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), 'muted'),
    el('span', reason + (entry.by ? ' · ' + entry.by : ''), 'wl-reason'),
    el('span', (delta > 0 ? '+' : '') + formatNumber(delta) + ' AKP', delta > 0 ? 'status-approved' : 'status-rejected'));
  return row;
}
// ---------- Convert AKP to aUEC, in the wallet (needs 26_akp_conversion.sql) ----------
// The AKP leave the balance when the request is sent. An admin sends the aUEC in game and approves it; if it is
// rejected or cancelled, the AKP come back. The server repeats every check.
const CONVERSION = 'akp_to_auec';
const CONVERSION_STATUS = {
  pending: 'Waiting for an admin', approved: 'Approved: aUEC sent in game',
  rejected: 'Rejected: AKP returned', cancelled: 'Cancelled: AKP returned',
};
let conversionOptions = null; // { enabled, rate, min_amount, max_amount }; null while unknown or when step 26 is not installed
let conversionList = []; // my latest conversions
let conversionLoad = 0;
const rateText = rate => Number(rate).toLocaleString('en-US', { maximumFractionDigits: 4 });
// Whole aUEC for an amount of AKP, rounded down. Exact integer math: the same result as the server.
// Null when it is not a whole number of AKP greater than 0, or when the result is too large.
function convertedAuec(akp, rate) {
  const text = String(akp).trim();
  const scaled = Math.round(Number(rate) * 10000);
  if (!/^[1-9][0-9]{0,11}$/.test(text) || !Number.isFinite(scaled) || scaled < 1) return null;
  const result = BigInt(text) * BigInt(scaled) / 10000n;
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
}
function conversionLimitsText(o) {
  const parts = [];
  if (hasPrice(o.min_amount)) parts.push('minimum ' + formatNumber(o.min_amount) + ' AKP');
  if (hasPrice(o.max_amount)) parts.push('maximum ' + formatNumber(o.max_amount) + ' AKP');
  return parts.join(' · ');
}
// The dialog covers the page notice, so the message is also shown inside the wallet.
function showConversionMessage(text) {
  $('convert-msg').textContent = text;
  $('status').textContent = text;
}
function drawConversionPreview() {
  const o = conversionOptions;
  const on = !!(o && o.enabled);
  const field = $('convert-form').elements.amount;
  field.disabled = !on;
  $('convert-submit').disabled = !on;
  const text = field.value.trim();
  const preview = $('convert-preview');
  if (!on || !text) { preview.textContent = ''; return; }
  const result = convertedAuec(text, o.rate);
  preview.textContent = result === null ? 'Enter a whole number of AKP.'
    : result < 1 ? 'That is less than 1 aUEC.' : 'You receive ' + formatNumber(result) + ' aUEC';
}
function conversionRow(x) {
  const row = el('div', undefined, 'conv-item');
  const info = el('div', undefined, 'conv-info');
  info.append(el('strong', `${formatNumber(x.amount)} AKP → ${formatNumber(x.result)} aUEC`),
    el('small', new Date(x.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) +
      ' · 1 AKP = ' + rateText(x.rate) + ' aUEC', 'muted'));
  if (x.review_note) info.append(el('small', 'Note' + (x.reviewer ? ' from ' + x.reviewer : '') + ': ' + x.review_note, 'muted'));
  const side = el('div', undefined, 'conv-side');
  side.append(el('span', CONVERSION_STATUS[x.status] || x.status, 'status-' + x.status));
  if (x.status === 'pending') {
    const cancel = el('button', 'Cancel');
    cancel.type = 'button';
    cancel.onclick = () => cancelConversion(x, cancel);
    side.append(cancel);
  }
  row.append(info, side);
  return row;
}
function drawConversions() {
  const o = conversionOptions;
  // Hidden while the feature is off and there is nothing to show, or while step 26 is not installed.
  $('convert-box').hidden = !(o && (o.enabled || conversionList.length));
  $('convert-rate').textContent = !o || !o.enabled ? 'Converting AKP to aUEC is not available right now.'
    : `1 AKP = ${rateText(o.rate)} aUEC` + (conversionLimitsText(o) ? ' · ' + conversionLimitsText(o) : '');
  drawConversionPreview();
  $('convert-list').replaceChildren(...conversionList.slice(0, 10).map(conversionRow));
}
async function loadConversions() {
  const code = state.code;
  const id = ++conversionLoad;
  try {
    const [options, mine] = await Promise.all([rpc(code, 'conversion_options'), rpc(code, 'my_conversions')]);
    if (id !== conversionLoad || code !== state.code) return;
    conversionOptions = options;
    conversionList = Array.isArray(mine) ? mine : [];
  } catch (err) {
    if (id !== conversionLoad || code !== state.code) return;
    conversionOptions = null;
    conversionList = [];
  }
  drawConversions();
}
async function cancelConversion(x, button) {
  if (!await askConfirm(`Cancel this conversion? ${formatNumber(x.amount)} AKP come back to your balance.`)) return;
  button.disabled = true;
  const code = state.code;
  try {
    await rpc(code, 'cancel_conversion', { p_id: x.id });
    if (code !== state.code) return;
    showConversionMessage('Conversion cancelled. The AKP are back in your balance.');
    refreshUser();
    loadWallet();
  } catch (err) {
    if (code !== state.code) return;
    showConversionMessage(err.message);
  }
  loadConversions();
}
// The same unconfirmed request keeps its reference, even after a reload,
// so pressing the button again cannot convert twice.
let conversionRef = null;
function conversionReference(key) {
  try { conversionRef = JSON.parse(sessionStorage.getItem('portal_conversion')) || conversionRef; } catch (e) { /* ignore */ }
  if (!conversionRef || conversionRef.key !== key) conversionRef = { key, id: crypto.randomUUID() };
  try { sessionStorage.setItem('portal_conversion', JSON.stringify(conversionRef)); } catch (e) { /* ignore */ }
  return conversionRef.id;
}
function clearConversionReference() {
  conversionRef = null;
  try { sessionStorage.removeItem('portal_conversion'); } catch (e) { /* ignore */ }
}
$('convert-form').elements.amount.addEventListener('input', drawConversionPreview);
$('convert-form').addEventListener('submit', async e => {
  e.preventDefault();
  const o = conversionOptions;
  if (!o || !o.enabled) { showConversionMessage('Converting AKP to aUEC is not available right now.'); return; }
  const text = e.target.elements.amount.value.trim();
  const result = convertedAuec(text, o.rate);
  if (result === null) { showConversionMessage('Enter a whole number of AKP greater than 0.'); return; }
  if (result < 1) { showConversionMessage('That amount is less than 1 aUEC.'); return; }
  if (hasPrice(o.min_amount) && Number(text) < Number(o.min_amount)) {
    showConversionMessage('The minimum is ' + formatNumber(o.min_amount) + ' AKP per conversion.'); return;
  }
  if (hasPrice(o.max_amount) && Number(text) > Number(o.max_amount)) {
    showConversionMessage('The maximum is ' + formatNumber(o.max_amount) + ' AKP per conversion.'); return;
  }
  if (!await askConfirm(`Convert ${formatNumber(text)} AKP into ${formatNumber(result)} aUEC? ` +
    'The AKP leave your balance now. An admin sends you the aUEC in game when they approve it.')) return;
  const button = $('convert-submit');
  button.disabled = true;
  showConversionMessage('Sending…');
  const code = state.code;
  try {
    await rpc(code, 'create_conversion', {
      p_client_id: conversionReference(JSON.stringify([state.user.handle, text, result, o.rate])),
      p_direction: CONVERSION, p_amount: text, p_expected_result: result,
    });
    clearConversionReference();
    if (code !== state.code) return;
    e.target.reset();
    showConversionMessage(`Conversion requested: ${formatNumber(result)} aUEC when an admin approves it.`);
    refreshUser();
    loadWallet();
  } catch (err) {
    if (code !== state.code) return;
    showConversionMessage('Not confirmed: ' + err.message + '. Check the list below before trying again.');
  } finally {
    if (code === state.code) loadConversions(); // draws again and enables the button
  }
});
// ---------- Admin panel ----------
const INVENTORY_FIELDS = ['catalog_item_id', 'location', 'stock', 'unit_cost_points', 'notes'];
let adminCatalog = []; // the item list, as last loaded
let editingEntry = null; // same idea as "editing", for the item list
let editing = null; // { id, version } of the item being edited, or the reference of a new one
const stockText = item => 'Stock: ' + item.stock + (item.unit ? ' ' + item.unit : '');
// ---------- Org vault: one total per item, with who holds it and where (needs 11_inventory_holders.sql) ----------
// rpc() is the Supabase helper defined in api.js.
const locationText = value => {
  const place = String(value || '').trim();
  if (!place) return 'Location not set';
  if (place === 'Sell to Org') return 'Location not set (received through Add to Vault)';
  return place;
};
// Admins: "Held by" selector of the vault form (added here, so index.html does not change).
let holderOptions = []; // { id, handle, is_me }: active admins who can hold org stock
let keptHolder = null; // holder of the row being edited, when that person is no longer an admin
const holderSelect = el('select');
holderSelect.name = 'holder_id';
holderSelect.required = true;
(() => {
  const label = el('label', 'Held by ');
  label.append(holderSelect);
  $('inventory-form').elements.location.closest('label').before(label);
})();
function fillHolderSelect(selected) {
  const options = holderOptions.map(o => new Option(o.handle + (o.is_me ? ' (you)' : ''), o.id));
  if (selected && !holderOptions.some(o => o.id === selected)) {
    const name = keptHolder && keptHolder.id === selected ? keptHolder.name : 'Current holder';
    options.push(new Option(name + ' (no longer an admin)', selected));
  }
  holderSelect.replaceChildren(new Option(holderOptions.length ? 'Choose who holds it' : 'Loading…', ''), ...options);
  holderSelect.value = selected || '';
}
const defaultHolder = () => (holderOptions.find(o => o.is_me) || {}).id || '';
async function loadHolderOptions(code) {
  try {
    const list = await rpc(code, 'inventory_holder_options');
    if (code !== state.code) return;
    holderOptions = list;
    // Keep the current choice; a new row starts with the admin who is saving it.
    fillHolderSelect(holderSelect.value || (editing ? '' : defaultHolder()));
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Could not load who can hold stock: ' + err.message;
  }
}
fillHolderSelect('');
// Disabled items are offered only when the row being edited already uses them.
function fillInventorySelect(selected) {
  const select = $('inventory-form').elements.catalog_item_id;
  const entries = adminCatalog
    .filter(c => c.active || String(c.id) === String(selected))
    .sort((a, b) => a.item_name.localeCompare(b.item_name));
  select.replaceChildren(new Option('Choose an item', ''),
    ...entries.map(c => new Option(`${c.item_name} (${c.category}, ${c.unit})`, c.id)));
  select.value = entries.some(c => String(c.id) === String(selected)) ? selected : '';
  showInventoryItem();
}
function showInventoryItem() {
  const id = $('inventory-form').elements.catalog_item_id.value;
  const entry = adminCatalog.find(c => String(c.id) === id);
  $('stock-label').textContent = entry ? `Stock (${entry.unit})` : 'Stock';
  $('inventory-item-info').textContent = entry
    ? `Category: ${entry.category}`
    : 'Missing an item? Add it first in the Item list tab.';
}
function resetInventoryForm() {
  editing = null;
  keptHolder = null;
  document.querySelectorAll('#admin-inventory-list .vrow.editing').forEach(n => n.classList.remove('editing'));
  $('inventory-form').reset();
  $('inventory-title').textContent = 'Add item';
  fillInventorySelect('');
  fillHolderSelect(defaultHolder());
  if (typeof showDeleteRow === 'function') showDeleteRow();
}
function editItem(item) {
  editing = { id: item.id, version: item.version };
  const form = $('inventory-form');
  INVENTORY_FIELDS.forEach(f => { form.elements[f].value = item[f] === undefined ? '' : item[f]; });
  // Older entries are not linked yet: suggest the list item with the same name.
  const sameName = adminCatalog.find(c => c.item_name.toLowerCase() === String(item.item_name).toLowerCase());
  fillInventorySelect(item.catalog_item_id || (sameName ? sameName.id : ''));
  keptHolder = item.holder_id ? { id: item.holder_id, name: item.holder || 'Current holder' } : null;
  fillHolderSelect(item.holder_id || '');
  $('inventory-title').textContent = 'Edit item: ' + item.item_name;
  showDeleteRow();
  form.scrollIntoView({ block: 'start' });
  form.elements.catalog_item_id.focus();
}
// ---------- Vault lists and Item list: grouped lists with aligned columns ----------
let vaultRows = []; // admin vault rows joined with their holder, as last loaded
const vaultOpen = new Set(); // items opened by hand while no filter is active
const vaultClosed = new Set(); // items closed by hand while a filter is active
const catalogClosed = new Set(); // categories closed in Admin > Item list
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const vaultNeedsCheck = r => !r.holder_id || !r.holder_ok ||
  !String(r.location || '').trim() || String(r.location).trim() === 'Sell to Org';
const vaultHolderText = r => !r.holder_id ? 'Unassigned'
  : (r.holder || 'Unknown') + (!r.holder_ok ? ' (not admin)' : r.holder_id === (holderOptions.find(o => o.is_me) || {}).id ? ' (you)' : '');
const vaultPlace = r => {
  const place = String(r.location || '').trim();
  if (!place) return 'Not set';
  return place === 'Sell to Org' ? 'Not set (Add to Vault)' : place;
};
// Styles of these lists (kept here so styles.css does not change).
(() => {
  const css = document.createElement('style');
  css.textContent =
    // two columns of groups when there is room, one on narrow screens
    '#admin-inventory-list,#admin-catalog-list,#shop-list.vault-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,520px),1fr));gap:10px 12px;align-items:start}' +
    '#admin-inventory-list>p,#admin-catalog-list>p,#shop-list.vault-list>p{grid-column:1/-1}' +
    '.vault-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 10px}' +
    '.vault-tools input[type=search]{flex:1 1 220px;min-width:0}.vault-tools select{flex:0 1 170px;min-width:0}' +
    '.vault-tools .check{display:inline-flex;gap:6px;align-items:center;margin:0}' +
    '.vault-sum{margin:0;color:var(--muted);font-size:.9rem}' +
    '.vault-item{min-width:0}' +
    '.vgrp{border:1px solid var(--line);border-radius:14px;background:var(--panel);overflow:hidden;min-width:0}' +
    '.vgrp-head{width:100%;display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;text-align:left;border:0;border-radius:0;background:transparent;padding:12px 14px;color:var(--text)}' +
    '.vgrp-head:hover{background:rgba(255,255,255,.04)}' +
    '.vgrp-chev{color:var(--muted);transition:transform .15s}.vgrp.open .vgrp-chev{transform:rotate(90deg)}' +
    '.vgrp-name{font-weight:700}.vgrp-sub{font-size:.82rem;color:var(--muted)}.vgrp-total{text-align:right;white-space:nowrap}' +
    '.vbadge{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:999px;font-size:.72rem;font-weight:600;border:1px solid #f0b323;color:#f0b323}' +
    '.vrows{border-top:1px solid var(--line)}' +
    // the same columns in the header and in every row, so each value sits under its title
    '.vrow-head,.vrow{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr) 5.2rem 4.8rem minmax(0,.8fr) 4rem;column-gap:10px;align-items:center;padding:0 14px}' +
    '.vrows.member .vrow-head,.vrows.member .vrow{grid-template-columns:minmax(0,1fr) minmax(0,1.2fr) 6rem 5.5rem}' +
    '.vrows.catalog .vrow-head,.vrows.catalog .vrow{grid-template-columns:minmax(0,1fr) 6.6rem 5.4rem 14.8rem}' +
    '.vrows.catalog .vrow>.vcell:first-child{white-space:normal}' +
    '.vcell small{display:block;font-size:.76rem;font-weight:400;color:var(--muted)}' +
    '.vcell small.auec{font-size:.82rem;font-weight:600;color:#f0b323}' +
    '.vrow-head{font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);padding-top:8px;padding-bottom:6px;background:rgba(0,0,0,.18)}' +
    '.vrow{min-height:48px;padding-top:8px;padding-bottom:8px;border-top:1px solid var(--line);font-size:.92rem}' +
    '.vrow.editing{background:rgba(77,227,240,.1)}' +
    '.vcell{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}' +
    '.vnum{text-align:right;font-variant-numeric:tabular-nums}.vend{text-align:right;justify-self:end}' +
    '.vwarn{color:#f0b323}.vlab{display:none}' +
    '.vrow>button{justify-self:end;padding:6px 12px}' +
    // fixed slots for the three buttons, so they line up from row to row
    '.vacts{display:grid;grid-template-columns:7.4rem 3rem 3.6rem;gap:6px;justify-self:end}' +
    '.vacts button{padding:6px 4px;white-space:nowrap;width:100%;text-align:center;font-size:.85rem}' +
    '@media (max-width:640px){.vrow-head{display:none}' +
    '.vrow,.vrows.member .vrow,.vrows.catalog .vrow{grid-template-columns:minmax(0,1fr) auto;gap:2px 10px}' +
    '.vrow .vcell{grid-column:1;white-space:normal}.vnum{text-align:left}.vlab{display:inline;color:var(--muted)}' +
    '.vrow>button,.vrow>.vend{grid-column:2;grid-row:1/span 5}' +
    '.vrow>.vacts{grid-column:1/-1;justify-self:start;margin-top:4px}' +
    '.vrows.catalog .vrow>.vcell:first-child{grid-column:1/-1}}';
  document.head.append(css);
})();
(() => {
  const css = document.createElement('style');
  css.textContent =
    '.vault-list .vtotal{min-width:0}' +
    '.vtotal{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;align-items:center;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}' +
    '.vtotal-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vtotal-info{display:grid;gap:2px;min-width:0}' +
    '.vtotal-stock{text-align:right;display:grid;gap:2px}.vtotal-tag{color:#4cd78a;font-size:.76rem}' +
    '.vtotal-actions{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px}.vtotal-actions:empty{display:none}.vtotal-actions button{padding:6px 14px}' +
    '.trade-tags{display:inline-flex;gap:4px;padding:4px;border:1px solid var(--line);border-radius:999px;background:rgba(0,0,0,.18);margin-bottom:10px}' +
    '.trade-tags button{border:0;background:transparent;border-radius:999px;padding:6px 16px;color:var(--muted);font-weight:600}' +
    '.trade-tags button.on{background:var(--accent);color:#06101d}' +
    '.log-entry{display:grid;grid-template-columns:5.2rem minmax(0,1fr);gap:2px 10px;padding:6px 0;border-top:1px solid var(--line);font-size:.9rem}' +
    '.log-entry small{grid-column:2}.log-entry .mono{font-variant-numeric:tabular-nums;color:var(--muted)}' +
    '.log-pre{max-height:40vh;overflow:auto;white-space:pre-wrap;font-size:.8rem;background:rgba(0,0,0,.25);padding:10px;border-radius:10px}' +
    '.sale-loc{display:grid;gap:4px;margin:8px 0}.sale-loc input{width:100%}';
  document.head.append(css);
})();
(() => {
  const css = document.createElement('style');
  css.textContent =
    // My Account
    '.home-duo{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 20px;align-items:start}@media (max-width:900px){.home-duo{grid-template-columns:minmax(0,1fr)}}' +
    '.stack.compact,.home-duo .stack{gap:8px}' +
    // missions and events of My Account: they have the room that My movements used to take
    '.home-duo{gap:0 24px}' +
    '.card.cozy{padding:14px 18px}.card.cozy h3{margin:0 0 2px;font-size:1.05rem}.card.cozy p{margin:3px 0}' +
    '.card.cozy .description{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;white-space:normal}' +
    '.card.cozy .goal{margin-top:8px}' +
    '.mission-mark{display:inline-block;margin:0 0 2px;padding:1px 10px;border-radius:999px;border:1px solid var(--akp);color:var(--akp);font-size:.74rem;font-weight:700;letter-spacing:.02em}' +
    '.mission-more{justify-self:start;margin-top:2px;font-size:.88rem}' +
    // Missions: cards of the same size and the list
    '.mission-bar{justify-content:space-between}.mission-bar #mission-filter{margin-top:0}' +
    '#missions-list.missions-grid{grid-auto-rows:1fr;align-items:stretch}' +
    '#missions-list.missions-grid.mission-rows{grid-template-columns:minmax(0,1fr);grid-auto-rows:auto;gap:10px}' +
    '.mission-tiles{display:grid;gap:12px;grid-auto-rows:1fr}' +
    '.mission-tile,.mission-row{cursor:pointer;min-width:0}.mission-tile:hover,.mission-row:hover{border-color:rgba(77,227,240,.5)}' +
    '.mission-tile{display:flex;flex-direction:column;gap:6px;padding:16px}' +
    '.mission-tile.compact{gap:4px;padding:12px 16px}.mission-tile.compact .m-titlebar .m-sell{margin-left:auto;flex:none;padding:4px 14px;font-size:.85rem}' +
    '@media (max-width:640px){.mission-tile.compact .m-titlebar{flex-wrap:wrap}.mission-tile.compact .m-titlebar .m-title{flex:1 1 100%}}' +
    '.m-title{margin:0!important;font-size:1.05rem;min-width:0}' +
    '.m-open{display:block;width:100%;max-width:100%;padding:0;border:0;border-radius:0;background:none;color:inherit;font:inherit;font-weight:700;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}' +
    '.m-open:hover{color:var(--akp)}' +
    '.mission-tile .mission-mark{align-self:flex-start;margin:0}' +
    '.m-when{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.m-desc{margin:0;height:2.6em;line-height:1.3;color:var(--muted);overflow:hidden;white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2}' +
    '.m-items{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-content:start}' +
    '.mission-tile .goal,.mission-row .goal{margin-top:0}' +
    '.mission-tile .goal-label,.mission-row .goal-label{flex-wrap:nowrap}' +
    '.mission-tile .goal-label span:first-child,.mission-row .goal-label span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.mission-tile .goal-label span:last-child,.mission-row .goal-label span:last-child{white-space:nowrap}' +
    '.mission-tile .goal small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.m-more{margin:0;color:var(--muted);font-size:.9rem}' +
    '.m-actions{margin-top:auto;padding-top:10px;min-width:0}.m-actions>button{width:100%}' +
    '.m-actions .marks{margin:0;flex-wrap:nowrap}' +
    '.m-actions .marks button{flex:1 1 0;min-width:0;padding:7px 8px;font-size:.8rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.mission-row{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1.4fr) auto;gap:18px;align-items:center;min-height:96px;padding:12px 18px;border-left:4px solid var(--line)}' +
    '.mission-row.tracked{border-left-color:var(--akp)}.mission-row.restock-priority{border-left-color:#f0b323}' +
    '.mission-row .m-info{min-width:0;display:grid;gap:2px}.mission-row .m-mid{min-width:0}' +
    '.m-titlebar{display:flex;align-items:center;gap:8px;min-width:0}.m-titlebar .m-title{flex:0 1 auto}.m-titlebar .mission-mark{flex:none;margin:0}' +
    '.mission-row .m-actions{margin:0;padding:0}.mission-row .m-actions>button{width:auto}' +
    '.mission-row .m-actions .marks{justify-content:flex-end}.mission-row .m-actions .marks button{flex:0 0 auto;font-size:.88rem;padding:7px 14px}' +
    '@media (max-width:760px){.mission-row{grid-template-columns:minmax(0,1fr)}.mission-row .m-actions .marks{justify-content:flex-start;flex-wrap:wrap}}' +
    '.mission-detail{border:0!important;background:none!important;padding:0!important}' +
    // Missions: at most 3 columns (2 or 1 when there is less room), cards of the same height, numbers in two rows
    '#admin-missions-list{grid-template-columns:repeat(auto-fill,minmax(max(230px,calc((100% - 28px) / 3)),1fr));align-items:stretch}' +
    '#missions-list.missions-grid:not(.mission-rows){grid-template-columns:repeat(auto-fill,minmax(max(280px,calc((100% - 28px) / 3)),1fr))}' +
    '#admin-missions-list>.card{display:flex;flex-direction:column;min-width:0}' +
    '#admin-missions-list>.card>.toolbar{margin-top:10px}' +
    '.mstats{display:grid;gap:6px;margin:auto 0 0;padding-top:12px;border-top:1px solid var(--line);font-size:.86rem}' +
    '#admin-missions-list>.card>.goal:last-of-type{margin-bottom:12px}' +
    '.mstat-row{display:grid;grid-template-columns:5.2rem minmax(0,1fr);gap:8px;align-items:center}' +
    '.mstat-label{color:var(--muted);font-size:.74rem;text-transform:uppercase;letter-spacing:.06em}' +
    '.mstat-vals{display:flex;flex-wrap:wrap;gap:4px}' +
    '.mstat-chip{padding:2px 9px;border:1px solid var(--line);border-radius:999px;white-space:nowrap;font-variant-numeric:tabular-nums}' +
    '.mstat-chip.on{border-color:rgba(77,227,240,.55);color:var(--akp);font-weight:600}' +
    '.mr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:12px 0}' +
    '.mr-box{display:grid;gap:2px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:rgba(255,255,255,.03)}.mr-box strong{font-size:1.4rem}' +
    '.mr-row{display:grid;grid-template-columns:minmax(0,1.2fr) 3.5rem minmax(0,2fr) 6rem;gap:10px;align-items:start;padding:8px 4px;border-top:1px solid var(--line);font-size:.9rem}' +
    '.mr-row small{display:block}.mr-head{border-top:0;color:var(--muted);font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;padding-bottom:2px}' +
    '.mr-end{text-align:right;font-variant-numeric:tabular-nums}.mr-items{overflow-wrap:anywhere}' +
    '@media (max-width:640px){.mr-row{grid-template-columns:minmax(0,1fr) auto}.mr-head{display:none}.mr-items{grid-column:1/-1}.mr-row>span:nth-child(2)::after{content:" sales";color:var(--muted)}}' +
    '.hev.cozy{min-height:150px;padding:18px 22px;gap:18px;grid-template-columns:minmax(0,1fr) minmax(0,.9fr)}' +
    '.hev.cozy .hev-title{font-size:1.15rem;margin:0 0 8px}.hev.cozy .hev-date,.hev.cozy .hev-time{padding-left:0;font-size:1.05rem}.hev.cozy .hev-where{margin-left:0}' +
    '.hev.cozy .hev-desc{padding:14px 18px;font-size:.95rem}.hev.cozy .hev-desc p{-webkit-line-clamp:3;line-clamp:3}' +
    '@media (max-width:760px){.hev.cozy{grid-template-columns:1fr}.hev.cozy .hev-desc{padding:0}}' +
    '.mv{display:grid;grid-template-columns:7rem 6.5rem minmax(0,1fr) 8.5rem 7.5rem;gap:10px;align-items:center;padding:9px 6px;border-top:1px solid var(--line);font-size:.9rem}' +
    '.mv-head{border-top:0;color:var(--muted);font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;padding-top:2px}' +
    '.mv-type{font-size:.74rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--akp)}' +
    '.mv-detail{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mv-amount{text-align:right;font-variant-numeric:tabular-nums}' +
    '.mv.clickable:hover{background:rgba(255,255,255,.05)}' +
    '@media (max-width:700px){.mv{grid-template-columns:minmax(0,1fr) auto;gap:2px 10px}.mv-head{display:none}.mv-detail{grid-column:1/-1;white-space:normal}.mv-amount{text-align:right}}' +
    '#movement-filter{display:inline-flex}' +
    // Wallet and trade windows
    '#wallet-dialog,#trade-dialog{width:min(760px,calc(100% - 24px))}#movements-dialog{width:min(920px,calc(100% - 24px))}.dlg-head{display:flex;justify-content:space-between;align-items:center;gap:10px}.dlg-head h3{margin:0}' +
    '.wl{display:grid;grid-template-columns:7rem minmax(0,1fr) auto;gap:10px;padding:7px 0;border-top:1px solid var(--line);font-size:.9rem}.wl-reason{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#wallet-list{display:block}#wallet-dialog form{max-width:none;margin-top:12px}' +
    '.thumb{position:relative;display:grid;place-content:center;overflow:hidden;color:#fff;font-weight:800;border-radius:10px;width:46px;height:46px;font-size:.85rem}' +
    '#trade-empty{margin:4px 0;min-height:1.2em}#trade-form{max-width:none}' +
    '.trade-line>span:first-child{min-width:0;overflow-wrap:anywhere}' +
    '.thumb-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}' +
    '.trade-line{display:grid;grid-template-columns:minmax(0,1fr) 136px minmax(5rem,auto) auto;gap:8px;align-items:center;padding:5px 0;border-top:1px solid var(--line)}.trade-line input{width:100%}' +
    '@media (max-width:520px){.trade-line{grid-template-columns:minmax(0,1fr) auto}.trade-line input{grid-column:1}}' +
    // AzKz Vault
    '.vault-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}@media (max-width:820px){.vault-grid{grid-template-columns:minmax(0,1fr)}}' +
    '.vitem{display:grid;grid-template-columns:46px minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}' +
    '.vitem-info{display:grid;min-width:0}.vitem-info strong{white-space:normal;overflow-wrap:anywhere;line-height:1.25}' +
    '.vitem-restock{color:#f0b323!important;font-weight:600}' +
    '.card.restock{border-color:rgba(240,179,35,.45)}.card.restock-priority{border-color:#f0b323;box-shadow:0 0 0 1px rgba(240,179,35,.35) inset}' +
    '.restock-row{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(0,1.3fr);gap:10px;align-items:center;padding:7px 0;border-top:1px solid var(--line);font-size:.92rem}' +
    '.restock-row strong{overflow-wrap:anywhere}@media (max-width:640px){.restock-row{grid-template-columns:minmax(0,1fr) auto}.restock-row span:last-child{grid-column:1/-1}}' +
    '.vitem-side{display:grid;justify-items:end;gap:4px;text-align:right}.vitem-tag{color:#4cd78a;font-size:.76rem}.vitem-side button{padding:4px 12px;font-size:.82rem}' +
    '#vault-q{flex:1 1 220px;min-width:0}#vault-type{flex:0 1 190px;min-width:0}' +
    '.vault-tools{align-items:center}.vault-tools label.check{margin:0}';
  document.head.append(css);
})();
// Short RSI link: its own column, the handle stays in "Held by".
function rsiShort(handle) {
  const a = rsiLink(handle);
  if (!a) return el('span', '', 'vend');
  a.textContent = 'RSI ↗';
  a.title = 'RSI profile: ' + handle;
  a.setAttribute('aria-label', 'RSI profile of ' + handle);
  a.classList.add('vend');
  return a;
}
// Header row of a list: the same columns as its rows. "num" titles are right aligned like their values.
function listHeader(titles, right) {
  const header = el('div', undefined, 'vrow-head');
  titles.forEach((t, i) => header.append(el('span', t, right.includes(i) ? 'vnum' : undefined)));
  return header;
}
// One collapsible group: the header shows the total; open, it lists the rows.
function vaultGroup(name, sub, totalText, extra, badge, isOpen, onToggle, rowsNode) {
  const group = el('section', undefined, 'vgrp' + (isOpen ? ' open' : ''));
  const head = el('button', undefined, 'vgrp-head');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(isOpen));
  const chev = el('span', '›', 'vgrp-chev');
  chev.setAttribute('aria-hidden', 'true');
  const title = el('span', name, 'vgrp-name');
  if (badge) title.append(el('span', badge, 'vbadge'));
  const mid = el('div');
  mid.append(title, el('div', sub, 'vgrp-sub'));
  const sum = el('div', undefined, 'vgrp-total');
  if (totalText) sum.append(el('div', totalText, 'akp'));
  if (extra) sum.append(el('div', extra, 'vgrp-sub'));
  head.append(chev, mid, sum);
  head.onclick = onToggle;
  group.append(head);
  rowsNode.hidden = !isOpen;
  group.append(rowsNode);
  return group;
}
// Opens or closes a group without drawing the whole list again.
function toggleGroup(group, open) {
  group.classList.toggle('open', open);
  group.firstChild.setAttribute('aria-expanded', String(open));
  group.lastChild.hidden = !open;
}
// Toolbar above the admin vault list (added here, so index.html does not change).
const vaultSearch = el('input');
Object.assign(vaultSearch, { type: 'search', placeholder: 'Search item, holder, location or notes' });
vaultSearch.setAttribute('aria-label', 'Search the vault');
const vaultHolderFilter = el('select');
vaultHolderFilter.setAttribute('aria-label', 'Filter by holder');
const vaultPlaceFilter = el('select');
vaultPlaceFilter.setAttribute('aria-label', 'Filter by location');
const vaultAttention = el('input');
vaultAttention.type = 'checkbox';
const vaultExpand = el('button', 'Expand all');
vaultExpand.type = 'button';
const vaultSummary = el('p', '', 'vault-sum');
(() => {
  const check = el('label', undefined, 'check');
  check.append(vaultAttention, el('span', 'Needs attention'));
  const bar = el('div', undefined, 'vault-tools');
  bar.append(vaultSearch, vaultHolderFilter, vaultPlaceFilter, check, vaultExpand);
  $('admin-inventory-list').before(vaultSummary, bar);
})();
const vaultFiltering = () => !!(vaultSearch.value.trim() || vaultHolderFilter.value || vaultPlaceFilter.value || vaultAttention.checked);
function fillVaultFilters() {
  const keepHolder = vaultHolderFilter.value;
  const keepPlace = vaultPlaceFilter.value;
  const holders = new Map();
  vaultRows.forEach(r => holders.set(r.holder_id || '__none', r.holder_id ? (r.holder || 'Unknown') : 'Unassigned'));
  vaultHolderFilter.replaceChildren(new Option('All holders', ''),
    ...[...holders].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => new Option(name, id)));
  const places = [...new Set(vaultRows.map(vaultPlace))].sort((a, b) => a.localeCompare(b));
  vaultPlaceFilter.replaceChildren(new Option('All locations', ''), ...places.map(p => new Option(p, p)));
  vaultHolderFilter.value = [...vaultHolderFilter.options].some(o => o.value === keepHolder) ? keepHolder : '';
  vaultPlaceFilter.value = places.includes(keepPlace) ? keepPlace : '';
}
function vaultRowNode(r) {
  const row = el('div', undefined, 'vrow' + (editing && editing.id === r.id ? ' editing' : ''));
  const holder = el('div', undefined, 'vcell');
  holder.append(el('span', vaultHolderText(r), !r.holder_id || !r.holder_ok ? 'vwarn' : 'akp'));
  const placeText = vaultPlace(r);
  const place = el('div', undefined, 'vcell' + (placeText.startsWith('Not set') ? ' vwarn' : ''));
  place.append(el('span', 'Location: ', 'vlab'), document.createTextNode(placeText));
  place.title = placeText;
  const stock = el('div', undefined, 'vcell vnum');
  stock.append(el('span', 'Stock: ', 'vlab'), document.createTextNode(amount(r.stock) + (r.unit ? ' ' + r.unit : '')));
  const cost = el('div', undefined, 'vcell vnum muted');
  cost.append(el('span', 'Cost: ', 'vlab'), document.createTextNode(
    r.unit_cost_points === '' || r.unit_cost_points === null || r.unit_cost_points === undefined
      ? '—' : formatNumber(r.unit_cost_points) + ' AKP'));
  const notes = el('div', r.notes || '—', 'vcell muted');
  notes.title = r.notes || '';
  const edit = el('button', 'Edit');
  edit.type = 'button';
  edit.setAttribute('aria-label', `Edit ${r.item_name}, ${vaultHolderText(r)}, ${placeText}`);
  edit.onclick = () => { editItem(r); showVault(); };
  row.append(holder, place, stock, cost, notes, edit);
  return row;
}
function showVault() {
  const box = $('admin-inventory-list');
  const term = vaultSearch.value.trim().toLowerCase();
  const byHolder = vaultHolderFilter.value;
  const byPlace = vaultPlaceFilter.value;
  const attention = vaultAttention.checked;
  const filtering = vaultFiltering();
  const match = r => (!byHolder || (byHolder === '__none' ? !r.holder_id : r.holder_id === byHolder)) &&
    (!byPlace || vaultPlace(r) === byPlace) && (!attention || vaultNeedsCheck(r)) &&
    (!term || [r.item_name, r.category, r.holder_id ? r.holder : 'unassigned', vaultPlace(r), r.notes]
      .join(' ').toLowerCase().includes(term));
  const items = new Map();
  vaultRows.forEach(r => {
    const key = String(r.catalog_item_id || r.item_name);
    if (!items.has(key)) items.set(key, []);
    items.get(key).push(r);
  });
  const groups = [];
  let shown = 0;
  [...items].sort((a, b) => String(a[1][0].item_name).localeCompare(String(b[1][0].item_name))).forEach(([key, all]) => {
    const rows = all.filter(match);
    if (!rows.length) return;
    shown += rows.length;
    const first = all[0];
    const total = all.reduce((sum, r) => sum + Number(r.stock || 0), 0);
    const warn = all.filter(vaultNeedsCheck).length;
    const isOpen = filtering ? !vaultClosed.has(key) : vaultOpen.has(key);
    const list = el('div', undefined, 'vrows');
    list.append(listHeader(['Held by', 'Location', 'Stock', 'Unit cost', 'Notes', ''], [2, 3]),
      ...rows.slice().sort((a, b) => Number(b.stock) - Number(a.stock)).map(vaultRowNode));
    groups.push(vaultGroup(first.item_name,
      `${first.category || ''} · ${plural(new Set(all.map(r => r.holder_id || '')).size, 'holder', 'holders')} · ` +
      plural(new Set(all.map(vaultPlace)).size, 'location', 'locations'),
      amount(total) + (first.unit ? ' ' + first.unit : ''),
      filtering && rows.length !== all.length ? `${rows.length} of ${all.length} rows` : '',
      warn ? warn + ' to check' : '', isOpen, () => {
        const set = vaultFiltering() ? vaultClosed : vaultOpen;
        if (set.has(key)) set.delete(key); else set.add(key);
        showVault();
      }, list));
  });
  box.replaceChildren(...(groups.length ? groups
    : [el('p', vaultRows.length ? 'No rows match the search or filters.' : 'Nothing here yet', 'muted')]));
  const holderCount = new Set(vaultRows.map(r => r.holder_id || '')).size;
  vaultSummary.textContent = filtering
    ? `Showing ${shown} of ${vaultRows.length} rows in ${groups.length} of ${items.size} items`
    : `${items.size} items · ${vaultRows.length} rows · ${plural(holderCount, 'holder', 'holders')}`;
  const allOpen = filtering ? vaultClosed.size === 0 : [...items.keys()].every(k => vaultOpen.has(k));
  vaultExpand.textContent = allOpen && items.size ? 'Collapse all' : 'Expand all';
}
async function renderVaultAdmin(code) {
  const id = ++renderId;
  const box = $('admin-inventory-list');
  if (!vaultRows.length) box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const [rows, holders] = await Promise.all([api.getAdminInventory(code), rpc(code, 'inventory_holders')]);
    if (id !== renderId || code !== state.code) return;
    const byRow = new Map(holders.map(h => [String(h.row_id), h]));
    vaultRows = rows.map(r => ({ ...r, ...(byRow.get(String(r.id)) || {}) }));
    fillVaultFilters();
    showVault();
    if (typeof showCleanup === 'function') showCleanup();
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
[vaultSearch, vaultHolderFilter, vaultPlaceFilter, vaultAttention].forEach(input => {
  input.addEventListener('input', () => { vaultClosed.clear(); showVault(); });
  input.addEventListener('change', () => { vaultClosed.clear(); showVault(); });
});
vaultExpand.onclick = () => {
  const keys = [...new Set(vaultRows.map(r => String(r.catalog_item_id || r.item_name)))];
  if (vaultFiltering()) {
    if (vaultClosed.size === 0) keys.forEach(k => vaultClosed.add(k)); else vaultClosed.clear();
  } else if (keys.every(k => vaultOpen.has(k))) vaultOpen.clear();
  else keys.forEach(k => vaultOpen.add(k));
  showVault();
};
// ---------- Vault cleanup (needs 16_inventory_cleanup.sql) ----------
// Delete one row from the edit form, or clean up several items after a game patch.
// Small cleanups (1 item, up to 5 vault rows) run at once; bigger ones wait for a second admin.
const CLEANUP_SMALL_ROWS = 5;
let cleanupList = null; // null: not loaded or not installed
let cleanupError = '';
const cleanupSelected = new Set();
let cleanupReference = null; // reused while the same cleanup is retried, so it is not sent twice
(() => {
  const css = document.createElement('style');
  css.textContent = '.cleanup{margin:0 0 12px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}' +
    '.cleanup>summary{cursor:pointer;padding:12px 14px;font-weight:700;list-style:none;display:flex;gap:8px;align-items:center}' +
    '.cleanup>summary::-webkit-details-marker{display:none}.cleanup>summary::before{content:"›";color:var(--muted);transition:transform .15s}' +
    '.cleanup[open]>summary::before{transform:rotate(90deg)}' +
    '.cleanup-body{padding:0 14px 14px;display:grid;gap:12px}' +
    '.cleanup h4{margin:6px 0 4px;font-size:.95rem}' +
    '.cleanup-req{border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:grid;gap:6px}' +
    '.cleanup-req .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}' +
    '.cleanup-req input{flex:1 1 180px;min-width:0}' +
    '.cleanup-items{max-height:280px;overflow:auto;border:1px solid var(--line);border-radius:12px}' +
    '.cleanup-items label{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;padding:7px 10px;border-top:1px solid var(--line);margin:0;cursor:pointer}' +
    '.cleanup-items label:first-child{border-top:0}.cleanup-items label:hover{background:rgba(255,255,255,.04)}' +
    '.cleanup-items .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.cleanup-items small{color:var(--muted);white-space:nowrap}' +
    '.cleanup-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center}' +
    '.cleanup-tools input[type=search]{flex:1 1 200px;min-width:0}.cleanup-tools .check{display:inline-flex;gap:6px;align-items:center;margin:0}' +
    '.cleanup-actions{display:flex;flex-wrap:wrap;gap:14px}.cleanup-actions label{display:inline-flex;gap:6px;align-items:center;margin:0}' +
    '.cleanup-preview{margin:0;font-size:.9rem}.cleanup-preview.big{color:#f0b323}' +
    '.cleanup-body>label input{width:100%;margin-top:4px}.cleanup-body>button{justify-self:start}' +
    '.delete-row{display:grid;gap:6px;margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}' +
    '.delete-row button{justify-self:start}button.danger{border-color:#ff5573;color:#ff5573}';
  document.head.append(css);
})();
const cleanupBox = el('details', undefined, 'cleanup');
const cleanupTitle = el('summary', 'Patch cleanup');
const cleanupBody = el('div', undefined, 'cleanup-body');
cleanupBox.append(cleanupTitle, cleanupBody);
cleanupBox.addEventListener('toggle', () => { if (cleanupBox.open) showCleanup(); });
// Form controls (kept between redraws so nothing typed is lost).
const cleanupSearch = el('input');
Object.assign(cleanupSearch, { type: 'search', placeholder: 'Search items' });
cleanupSearch.setAttribute('aria-label', 'Search items to clean up');
const cleanupOnlyVault = el('input');
cleanupOnlyVault.type = 'checkbox';
cleanupOnlyVault.checked = true;
const cleanupReason = el('input');
Object.assign(cleanupReason, { maxLength: 300, placeholder: 'For example: patch 4.2 removed these items' });
const cleanupActionStock = el('input');
Object.assign(cleanupActionStock, { type: 'radio', name: 'cleanup-action', value: 'remove_stock', checked: true });
const cleanupActionRetire = el('input');
Object.assign(cleanupActionRetire, { type: 'radio', name: 'cleanup-action', value: 'retire' });
const cleanupSubmit = el('button', 'Clean up', 'primary');
cleanupSubmit.type = 'button';
const cleanupItems = el('div', undefined, 'cleanup-items');
const cleanupPreview = el('p', '', 'cleanup-preview');
cleanupPreview.setAttribute('aria-live', 'polite');
$('admin-inventory-list').parentNode.insertBefore(cleanupBox, vaultSummary);
const vaultCounts = () => {
  const counts = new Map();
  vaultRows.forEach(r => {
    const key = String(r.catalog_item_id || '');
    const c = counts.get(key) || { rows: 0, stock: 0 };
    c.rows += 1;
    c.stock += Number(r.stock || 0);
    counts.set(key, c);
  });
  return counts;
};
const cleanupAction = () => (cleanupActionRetire.checked ? 'retire' : 'remove_stock');
function showCleanupPreview() {
  const counts = vaultCounts();
  const items = cleanupSelected.size;
  const rows = [...cleanupSelected].reduce((sum, id) => sum + ((counts.get(id) || {}).rows || 0), 0);
  const big = items > 1 || rows > CLEANUP_SMALL_ROWS;
  cleanupPreview.classList.toggle('big', big);
  cleanupPreview.textContent = !items ? 'Choose the items to clean up.'
    : `${plural(items, 'item', 'items')} · ${plural(rows, 'vault row', 'vault rows')} will be deleted` +
      (cleanupAction() === 'retire' ? ' · the items will be disabled in the Item list' : '') +
      (big ? ' · needs the approval of another admin' : ' · runs at once');
  cleanupSubmit.textContent = big ? 'Ask for approval' : 'Clean up';
  cleanupSubmit.disabled = !items;
}
function showCleanupItems() {
  const counts = vaultCounts();
  const term = cleanupSearch.value.trim().toLowerCase();
  const shown = adminCatalog
    .filter(c => (!cleanupOnlyVault.checked || counts.has(String(c.id)) || cleanupSelected.has(String(c.id))) &&
      `${c.item_name} ${c.category}`.toLowerCase().includes(term))
    .sort((a, b) => a.item_name.localeCompare(b.item_name));
  cleanupItems.replaceChildren(...(shown.length ? shown.map(c => {
    const id = String(c.id);
    const count = counts.get(id);
    const box = el('input');
    box.type = 'checkbox';
    box.checked = cleanupSelected.has(id);
    box.onchange = () => {
      if (box.checked) cleanupSelected.add(id); else cleanupSelected.delete(id);
      showCleanupPreview();
    };
    const label = el('label');
    const name = el('span', c.item_name, 'nm');
    name.title = c.item_name;
    label.append(box, name, el('small', (count ? `${plural(count.rows, 'row', 'rows')} · ${amount(count.stock)} ${c.unit}`
      : 'not in the vault') + ` · ${c.category}` + (c.active ? '' : ' · disabled')));
    return label;
  }) : [el('p', 'No items match.', 'muted')]));
}
function cleanupRequestCard(x) {
  const node = el('div', undefined, 'cleanup-req');
  const names = x.item_names || [];
  const list = names.slice(0, 6).join(', ') + (names.length > 6 ? ` +${names.length - 6} more` : '');
  const what = x.action === 'retire' ? 'Retire' : 'Remove from the vault';
  node.append(
    el('strong', `${what}: ${list}`),
    el('span', `${plural(x.rows_now, 'vault row', 'vault rows')} now · asked by ${x.requested_by} · ` +
      new Date(x.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
    el('span', 'Reason: ' + x.reason));
  if (x.status !== 'pending') {
    const done = { done: 'Done', rejected: 'Rejected', cancelled: 'Cancelled' }[x.status] || x.status;
    node.append(el('span', `${done}${x.decided_by ? ' by ' + x.decided_by : ''}` +
      (x.decision_note ? ' · ' + x.decision_note : ''), 'status-' + (x.status === 'done' ? 'approved' : 'rejected')));
    return node;
  }
  const row = el('div', undefined, 'row');
  const send = async (decision, note, question) => {
    if (!await askConfirm(question)) return;
    row.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const code = state.code;
    try {
      const result = await rpc(code, 'review_inventory_cleanup', { p_id: x.id, p_decision: decision, p_note: note });
      if (code !== state.code) return;
      const rows = result && result.result ? result.result.rows : 0;
      $('status').textContent = { approve: `Cleanup done: ${plural(rows, 'vault row', 'vault rows')} deleted.`,
        reject: 'Cleanup rejected.', cancel: 'Cleanup cancelled.' }[decision];
      render();
    } catch (err) {
      $('status').textContent = err.message;
      row.querySelectorAll('button').forEach(b => { b.disabled = false; });
    }
  };
  if (x.is_own) {
    const cancel = el('button', 'Cancel');
    cancel.type = 'button';
    cancel.onclick = () => send('cancel', '', 'Cancel this cleanup?');
    row.append(el('span', 'Waiting for another admin.', 'muted'), cancel);
  } else {
    const note = el('input');
    Object.assign(note, { maxLength: 300, placeholder: 'Note (required to reject)' });
    note.setAttribute('aria-label', 'Note for this cleanup');
    const approve = el('button', 'Approve', 'primary');
    approve.type = 'button';
    approve.onclick = () => send('approve', note.value, `Approve? ${plural(x.rows_now, 'vault row', 'vault rows')} ` +
      `will be deleted` + (x.action === 'retire' ? ' and the items disabled in the Item list.' : '.') +
      ' The rows are archived and can be recovered from Supabase.');
    const reject = el('button', 'Reject');
    reject.type = 'button';
    reject.onclick = () => {
      if (!note.value.trim()) { $('status').textContent = 'Add a note explaining the rejection.'; note.focus(); return; }
      send('reject', note.value, 'Reject this cleanup?');
    };
    row.append(note, approve, reject);
  }
  node.append(row);
  return node;
}
function showCleanup() {
  const pending = (cleanupList || []).filter(x => x.status === 'pending');
  const waiting = pending.filter(x => !x.is_own).length;
  cleanupTitle.replaceChildren(document.createTextNode('Patch cleanup'),
    ...(pending.length ? [el('span', `${pending.length} waiting` + (waiting ? ' for you' : ''), 'vbadge')] : []));
  if (!cleanupBox.open) return;
  if (cleanupList === null) {
    cleanupBody.replaceChildren(el('p', cleanupError || 'Loading…', 'muted'));
    return;
  }
  const actions = el('div', undefined, 'cleanup-actions');
  const l1 = el('label');
  l1.append(cleanupActionStock, el('span', 'Remove their stock from the vault'));
  const l2 = el('label');
  l2.append(cleanupActionRetire, el('span', 'Retire them: remove their stock and disable them in the Item list'));
  actions.append(l1, l2);
  const tools = el('div', undefined, 'cleanup-tools');
  const only = el('label', undefined, 'check');
  only.append(cleanupOnlyVault, el('span', 'Only items in the vault'));
  const all = el('button', 'Select shown');
  all.type = 'button';
  all.onclick = () => {
    cleanupItems.querySelectorAll('input[type=checkbox]').forEach(b => { if (!b.checked) { b.checked = true; b.onchange(); } });
  };
  const none = el('button', 'Clear');
  none.type = 'button';
  none.onclick = () => { cleanupSelected.clear(); showCleanupItems(); showCleanupPreview(); };
  tools.append(cleanupSearch, only, all, none);
  const reasonLabel = el('label', 'Reason (required) ');
  reasonLabel.append(cleanupReason);
  showCleanupItems();
  showCleanupPreview();
  const done = (cleanupList || []).filter(x => x.status !== 'pending').slice(0, 5);
  cleanupBody.replaceChildren(...[
    pending.length ? el('h4', 'Waiting for approval') : null, ...pending.map(cleanupRequestCard),
    el('h4', 'New cleanup'),
    el('p', `Small cleanups (1 item, up to ${CLEANUP_SMALL_ROWS} vault rows) run at once. Bigger ones need another ` +
      'admin to approve them. Deleted rows are archived. Items are never deleted from the Item list, only disabled.', 'muted'),
    actions, tools, cleanupItems, reasonLabel, cleanupPreview, cleanupSubmit,
    done.length ? el('h4', 'Latest cleanups') : null, ...done.map(cleanupRequestCard),
  ].filter(Boolean));
}
async function loadCleanups(code) {
  try {
    const list = await rpc(code, 'inventory_cleanup_list');
    if (code !== state.code) return;
    cleanupList = Array.isArray(list) ? list : [];
    cleanupError = '';
  } catch (err) {
    if (code !== state.code) return;
    cleanupList = null;
    cleanupError = /could not find the function|not found/i.test(err.message)
      ? 'Run 16_inventory_cleanup.sql in Supabase to use the cleanup.' : 'Could not load: ' + err.message;
  }
  showCleanup();
}
cleanupSearch.addEventListener('input', showCleanupItems);
cleanupOnlyVault.addEventListener('change', showCleanupItems);
[cleanupActionStock, cleanupActionRetire].forEach(r => r.addEventListener('change', showCleanupPreview));
cleanupSubmit.onclick = async () => {
  const ids = [...cleanupSelected].sort();
  const reason = cleanupReason.value.trim();
  const action = cleanupAction();
  if (!ids.length) { $('status').textContent = 'Choose at least one item.'; return; }
  if (reason.length < 3) { $('status').textContent = 'Write a reason, for example the patch number.'; cleanupReason.focus(); return; }
  const counts = vaultCounts();
  const rows = ids.reduce((sum, id) => sum + ((counts.get(id) || {}).rows || 0), 0);
  const big = ids.length > 1 || rows > CLEANUP_SMALL_ROWS;
  const names = adminCatalog.filter(c => cleanupSelected.has(String(c.id))).map(c => c.item_name);
  const list = names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '');
  const question = (action === 'retire' ? 'Retire ' : 'Remove from the vault: ') + list + '? ' +
    `${plural(rows, 'vault row', 'vault rows')} will be deleted` + (action === 'retire' ? ' and the items disabled.' : '.') +
    (big ? ' Another admin must approve it first.' : ' It runs now.');
  if (!await askConfirm(question)) return;
  const key = JSON.stringify([ids, action, reason]);
  if (!cleanupReference || cleanupReference.key !== key) cleanupReference = { key, id: crypto.randomUUID() };
  cleanupSubmit.disabled = true;
  $('status').textContent = 'Sending…';
  const code = state.code;
  try {
    const result = await rpc(code, 'create_inventory_cleanup', {
      p_client_id: cleanupReference.id, p_action: action, p_item_ids: ids, p_reason: reason,
    });
    if (code !== state.code) return;
    cleanupReference = null;
    cleanupSelected.clear();
    cleanupReason.value = '';
    const deleted = result && result.result ? result.result.rows : 0;
    $('status').textContent = result.status === 'done'
      ? `Cleanup done: ${plural(deleted, 'vault row', 'vault rows')} deleted.`
      : 'Cleanup sent. It runs when another admin approves it.';
    render();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not sent: ' + err.message;
  } finally {
    cleanupSubmit.disabled = false;
  }
};
// "Delete this row" in the vault form, shown while a row is being edited.
const deleteRowBox = el('div', undefined, 'delete-row');
const deleteRowReason = el('input');
Object.assign(deleteRowReason, { maxLength: 300, placeholder: 'Reason (optional)' });
deleteRowReason.setAttribute('aria-label', 'Reason for deleting this row');
const deleteRowButton = el('button', 'Delete this row', 'danger');
deleteRowButton.type = 'button';
deleteRowBox.append(el('span', 'Delete this vault row', 'muted'), deleteRowReason, deleteRowButton);
deleteRowBox.hidden = true;
$('inventory-form').append(deleteRowBox);
function showDeleteRow() {
  deleteRowBox.hidden = !(editing && !editing.isNew);
  if (deleteRowBox.hidden) deleteRowReason.value = '';
}
deleteRowButton.onclick = async () => {
  if (!editing || editing.isNew) return;
  const row = vaultRows.find(r => r.id === editing.id);
  const what = row ? `${row.item_name} · ${amount(row.stock)} ${row.unit || ''} · ${vaultPlace(row)}` : 'this row';
  if (!await askConfirm(`Delete ${what} from the vault? The row is archived and can be recovered from Supabase.`)) return;
  deleteRowButton.disabled = true;
  const code = state.code;
  try {
    await rpc(code, 'delete_inventory_row', { p_row_id: editing.id, p_reason: deleteRowReason.value });
    if (code !== state.code) return;
    resetInventoryForm();
    $('status').textContent = 'Item saved. The vault row was deleted.';
    render();
  } catch (err) {
    if (code === state.code) $('status').textContent = /could not find the function/i.test(err.message)
      ? 'Run 16_inventory_cleanup.sql in Supabase to delete rows.' : 'Not deleted: ' + err.message;
  } finally {
    deleteRowButton.disabled = false;
  }
};
// ---------- AKP Shop: Buy from Org cards, and the AzKz Vault page (needs 19_vault_groups.sql) ----------
let vaultTotals = []; // totals of the vault with image and group, as members see them (no holder, no location)
const groupsMissing = list => list.length > 0 && list.every(x => x.vault_group === undefined);
const STEP19 = 'AzKz Vault needs 19_vault_groups.sql in Supabase.';
async function fetchVault(code) {
  const list = await rpc(code, 'vault_totals');
  if (code !== state.code) return [];
  if (groupsMissing(list)) throw new Error(STEP19);
  vaultTotals = list;
  return list;
}
// What can be bought from the Org: stock in the vault, a price, and a group that is for sale.
async function vaultBuyItems(group) {
  const list = await fetchVault(state.code);
  return list.filter(x => x.vault_group === group && Number(x.stock) > 0 && hasPrice(x.akp_price));
}
const perUnit = unit => (unit === 'SCU' ? 'SCU' : 'unit');
// "1 unit", "2 units", "14 SCU"
const qtyText = (n, unit) => `${amount(n)} ${unit === 'units' && Number(n) === 1 ? 'unit' : unit}`;
// Same structure as the service cards: image behind, dark fade from the bottom, text over it.
function vaultBuyCard(x) {
  const open = el('button', 'Buy from Org', 'primary');
  open.type = 'button';
  open.onclick = () => openTrade('buy', x.id);
  const header = el('div', undefined, 'listing-title');
  const title = el('h3', x.item_name);
  title.title = x.item_name;
  header.append(title);
  const price = el('p', undefined, 'price');
  price.append(el('span', `${amount(x.akp_price)} AKP per ${perUnit(x.unit)}`, 'akp'));
  const content = el('div', undefined, 'listing-body');
  const actions = el('div', undefined, 'listing-actions');
  actions.append(open);
  content.append(...[el('p', x.category, 'summary'), price,
    x.quality_min ? listingLine('Quality ' + qualityText(x.quality_min), 'qline') : null,
    listingLine(`${qtyText(x.stock, x.unit)} in stock`, 'muted'), actions].filter(Boolean));
  const node = card(header, content);
  node.classList.add('listing', 'clickable');
  const bg = image(x.image_url, '', 'card-bg');
  if (bg) node.prepend(bg);
  node.addEventListener('click', e => { if (!e.target.closest('a, button')) openTrade('buy', x.id); });
  return node;
}
// Thumbnail with the item image, or its initials over a colour made from its name.
function thumb(item, className) {
  const url = item.image_url || item.image;
  const box = el('span', undefined, className || 'thumb');
  box.setAttribute('aria-hidden', 'true');
  const name = String(item.item_name || item.name || '?');
  let hue = 0;
  for (const ch of name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  box.style.background = `linear-gradient(135deg, hsl(${hue},55%,42%), hsl(${(hue + 40) % 360},50%,24%))`;
  box.append(document.createTextNode(name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()));
  const img = image(url, '', 'thumb-img', () => {});
  if (img) box.append(img);
  return box;
}
// AzKz Vault: one tab per group, each with its own search and filters.
const vaultView = { group: 'operation', filters: {} };
const vaultFilter = group => (vaultView.filters[group] = vaultView.filters[group] || { q: '', type: '', buying: false });
async function renderVault() {
  const code = state.code;
  const id = ++renderId;
  $('vault-items').replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    await fetchVault(code);
    if (id !== renderId || code !== state.code) return;
    drawVault();
  } catch (err) {
    if (id === renderId) $('vault-items').replaceChildren(el('p', err.message, 'muted'));
  }
}
// Ores / Gems are only shown to admins (members do not see that tab).
const vaultGroups = () => Object.keys(GROUP_NAMES)
  .filter(g => g !== 'ores_gems' || !!(state.user && state.user.is_admin));
function drawVault() {
  if (!vaultGroups().includes(vaultView.group)) vaultView.group = vaultGroups()[0];
  const group = vaultView.group;
  const f = vaultFilter(group);
  const inGroup = g => vaultTotals.filter(x => x.vault_group === g);
  const tabs = $('vault-groups');
  tabs.replaceChildren(...vaultGroups().map(g => {
    const b = el('button', `${GROUP_NAMES[g]} (${inGroup(g).length})`);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(g === group));
    b.onclick = () => { vaultView.group = g; drawVault(); };
    return b;
  }));
  const rows = inGroup(group);
  const types = [...new Set(rows.map(x => x.category))].sort((a, b) => a.localeCompare(b));
  const type = $('vault-type');
  type.replaceChildren(new Option('All types', ''), ...types.map(t => new Option(t, t)));
  type.value = types.includes(f.type) ? f.type : '';
  f.type = type.value;
  $('vault-q').value = f.q;
  $('vault-q').placeholder = 'Search in ' + GROUP_NAMES[group];
  $('vault-buying').checked = f.buying;
  const forSale = group !== 'ores_gems';
  $('vault-buying-label').hidden = !forSale;
  const term = f.q.trim().toLowerCase();
  const shown = rows.filter(x => (!f.type || x.category === f.type) && (!f.buying || x.sellable) &&
    (!term || `${x.item_name} ${x.category}`.toLowerCase().includes(term)));
  $('vault-count').textContent = shown.length === rows.length ? plural(rows.length, 'item', 'items')
    : `${shown.length} of ${plural(rows.length, 'item', 'items')}`;
  $('vault-items').replaceChildren(...(shown.length ? shown.map(vaultItemRow)
    : [el('p', rows.length ? 'No items match the search or the filters.' : 'Nothing in this category yet.', 'muted')]));
}
// Price line of an AzKz Vault row (aUEC prices need patch_05_sell_auec_items.sql: vault_totals returns auec_price).
// Operation Assets are paid in aUEC, so that comes first (plus the AKP value when it has one). Every other group
// shows its AKP price, and falls back to the aUEC price when it has no AKP price. "Without price" only when it has neither.
function vaultPriceText(x) {
  const per = perUnit(x.unit);
  const akp = hasPrice(x.akp_price) ? `${amount(x.akp_price)} AKP per ${per}` : '';
  const auec = hasPrice(x.auec_price) ? `${formatNumber(x.auec_price)} aUEC per ${per}` : '';
  if (x.vault_group === 'operation') return [auec, akp].filter(Boolean).join(' · ') || 'Without price';
  return akp || auec || 'Without price';
}
function vaultItemRow(x) {
  const row = el('article', undefined, 'vitem');
  const info = el('div', undefined, 'vitem-info');
  const name = el('strong', x.item_name);
  name.title = x.item_name;
  const quality = qualityText(x.quality_min);
  info.append(name, ...(quality ? [el('span', quality, 'qchip')] : []),
    el('small', [x.category, vaultPriceText(x)].join(' · '), 'muted'));
  const side = el('div', undefined, 'vitem-side');
  const stock = Number(x.stock);
  side.append(el('strong', stock > 0 ? qtyText(stock, x.unit) : 'None in the vault', stock > 0 ? 'akp' : 'muted'));
  row.append(thumb(x), info, side);
  // The whole card is the button: it opens Add to Vault with this item already in the order.
  if (x.sellable && x.vault_group !== 'ores_gems') {
    const open = () => openTrade('sell', x.id);
    row.classList.add('vitem-pick');
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `Add ${x.item_name} to the vault`);
    row.title = 'Add to Vault';
    row.addEventListener('click', open);
    row.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  }
  return row;
}
$('vault-q').addEventListener('input', () => { vaultFilter(vaultView.group).q = $('vault-q').value; drawVault(); $('vault-q').focus(); });
$('vault-type').addEventListener('change', () => { vaultFilter(vaultView.group).type = $('vault-type').value; drawVault(); });
$('vault-buying').addEventListener('change', () => { vaultFilter(vaultView.group).buying = $('vault-buying').checked; drawVault(); });
$('vault-sell').onclick = () => openTrade('sell');
function adminRequestCard(r) {
  const parts = [
    el('h3', r.title), el('p', STATUS_NAMES[r.status] || r.status, 'status-' + r.status),
    el('p', r.amount === null ? 'No price yet' : formatNumber(r.amount) + ' ' + currencyName(r.currency)),
    el('p', `Buyer: ${r.buyer} · Seller: ${r.seller}`),
    el('p', `Buyer OK: ${r.buyer_ok ? 'yes' : 'no'} · Seller OK: ${r.seller_ok ? 'yes' : 'no'}`, 'muted'),
    el('p', new Date(r.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
  ];
  if (r.is_own) return card(...parts, el('p', 'You are part of this request. Another admin must resolve it.', 'muted'));
  const reason = el('input');
  reason.maxLength = 300;
  const label = el('label', 'Reason for cancelling');
  label.append(reason);
  const button = el('button', 'Cancel request');
  button.onclick = async () => {
    if (!reason.value.trim()) { $('status').textContent = 'Enter a reason.'; return; }
    const warning = r.buyer_ok || r.seller_ok
      ? 'WARNING: one party already confirmed. Delivery or payment may have happened. '
      : '';
    const release = r.status === 'accepted' && r.currency === 'AKP' ? ' The reserved AKP will be released.' : '';
    if (!await askConfirm(`${warning}Cancel the request for "${r.title}"?${release} This cannot be undone.`)) return;
    button.disabled = true;
    const code = state.code;
    try {
      await api.adminCancel({
        code, request_id: r.id, reason: reason.value,
        status: r.status, buyer_ok: r.buyer_ok, seller_ok: r.seller_ok,
      });
      if (code !== state.code) return;
      $('status').textContent = 'Request cancelled.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      button.disabled = false;
    }
  };
  return card(...parts, label, button);
}
const LOG_NAMES = {
  inventory_add: 'Vault item added', inventory_edit: 'Vault item edited',
  inventory_holder: 'Vault item moved to another holder', inventory_merge: 'Vault rows merged',
  inventory_delete: 'Vault row deleted', inventory_cleanup: 'Vault cleanup done',
  inventory_cleanup_request: 'Vault cleanup requested', inventory_cleanup_reject: 'Vault cleanup rejected',
  inventory_cleanup_cancel: 'Vault cleanup cancelled', maintenance_notifications: 'Old notifications cleaned',
  catalog_group: 'Item list: vault group changed', catalog_min_stock: 'Item list: minimum stock changed',
    catalog_quality: 'Item list: quality changed', catalog_import: 'Item list: imported from a spreadsheet',
  trade_review: 'Add to Vault / Buy order reviewed', party_loot_approve: 'Party loot approved', party_loot_reject: 'Party loot rejected',
  catalog_add: 'Item list: item added', catalog_edit: 'Item list: item edited',
  request_cancel: 'Request cancelled', catalog_priority: 'Item list: priority changed',
  event_add: 'Event added', event_edit: 'Event edited',
  mission_add: 'Mission added', mission_edit: 'Mission edited',
  akp_grant: 'AKP given or removed', listing_add: 'Shop listing added', listing_remove: 'Shop listing removed',
  image_add: 'Image uploaded', manual_login: 'Manual sign-in used',
  conversion_settings: 'AKP to aUEC: settings changed', conversion_approve: 'AKP to aUEC: conversion approved',
  conversion_reject: 'AKP to aUEC: conversion rejected',
  mission_settings: 'Mission: type / reward changed', mission_completed: 'Mission completed and paid',
  auec_paid: 'aUEC marked as paid', feature_switch: 'Wallet option changed',
};
// The server stores the details as JSON text: show them as "key: value · key: value".
function logDetails(text) {
  let data;
  try { data = JSON.parse(text); } catch (e) { return String(text || ''); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return String(text || '');
  return Object.entries(data)
    .filter(([, v]) => v !== null && v !== '' && v !== undefined)
    .map(([k, v]) => k.replace(/_/g, ' ') + ': ' + (typeof v === 'object' ? JSON.stringify(v) : v))
    .join(' · ');
}
// Styles of the change log table (kept here so styles.css does not change).
(() => {
  const css = document.createElement('style');
  css.textContent = '.log-box{grid-column:1/-1;max-height:65vh;overflow:auto;border:1px solid var(--line);border-radius:14px;background:var(--panel)}' +
    '.log-table{width:100%;border-collapse:collapse;font-size:.88rem}' +
    '.log-table th{position:sticky;top:0;z-index:1;text-align:left;padding:8px 10px;background:#111c2e;color:var(--muted);font-weight:600;border-bottom:1px solid var(--line)}' +
    '.log-table td{padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}' +
    '.log-table tr:last-child td{border-bottom:0}' +
    '.log-table tbody tr{cursor:pointer}.log-table tbody tr:hover{background:rgba(255,255,255,.04)}' +
    '.log-table .log-when,.log-table .log-who{white-space:nowrap;color:var(--muted)}' +
    '.log-table .log-what{white-space:nowrap;font-weight:600}' +
    '.log-table .log-details{color:var(--muted);max-width:0;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.log-table tr.open .log-details{white-space:normal;overflow-wrap:anywhere;color:var(--text)}' +
    '@media (max-width:640px){.log-table thead{display:none}.log-table tr{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;padding:6px 10px;border-bottom:1px solid var(--line)}' +
    '.log-table td{border:0;padding:0}.log-table .log-what{grid-column:1/-1}.log-table .log-details{grid-column:1/-1;max-width:none}}';
  document.head.append(css);
})();
// Admin change log: one line per change in a single box. Click a line to read its full details.
function logTable(entries) {
  const box = el('div', undefined, 'log-box');
  if (!entries.length) { box.append(el('p', 'Nothing here yet', 'muted')); return box; }
  const table = el('table', undefined, 'log-table');
  const head = el('thead');
  const hr = el('tr');
  ['When', 'Admin', 'Action', 'Details'].forEach(t => hr.append(el('th', t)));
  head.append(hr);
  const body = el('tbody');
  entries.forEach(entry => {
    const tr = el('tr');
    const details = logDetails(entry.details);
    const cell = el('td', details || '—', 'log-details');
    cell.title = details;
    tr.append(
      el('td', new Date(entry.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }), 'log-when'),
      el('td', entry.admin, 'log-who'),
      el('td', LOG_NAMES[entry.action] || entry.action, 'log-what'),
      cell);
    tr.tabIndex = 0;
    const toggle = () => tr.classList.toggle('open');
    tr.addEventListener('click', toggle);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); toggle(); } });
    body.append(tr);
  });
  table.append(head, body);
  box.append(table);
  return box;
}
// ---------- Admin > AKP: latest AKP movements, in the same table style as the change log ----------
(() => {
  const css = document.createElement('style');
  css.textContent = '.log-table .log-amt{white-space:nowrap;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;color:var(--akp)}' +
    '.log-table .log-amt.neg{color:#ff8e8e}' +
    '.log-table th.log-amt{color:var(--muted);font-weight:600}' +
    '@media (max-width:640px){' +
    '.log-table.ledger-table tr{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"who amt" "why why" "when by"}' +
    '.log-table.ledger-table .log-what{grid-area:who;grid-column:auto;min-width:0;overflow-wrap:anywhere}' +
    '.log-table.ledger-table .log-amt{grid-area:amt}' +
    '.log-table.ledger-table .log-details{grid-area:why;grid-column:auto}' +
    '.log-table.ledger-table .log-when{grid-area:when;font-size:.82rem}' +
    '.log-table.ledger-table .log-who{grid-area:by;justify-self:end;font-size:.82rem}}';
  document.head.append(css);
})();
function ledgerTable(entries) {
  const box = el('div', undefined, 'log-box');
  if (!entries.length) { box.append(el('p', 'Nothing here yet', 'muted')); return box; }
  const table = el('table', undefined, 'log-table ledger-table');
  const head = el('thead');
  const hr = el('tr');
  [['When'], ['Member'], ['AKP', 'log-amt'], ['Reason'], ['By']].forEach(([t, c]) => hr.append(el('th', t, c)));
  head.append(hr);
  const body = el('tbody');
  entries.forEach(x => {
    const delta = Number(x.delta);
    const tr = el('tr');
    const reason = el('td', x.reason || '—', 'log-details');
    reason.title = x.reason || '';
    tr.append(
      el('td', new Date(x.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }), 'log-when'),
      el('td', x.handle, 'log-what'),
      el('td', (delta > 0 ? '+' : '') + formatNumber(delta), 'log-amt' + (delta < 0 ? ' neg' : '')),
      reason,
      el('td', x.by_handle, 'log-who'));
    tr.tabIndex = 0;
    const toggle = () => tr.classList.toggle('open');
    tr.addEventListener('click', toggle);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); toggle(); } });
    body.append(tr);
  });
  table.append(head, body);
  box.append(table);
  return box;
}
async function renderLedger(code) {
  const id = ++renderId;
  const box = $('admin-ledger-list');
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const entries = await api.getAdminLedger(code);
    if (id !== renderId) return;
    box.replaceChildren(ledgerTable(entries));
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
async function renderLog(code) {
  const id = ++renderId;
  const box = $('admin-log-list');
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const entries = await api.getAdminLog(code);
    if (id !== renderId) return;
    box.replaceChildren(logTable(entries));
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
// ----- Item list -----
// aUEC price of each item (needs 15_item_auec_price.sql). Kept apart from the item, which still saves as before.
const catalogAuec = new Map(); // item id -> aUEC price
let auecReady = false; // false while the prices could not be loaded (step 15 not installed)
const auecInput = el('input');
Object.assign(auecInput, { name: 'auec_price', type: 'number', min: '1', step: '1', placeholder: 'Optional' });
(() => {
  const label = el('label', 'Price in aUEC, per unit or SCU ');
  label.append(auecInput);
  const akp = $('catalog-form').elements.akp_price;
  (akp.closest('label') || akp).after(label);
})();
// Vault group of each item (needs 19_vault_groups.sql): where it shows in AzKz Vault and the Add to Vault window.
const catalogGroups = new Map(); // item id -> group
let groupsReady = false;
const groupSelect = el('select');
groupSelect.name = 'vault_group';
Object.keys(GROUP_NAMES).forEach(g => groupSelect.add(new Option(
  g === 'ores_gems' ? 'Ores / Gems (not offered for sale)' : GROUP_NAMES[g], g, g === 'wikelo', g === 'wikelo')));
(() => {
  const label = el('label', 'Vault group ');
  label.append(groupSelect);
  auecInput.closest('label').after(label);
})();
// Minimum stock of each item (needs 21_restock_missions.sql). Below it a "Restock" mission exists by itself.
const catalogMin = new Map(); // item id -> { min_stock, stock, state }
let minReady = false;
const minInput = el('input');
Object.assign(minInput, { name: 'min_stock', type: 'number', min: '0.01', max: '1000000', step: '0.01', placeholder: 'Optional' });
const minHint = el('small', '', 'muted');
(() => {
  const label = el('label', 'Minimum stock in the vault ');
  label.append(minInput, minHint);
  groupSelect.closest('label').after(label,
    el('p', 'While the vault holds less than this, a "Restock" mission appears by itself (one priority level more urgent when there is none). Members can add the item to the vault even if it is not being bought. The item needs an Add to Vault price.', 'muted'));
})();
function showMinHint(id) {
  const m = id && catalogMin.get(String(id));
  minHint.textContent = m ? `In the vault now: ${amount(m.stock)}` + (m.state === 'ok' ? ' (the minimum is met)' : m.state === 'paused' ? ' (paused: disabled or no price)' : '') : '';
}
// Quality of each item (needs 24_item_quality.sql): the minimum; the maximum is always 1000.
const catalogQuality = new Map(); // item id -> minimum quality
let qualityReady = false;
const qualityInput = el('input');
Object.assign(qualityInput, { name: 'quality_min', type: 'number', min: '1', max: String(QUALITY_MAX), step: '1', placeholder: 'Optional' });
(() => {
  const label = el('label', 'Quality (minimum) ');
  label.append(qualityInput);
  minInput.closest('label').after(label,
    el('p', `For crafted items: members see it as 700-${QUALITY_MAX}Q (the maximum is always ${QUALITY_MAX}). Leave it empty when the item has no quality. To load many items at once, use "Import items from a spreadsheet" above.`, 'muted'));
})();
async function loadQualities(code) {
  try {
    const list = await rpc(code, 'item_qualities');
    if (code !== state.code) return;
    catalogQuality.clear();
    list.forEach(x => catalogQuality.set(String(x.id), Number(x.quality_min)));
    qualityReady = true;
  } catch (err) {
    qualityReady = false; // the Item list keeps working without it
  }
}
// Priority level of each item (needs patch_08_priority_levels.sql). Without it the Item list keeps the old star.
const catalogLevels = new Map(); // item id -> 1..3
let prioReady = false;
async function loadPriorityLevels(code) {
  try {
    const list = await rpc(code, 'item_priority_levels');
    if (code !== state.code) return;
    catalogLevels.clear();
    list.forEach(x => catalogLevels.set(String(x.id), prioNumber(x.priority_level)));
    prioReady = true;
  } catch (err) {
    prioReady = false; // the Item list keeps working without it
  }
}
const itemLevel = c => (prioReady && catalogLevels.has(String(c.id)) ? catalogLevels.get(String(c.id)) : (c.priority ? 1 : 3));
async function loadRestock(code) {
  try {
    const list = await rpc(code, 'restock_status');
    if (code !== state.code) return;
    catalogMin.clear();
    list.forEach(x => catalogMin.set(String(x.id), x));
    minReady = true;
  } catch (err) {
    minReady = false; // the Item list keeps working without it
  }
}
async function loadVaultGroups(code) {
  try {
    const list = await rpc(code, 'item_vault_groups');
    if (code !== state.code) return;
    catalogGroups.clear();
    list.forEach(x => catalogGroups.set(String(x.id), x.vault_group));
    groupsReady = true;
  } catch (err) {
    groupsReady = false; // the Item list keeps working without it
  }
}
async function loadAuecPrices(code) {
  try {
    const list = await rpc(code, 'item_auec_prices');
    if (code !== state.code) return;
    catalogAuec.clear();
    list.forEach(x => catalogAuec.set(String(x.id), Number(x.auec_price)));
    auecReady = true;
  } catch (err) {
    auecReady = false; // the AKP list keeps working without it
  }
}
// "Delete this item" in the Item list form, shown while an existing item is being edited (needs 20_delete_item.sql).
// It first asks the server what uses the item (also the things the website does not show: listings that were already
// removed, finished missions, vault rows with no stock). Deleting removes the item together with its shop listings,
// its mission lines and its vault rows; finished sales and party loot stay as history. Pending sales, pending party
// loot, a pending vault cleanup or more than 5 vault rows with stock block it, and the message says where to fix it.
const deleteItemBox = el('div', undefined, 'delete-row');
const deleteItemUses = el('p', undefined, 'muted');
deleteItemUses.setAttribute('aria-live', 'polite');
const deleteItemReason = el('input');
Object.assign(deleteItemReason, { maxLength: 300, placeholder: 'Reason (optional)' });
deleteItemReason.setAttribute('aria-label', 'Reason for deleting this item');
const deleteItemButton = el('button', 'Delete this item', 'danger');
deleteItemButton.type = 'button';
deleteItemBox.append(el('span', 'Delete this item from the Item list', 'muted'), deleteItemUses, deleteItemReason, deleteItemButton);
deleteItemBox.hidden = true;
$('catalog-form').append(deleteItemBox);
const countText = (n, one, many) => `${formatNumber(n)} ${Number(n) === 1 ? one : many}`;
// Turns the answer of catalog_item_uses into three short lists.
function describeUses(u) {
  const removes = [];
  if (u.shop_listings) {
    removes.push(countText(u.shop_listings, 'shop listing', 'shop listings') +
      (u.shop_removed ? ` (${u.shop_removed} already removed)` : ''));
  }
  const missions = u.missions || [];
  const quote = list => list.slice(0, 3).map(m => `"${m.title}"`).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
  const whole = missions.filter(m => !Number(m.other_items));
  const lines = missions.filter(m => Number(m.other_items));
  if (lines.length) removes.push(`its line in ${countText(lines.length, 'mission', 'missions')} (${quote(lines)})`);
  if (whole.length) removes.push(`${countText(whole.length, 'mission', 'missions')} that only had this item (${quote(whole)})`);
  if (u.vault_rows) {
    removes.push(countText(u.vault_rows, 'vault row', 'vault rows') +
      (Number(u.vault_stock) > 0 ? ` with ${amount(u.vault_stock)} ${u.unit} in stock` : ' with no stock'));
  }
  const keeps = [];
  if (u.sales_finished) keeps.push(countText(u.sales_finished, 'finished sale or purchase', 'finished sales or purchases'));
  if (u.loot_finished) keeps.push(countText(u.loot_finished, 'finished party loot', 'finished party loots'));
  if (u.open_requests) keeps.push(countText(u.open_requests, 'open request', 'open requests') + ' made from its listings (they keep working)');
  return { removes, keeps, blockers: u.blockers || [] };
}
let deleteUsesLoad = 0;
// Shows what uses the item that is being edited, so nothing is a surprise (and nothing is "hidden").
async function refreshDeleteUses() {
  const target = editingEntry;
  const code = state.code;
  const id = ++deleteUsesLoad;
  deleteItemButton.disabled = false;
  if (!target || target.isNew || !code) return;
  deleteItemUses.textContent = 'Checking what uses this item…';
  try {
    const d = describeUses(await rpc(code, 'catalog_item_uses', { p_item_id: target.id }));
    if (id !== deleteUsesLoad || editingEntry !== target) return;
    const parts = [];
    if (d.blockers.length) parts.push('Cannot be deleted yet: ' + d.blockers.join('; ') + '.');
    else if (!d.removes.length && !d.keeps.length) parts.push('Nothing uses this item: it can be deleted.');
    else parts.push('Deleting it also removes: ' + (d.removes.join('; ') || 'nothing else') + '.');
    if (d.keeps.length && !d.blockers.length) parts.push('Kept as history: ' + d.keeps.join('; ') + '.');
    deleteItemUses.textContent = parts.join(' ');
    deleteItemUses.className = d.blockers.length ? 'vwarn' : 'muted';
    deleteItemButton.disabled = d.blockers.length > 0;
  } catch (err) {
    if (id !== deleteUsesLoad || editingEntry !== target) return;
    const missing = /could not find the function/i.test(err.message);
    deleteItemUses.textContent = missing ? 'Run 20_delete_item.sql in Supabase to delete items.' : 'Could not check what uses this item: ' + err.message;
    deleteItemUses.className = 'vwarn';
    deleteItemButton.disabled = missing;
  }
}
function showDeleteItem() {
  deleteItemBox.hidden = !(editingEntry && !editingEntry.isNew);
  if (deleteItemBox.hidden) { ++deleteUsesLoad; deleteItemReason.value = ''; deleteItemUses.textContent = ''; return; }
  refreshDeleteUses();
}
deleteItemButton.onclick = async () => {
  if (!editingEntry || editingEntry.isNew) return;
  const target = editingEntry;
  const entry = adminCatalog.find(c => c.id === target.id);
  const name = entry ? entry.item_name : 'this item';
  const code = state.code;
  deleteItemButton.disabled = true;
  try {
    // A fresh look right before deleting: something may have changed since the form was opened.
    const d = describeUses(await rpc(code, 'catalog_item_uses', { p_item_id: target.id }));
    if (code !== state.code) return;
    if (d.blockers.length) {
      $('status').textContent = `Cannot delete ${name} yet: ${d.blockers.join('; ')}.`;
      refreshDeleteUses();
      return;
    }
    const question = `Delete "${name}" from the Item list?` +
      (d.removes.length ? ` This also removes: ${d.removes.join('; ')}.` : '') +
      (d.keeps.length ? ` Kept as history: ${d.keeps.join('; ')}.` : '') + ' This cannot be undone.';
    if (!await askConfirm(question)) { deleteItemButton.disabled = false; return; }
    const done = await rpc(code, 'delete_catalog_item', {
      p_item_id: target.id, p_version: target.version || '', p_reason: deleteItemReason.value, p_cascade: true });
    if (code !== state.code) return;
    if (editingEntry === target) resetCatalogForm();
    const r = (done && done.removed) || {};
    const gone = [r.shop_listings && countText(r.shop_listings, 'shop listing', 'shop listings'),
      r.mission_lines && countText(r.mission_lines, 'mission line', 'mission lines'),
      r.missions_deleted && countText(r.missions_deleted, 'empty mission', 'empty missions'),
      r.vault_rows && countText(r.vault_rows, 'vault row', 'vault rows')].filter(Boolean);
    $('status').textContent = `Item deleted: ${name}` + (gone.length ? ` (and ${gone.join(', ')}).` : '.');
    renderAdmin();
  } catch (err) {
    if (code === state.code) {
      $('status').textContent = /could not find the function/i.test(err.message)
        ? 'Run 20_delete_item.sql in Supabase to delete items.' : 'Not deleted: ' + err.message;
      refreshDeleteUses();
    }
  }
};
function resetCatalogForm() {
  editingEntry = null;
  $('catalog-form').reset();
  $('catalog-title').textContent = 'Add item to the list';
  document.querySelectorAll('#admin-catalog-list .vrow.editing').forEach(n => n.classList.remove('editing'));
  showMinHint(null);
  showDeleteItem();
}
function catalogData(form) {
  const f = form.elements;
  return {
    item_name: f.item_name.value, category: f.category.value, unit: f.unit.value,
    image_url: f.image_url.value, akp_price: f.akp_price.value, active: f.active.checked, buying: f.active.checked && f.buying.checked,
  };
}
function editEntry(entry) {
  editingEntry = { id: entry.id, version: entry.version };
  const f = $('catalog-form').elements;
  f.akp_price.value = entry.akp_price === null ? '' : entry.akp_price;
  auecInput.value = catalogAuec.has(String(entry.id)) ? catalogAuec.get(String(entry.id)) : '';
  groupSelect.value = catalogGroups.get(String(entry.id)) || 'wikelo';
  minInput.value = catalogMin.has(String(entry.id)) ? catalogMin.get(String(entry.id)).min_stock : '';
  qualityInput.value = catalogQuality.has(String(entry.id)) ? catalogQuality.get(String(entry.id)) : '';
  showMinHint(entry.id);
  ['item_name', 'category', 'unit', 'image_url'].forEach(k => { f[k].value = entry[k]; });
  f.active.checked = entry.active;
  f.buying.checked = entry.buying;
  f.buying.disabled = !entry.active;
  $('catalog-title').textContent = 'Edit item: ' + entry.item_name;
  showDeleteItem();
  showCatalog(); // highlight the row being edited
  $('catalog-form').scrollIntoView({ block: 'start' });
  f.item_name.focus();
}
async function toggleBuying(entry, button) {
  button.disabled = true;
  const code = state.code;
  const { id, version, ...item } = entry;
  item.buying = !entry.buying;
  $('status').textContent = 'Saving…';
  try {
    await api.saveCatalogItem({ code, item, item_id: id, version, is_new: false });
    if (code !== state.code) return;
    // The open form would now hold an outdated copy of this item.
    if (editingEntry && editingEntry.id === id) resetCatalogForm();
    $('status').textContent = 'Item saved.';
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
    button.disabled = false;
  }
}
async function setItemPriority(entry, level, button) {
  button.disabled = true;
  const code = state.code;
  $('status').textContent = 'Saving…';
  try {
    await api.setPriorityLevel(code, entry.id, level);
    if (code !== state.code) return;
    // The open form would now hold an outdated copy of this item.
    if (editingEntry && editingEntry.id === entry.id) resetCatalogForm();
    $('status').textContent = `Priority P${level} saved.`;
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
    button.disabled = false;
  }
}
async function togglePriority(entry, button) {
  button.disabled = true;
  const code = state.code;
  $('status').textContent = 'Saving…';
  try {
    await api.setPriority(code, entry.id, !entry.priority);
    if (code !== state.code) return;
    $('status').textContent = entry.priority ? 'Priority removed.' : 'Priority set.';
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
    button.disabled = false;
  }
}
// One line of the Item list: Item · Unit · Sell price · Status · actions.
function catalogRow(entry) {
  const row = el('div', undefined, 'vrow' + (editingEntry && editingEntry.id === entry.id ? ' editing' : ''));
  const name = el('div', undefined, 'vcell');
  name.append(el('strong', entry.item_name));
  if (catalogGroups.has(String(entry.id))) name.append(el('small', GROUP_NAMES[catalogGroups.get(String(entry.id))] || '', 'muted'));
  const minInfo = catalogMin.get(String(entry.id));
  if (minInfo) {
    const text = { out: `Out of stock · min ${amount(minInfo.min_stock)} (priority)`, low: `Restock ${amount(minInfo.stock)} / ${amount(minInfo.min_stock)}`,
      ok: `Min ${amount(minInfo.min_stock)} · ${amount(minInfo.stock)} in vault`, paused: `Min ${amount(minInfo.min_stock)} (paused)` }[minInfo.state];
    name.append(el('small', text, minInfo.state === 'out' ? 'vwarn' : 'muted'));
  }
  if (catalogQuality.has(String(entry.id))) name.append(el('small', 'Quality ' + qualityText(catalogQuality.get(String(entry.id))), 'muted'));
  name.title = entry.item_name;
  const per = entry.unit === 'SCU' ? 'SCU' : 'unit';
  const auec = catalogAuec.get(String(entry.id));
  // No AKP price: the aUEC price takes its place. "Without price" only when there is neither.
  const noAkp = entry.akp_price === null;
  const sells = el('div', undefined, 'vcell vnum ' + (noAkp && !auec ? 'vwarn' : 'akp'));
  sells.append(el('span', 'Price: ', 'vlab'), document.createTextNode(
    !noAkp ? `${amount(entry.akp_price)} AKP` : auec ? `${formatNumber(auec)} aUEC` : 'Without price'));
  if (auec && !noAkp) sells.append(el('small', `${formatNumber(auec)} aUEC`, 'auec'));
  sells.append(el('small', 'per ' + per));
  sells.title = (noAkp && !auec ? 'Without price: cannot be added to the vault'
    : noAkp ? `${formatNumber(auec)} aUEC per ${per}: paid in aUEC, no AKP`
    : `${amount(entry.akp_price)} AKP per ${per}`) + (auec && !noAkp ? ` · ${formatNumber(auec)} aUEC per ${per}` : '');
  const status = el('div', !entry.active ? 'Disabled' : entry.buying ? 'Buying now' : 'Not buying',
    'vcell ' + (!entry.active ? 'status-rejected' : entry.buying ? 'status-approved' : 'muted'));
  const toggle = el('button', entry.buying ? 'Stop buying' : 'Start buying', entry.buying ? '' : 'primary');
  toggle.type = 'button';
  toggle.onclick = () => toggleBuying(entry, toggle);
  let star;
  if (prioReady) {
    // P1 (urgent) .. P3 (normal): the button shows the level; a click opens the three choices.
    const level = itemLevel(entry);
    star = el('button', undefined, 'prio-btn');
    star.type = 'button';
    star.dataset.prioAnchor = '1';
    star.append(prioStar(level, 18), el('span', String(level)));
    star.title = `Priority P${level}: ${PRIO_NAMES[level]}. Click to change it`;
    star.setAttribute('aria-label', `Priority of ${entry.item_name}: P${level}, ${PRIO_NAMES[level]}. Change it`);
    star.setAttribute('aria-haspopup', 'menu');
    star.setAttribute('aria-expanded', 'false');
    star.onclick = () => openPrioMenu(star, level, n => setItemPriority(entry, n, star));
  } else {
    star = el('button', entry.priority ? '★' : '☆', entry.priority ? 'priority-on' : '');
    star.type = 'button';
    star.title = entry.priority ? 'Priority (click to remove)' : 'Set priority';
    star.setAttribute('aria-label', (entry.priority ? 'Remove priority from ' : 'Set priority for ') + entry.item_name);
    star.setAttribute('aria-pressed', String(!!entry.priority));
    star.onclick = () => togglePriority(entry, star);
  }
  const edit = el('button', 'Edit');
  edit.type = 'button';
  edit.setAttribute('aria-label', 'Edit ' + entry.item_name);
  edit.onclick = () => editEntry(entry);
  // Buttons that do not apply keep their place, so every row stays aligned.
  if (!entry.active) { toggle.style.visibility = 'hidden'; toggle.disabled = true; }
  if (!entry.buying) { star.style.visibility = 'hidden'; star.disabled = true; }
  const actions = el('div', undefined, 'vacts');
  actions.append(toggle, star, edit);
  row.append(name, sells, status, actions);
  return row;
}
// Admin > Item list: one group per category, two columns when there is room.
function showCatalog() {
  if (!adminCatalog.length) return;
  const term = $('catalog-search').value.trim().toLowerCase();
  const filter = $('catalog-filter').value;
  const matches = {
    all: () => true, buying: c => c.buying, priority: c => itemLevel(c) < 3,
    'not-buying': c => c.active && !c.buying, disabled: c => !c.active,
  }[filter] || (() => true);
  const filtering = !!term || filter !== 'all';
  const shown = adminCatalog
    .filter(c => matches(c) && `${c.item_name} ${c.category}`.toLowerCase().includes(term))
    .sort((a, b) => a.category.localeCompare(b.category) || a.item_name.localeCompare(b.item_name));
  if (!shown.length) { $('admin-catalog-list').replaceChildren(el('p', 'No items match', 'muted')); return; }
  const categories = new Map();
  shown.forEach(c => {
    const key = c.category || 'Other';
    if (!categories.has(key)) categories.set(key, []);
    categories.get(key).push(c);
  });
  $('admin-catalog-list').replaceChildren(...[...categories].map(([category, items]) => {
    const all = adminCatalog.filter(c => (c.category || 'Other') === category);
    const buying = all.filter(c => c.buying).length;
    const noPrice = all.filter(c => c.active && c.akp_price === null && !catalogAuec.has(String(c.id))).length;
    const list = el('div', undefined, 'vrows catalog');
    list.append(listHeader(['Item', 'Price', 'Status', ''], [1]), ...items.map(catalogRow));
    const key = 'cat:' + category;
    const group = vaultGroup(category, `${plural(all.length, 'item', 'items')} · ${buying} buying`, '',
      filtering && items.length !== all.length ? `${items.length} of ${all.length} shown` : '',
      noPrice ? noPrice + ' without price' : '', !catalogClosed.has(key), () => {
        if (catalogClosed.has(key)) catalogClosed.delete(key); else catalogClosed.add(key);
        toggleGroup(group, !catalogClosed.has(key));
      }, list);
    return group;
  }));
}
// ---------- Import items from a spreadsheet (needs 24_item_quality.sql) ----------
// The admin pastes the cells of Excel or Google Sheets (or chooses a .csv file). Nothing is saved until the check has
// no problems and the admin confirms. An item is found by its name; empty cells never change an item.
const IMPORT_MAX_ROWS = 500;
const IMPORT_COLUMNS = {
  name: ['name', 'item', 'itemname'],
  category: ['category', 'type', 'section'],
  unit: ['unit', 'units'],
  akp_price: ['akp', 'akpprice', 'price', 'azkzpoints', 'points', 'akpvalue', 'value', 'sellprice'],
  quality_min: ['quality', 'q', 'qualitymin', 'minquality', 'minimumquality'],
  vault_group: ['group', 'vaultgroup', 'vault'],
};
const IMPORT_GROUPS = {
  operation: ['operation', 'operationassets', 'operationasset'],
  wikelo: ['wikelo', 'wikeloitems', 'wikeloitem', 'wikelorecipeparts', 'recipeparts'],
  crafted: ['crafted', 'craftedassets', 'craftedasset', 'crafteditems', 'crafteditem'],
  ores_gems: ['oresgems', 'ores', 'gems', 'oregem', 'oresgem'],
};
const normKey = text => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Splits text into rows of cells: quotes may hold the separator and line breaks; the separator is a tab, a semicolon or a comma.
function splitSheet(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const first = clean.split('\n').find(line => line.trim()) || '';
  const count = ch => first.split(ch).length - 1;
  const sep = count('\t') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows.filter(r => r.some(c => String(c).trim()));
}
// "5,220" and "$75,000" are 5220 and 75000; "10,5" is 10.5. Returns null when it is not a number.
function parseSheetNumber(text) {
  let t = String(text).trim().replace(/^\$/, '').replace(/\s*(akp|auec)$/i, '').replace(/\s/g, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? t : null;
}
// "700-1000Q", "700+", "700" -> the minimum. The maximum is always 1000, so another maximum is only a warning.
function parseSheetQuality(text) {
  const m = /^(\d{1,4})\s*(?:[-–]\s*(\d{1,4}))?\s*\+?\s*q?$/i.exec(String(text).trim());
  if (!m) return null;
  return { min: m[1], warn: m[2] && Number(m[2]) !== QUALITY_MAX ? `the maximum ${m[2]} is ignored: it is always ${QUALITY_MAX}` : '' };
}
// Turns the pasted text into the rows to send, and the problems found while reading it.
function parseSheet(text) {
  const table = splitSheet(text);
  const problems = [];
  if (!table.length) return { rows: [], problems: ['Paste the cells of the spreadsheet first, with the header row.'], notes: [] };
  const header = table[0].map(normKey);
  const index = {};
  Object.entries(IMPORT_COLUMNS).forEach(([field, names]) => { index[field] = header.findIndex(h => names.includes(h)); });
  if (index.name < 0) {
    return { rows: [], problems: ['The first row must be the header, with at least a "Name" column. Columns: Name, Category, Unit, AKP price, Quality, Group.'], notes: [] };
  }
  const known = new Set(Object.values(index).filter(i => i >= 0));
  const ignored = table[0].filter((h, i) => !known.has(i) && String(h).trim());
  const notes = ignored.length ? [`Ignored columns: ${ignored.join(', ')}.`] : [];
  const rows = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2; // the row number in the spreadsheet
    const get = field => (index[field] >= 0 ? String(cells[index[field]] === undefined ? '' : cells[index[field]]).trim() : '');
    const row = { name: get('name'), category: get('category'), unit: '', akp_price: '', quality_min: '', vault_group: '' };
    const fail = why => problems.push(`Row ${line} (${row.name || 'no name'}): ${why}`);
    const unit = get('unit');
    if (unit) {
      const u = normKey(unit);
      if (u === 'scu') row.unit = 'SCU';
      else if (['unit', 'units', 'u'].includes(u)) row.unit = 'units';
      else fail(`the unit "${unit}" must be units or SCU.`);
    }
    const price = get('akp_price');
    if (price) {
      const n = parseSheetNumber(price);
      if (n === null) fail(`the AKP price "${price}" is not a number.`);
      else if (Number(n) <= 0 || Number(n) > 1000000 || /\.\d{3,}/.test(n)) fail(`the AKP price "${price}" must be greater than 0 and up to 1,000,000, with up to 2 decimals.`);
      else row.akp_price = n;
    }
    const quality = get('quality_min');
    if (quality) {
      const q = parseSheetQuality(quality);
      if (!q) fail(`the quality "${quality}" is not valid. Use 700-1000Q or 700.`);
      else if (Number(q.min) < 1 || Number(q.min) > QUALITY_MAX) fail(`the quality "${quality}" must be from 1 to ${QUALITY_MAX}.`);
      else { row.quality_min = q.min; if (q.warn) notes.push(`Row ${line} (${row.name}): ${q.warn}.`); }
    }
    const group = get('vault_group');
    if (group) {
      const key = normKey(group);
      const found = Object.entries(IMPORT_GROUPS).find(([, names]) => names.includes(key));
      if (found) row.vault_group = found[0];
      else fail(`the group "${group}" is not one of Operation Assets, Wikelo Items, Crafted Assets or Ores / Gems.`);
    }
    if (!row.name) fail('the name is empty.');
    rows.push(row);
  });
  if (!rows.length) problems.push('There are no items below the header row.');
  if (rows.length > IMPORT_MAX_ROWS) problems.push(`The sheet has ${rows.length} items: import up to ${IMPORT_MAX_ROWS} at a time. Split it.`);
  return { rows, problems, notes };
}
const importBox = el('details', undefined, 'import-box');
const importText = el('textarea');
Object.assign(importText, { rows: 7, placeholder: 'Name\tCategory\tUnit\tAKP price\tQuality\tGroup\nVendetta HMG\tAzKz Crafted FPS Weapons\tunits\t169\t800-1000Q\tCrafted Items' });
importText.setAttribute('aria-label', 'Spreadsheet cells');
importText.spellcheck = false;
const importFile = el('input');
Object.assign(importFile, { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain' });
importFile.setAttribute('aria-label', 'Choose a .csv file');
const importCheck = el('button', 'Check', 'primary');
importCheck.type = 'button';
const importGo = el('button', 'Import');
importGo.type = 'button';
importGo.disabled = true;
const importTemplate = el('button', 'Download template');
importTemplate.type = 'button';
const importClear = el('button', 'Clear');
importClear.type = 'button';
const importResult = el('div', undefined, 'import-result');
importResult.setAttribute('aria-live', 'polite');
let importChecked = null; // { text, rows } of the last check without problems
importBox.append(el('summary', 'Import items from a spreadsheet'));
(() => {
  const body = el('div', undefined, 'import-body');
  body.append(
    el('p', 'Copy the cells from Excel or Google Sheets, header row included, and paste them here, or choose a .csv file. ' +
      'Columns: Name, Category, Unit, AKP price, Quality, Group. Only the Name is always needed; a new item also needs a Category. ' +
      'An item is found by its name: a new name is added and an existing one is updated with what the sheet has. ' +
      'An empty cell never changes an item, and nothing is ever deleted.', 'muted'),
    el('p', `Quality can be written 700-${QUALITY_MAX}Q or 700. Group can be Operation Assets, Wikelo Items, Crafted Assets or Ores / Gems; ` +
      'without a group, an item with a quality goes to Crafted Assets and the rest to Wikelo Items. Up to ' + IMPORT_MAX_ROWS + ' items at a time.', 'muted'));
  const tools = el('div', undefined, 'toolbar');
  tools.append(importFile, importTemplate);
  const actions = el('div', undefined, 'toolbar');
  actions.append(importCheck, importGo, importClear);
  body.append(tools, importText, actions, importResult);
  importBox.append(body);
})();
(() => {
  const panel = $('admin_items-panel');
  if (panel) panel.prepend(importBox);
})();
function importReset(keepText) {
  importChecked = null;
  importGo.disabled = true;
  importGo.textContent = 'Import';
  importResult.replaceChildren();
  if (!keepText) { importText.value = ''; importFile.value = ''; }
}
function importLine(text, cls) { return el('li', text, cls); }
async function importRun(apply) {
  const text = importText.value;
  const parsed = parseSheet(text);
  if (parsed.problems.length) {
    importChecked = null;
    importGo.disabled = true;
    const list = el('ul');
    parsed.problems.slice(0, 30).forEach(p => list.append(importLine(p, 'vwarn')));
    if (parsed.problems.length > 30) list.append(importLine(`… and ${parsed.problems.length - 30} more problems.`, 'muted'));
    importResult.replaceChildren(el('p', `${parsed.problems.length === 1 ? '1 problem' : parsed.problems.length + ' problems'} in the sheet. Fix them and check again.`, 'vwarn'), list);
    return;
  }
  const code = state.code;
  importCheck.disabled = importGo.disabled = true;
  importResult.replaceChildren(el('p', apply ? 'Importing…' : 'Checking…', 'muted'));
  try {
    const result = await rpc(code, 'import_catalog_items', { p_rows: parsed.rows, p_apply: !!apply });
    if (code !== state.code) return;
    if (apply) {
      importReset(false);
      $('status').textContent = `Items imported: ${countText(result.new, 'new item', 'new items')}, ${countText(result.updated, 'updated', 'updated')}` +
        (result.unchanged ? `, ${result.unchanged} unchanged.` : '.');
      renderAdmin();
      return;
    }
    drawImportCheck(result, parsed, text);
  } catch (err) {
    if (code !== state.code) return;
    importChecked = null;
    importResult.replaceChildren(el('p', /could not find the function/i.test(err.message)
      ? 'Run 24_item_quality.sql in Supabase to import items.' : (apply ? 'Not imported: ' : 'Could not check: ') + err.message, 'vwarn'));
  } finally {
    importCheck.disabled = false;
    if (!importChecked) importGo.disabled = true;
  }
}
// The answer of the check: what would happen, row by row (problems first).
function drawImportCheck(result, parsed, text) {
  const rows = result.rows || [];
  const errors = rows.filter(r => r.status === 'error');
  const news = rows.filter(r => r.status === 'new');
  const updates = rows.filter(r => r.status === 'update');
  const same = rows.filter(r => r.status === 'same');
  const head = el('p', `${countText(news.length, 'new item', 'new items')} · ${countText(updates.length, 'to update', 'to update')} · ${same.length} unchanged` +
    (errors.length ? ` · ${countText(errors.length, 'row with a problem', 'rows with problems')}` : ''), errors.length ? 'vwarn' : 'akp');
  const list = el('ul', undefined, 'import-list');
  errors.slice(0, 80).forEach(r => list.append(importLine(`Row ${r.row + 1} (${r.name || 'no name'}): ${r.message}`, 'vwarn')));
  const detail = (r, label) => importLine(`${label} ${r.name}` + (r.changes && r.changes.length ? ` · ${r.changes.join(' · ')}` : '') +
    (r.notes && r.notes.length ? ` · ${r.notes.join(' · ')}` : ''), r.notes && r.notes.length ? 'import-note' : '');
  updates.slice(0, 60).forEach(r => list.append(detail(r, 'Update:')));
  news.slice(0, 60).forEach(r => list.append(detail(r, 'New:')));
  same.filter(r => r.notes && r.notes.length).slice(0, 20).forEach(r => list.append(detail(r, 'Unchanged:')));
  const shown = Math.min(errors.length, 80) + Math.min(updates.length, 60) + Math.min(news.length, 60);
  const hidden = errors.length + updates.length + news.length - shown;
  if (hidden > 0) list.append(importLine(`… and ${hidden} more.`, 'muted'));
  const notes = (parsed.notes || []).slice(0, 10).map(n => el('p', n, 'muted'));
  importResult.replaceChildren(head, ...(list.children.length ? [list] : []), ...notes,
    ...(errors.length ? [el('p', 'Nothing is imported while a row has a problem. Fix the sheet and check again.', 'muted')]
      : !news.length && !updates.length ? [el('p', 'There is nothing to change.', 'muted')] : []));
  if (!errors.length && (news.length || updates.length)) {
    importChecked = { text, rows: parsed.rows, news: news.length, updates: updates.length };
    importGo.disabled = false;
    importGo.textContent = `Import ${news.length + updates.length} items`;
  } else {
    importChecked = null;
    importGo.disabled = true;
  }
}
importCheck.onclick = () => importRun(false);
importGo.onclick = async () => {
  if (!importChecked || importChecked.text !== importText.value) {
    importGo.disabled = true;
    importResult.replaceChildren(el('p', 'The text changed after the check. Check it again.', 'vwarn'));
    return;
  }
  if (!await askConfirm(`Import ${countText(importChecked.news, 'new item', 'new items')} and update ${countText(importChecked.updates, 'item', 'items')}? ` +
    'Items are never deleted. Every import is written in the Change log.')) return;
  importRun(true);
};
importClear.onclick = () => importReset(false);
// Editing the text makes the last check useless.
importText.addEventListener('input', () => { if (importChecked && importChecked.text !== importText.value) importReset(true); });
importFile.addEventListener('change', async () => {
  const file = importFile.files && importFile.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { importResult.replaceChildren(el('p', 'That file is too large. Use a .csv of up to 2 MB.', 'vwarn')); return; }
  importText.value = await file.text();
  importReset(true);
  importRun(false);
});
importTemplate.onclick = () => {
  const csv = '\uFEFFName,Category,Unit,AKP price,Quality,Group\r\n' +
    'Vendetta HMG,AzKz Crafted FPS Weapons,units,169,800-1000Q,Crafted Items\r\n' +
    'QuadraCell MX / JS-500,AzKz Crafted Ship Components,units,"5,220",700-1000Q,Crafted Items\r\n' +
    'Ace Interceptor Helmet,Mercenary Patrol (All Systems),units,200,,Wikelo Items\r\n';
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = 'item-list-template.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
};
(() => {
  const css = document.createElement('style');
  css.textContent =
    '.qchip{justify-self:start;display:inline-block;margin:2px 0;padding:0 9px;border:1px solid var(--akp);border-radius:999px;color:var(--akp);font-size:.76rem;font-weight:700;font-variant-numeric:tabular-nums}' +
    '.listing .qline{color:var(--akp);font-weight:700}' +
    '.import-box{margin:0 0 14px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}' +
    '.import-box>summary{cursor:pointer;padding:12px 14px;font-weight:700;list-style:none;display:flex;gap:8px;align-items:center}' +
    '.import-box>summary::-webkit-details-marker{display:none}.import-box>summary::before{content:"›";color:var(--muted);transition:transform .15s}' +
    '.import-box[open]>summary::before{transform:rotate(90deg)}' +
    '.import-body{padding:0 14px 14px;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}.import-body p{margin:0}' +
    '.import-body textarea{width:100%;min-height:9rem;font:.85rem/1.4 Consolas,ui-monospace,monospace;white-space:pre;overflow:auto}' +
    '.import-body .toolbar{margin:0}.import-body input[type=file]{flex:1 1 220px;min-width:0}' +
    '.import-list{margin:6px 0 0;padding:0;list-style:none;max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:12px}' +
    '.import-list li{padding:6px 10px;border-top:1px solid var(--line);font-size:.88rem;overflow-wrap:anywhere}.import-list li:first-child{border-top:0}' +
    '.import-list li.import-note{color:#f0b323}.import-result ul:not(.import-list){margin:6px 0 0;padding-left:18px;font-size:.88rem}';
  document.head.append(css);
})();
// Loads the item list for both the inventory selector and the Item list tab.
async function loadAdminCatalog(code) {
  const entries = await api.getAdminCatalog(code);
  if (code !== state.code) return null;
  adminCatalog = entries;
  $('category-options').replaceChildren(
    ...[...new Set(entries.map(c => c.category))].sort().map(name => new Option(name)));
  fillInventorySelect($('inventory-form').elements.catalog_item_id.value);
  return entries;
}
async function renderCatalog(code) {
  const box = $('admin-catalog-list');
  if (!box.children.length) box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const prices = Promise.all([loadAuecPrices(code), loadVaultGroups(code), loadRestock(code), loadQualities(code), loadPriorityLevels(code)]);
    if (!await loadAdminCatalog(code)) return;
    await prices;
    if (code !== state.code) return;
    if (adminCatalog.length) showCatalog();
    else box.replaceChildren(el('p', 'Nothing here yet', 'muted'));
  } catch (err) {
    if (code === state.code) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
$('catalog-search').oninput = showCatalog;
$('catalog-filter').onchange = showCatalog;
$('catalog-new').onclick = resetCatalogForm;
$('catalog-form').elements.active.onchange = e => {
  const buying = e.target.form.elements.buying;
  buying.disabled = !e.target.checked;
  if (buying.disabled) buying.checked = false;
};
$('catalog-form').addEventListener('reset', e => { e.target.elements.buying.disabled = false; });
$('catalog-form').addEventListener('submit', async e => {
  e.preventDefault();
  const item = catalogData(e.target);
  const auecText = auecInput.value.trim();
  if (auecText && !/^[1-9][0-9]{0,11}$/.test(auecText)) {
    $('status').textContent = 'The aUEC price must be a whole number greater than 0, or empty.';
    auecInput.focus();
    return;
  }
  const qualityText_ = qualityInput.value.trim();
  if (qualityText_ && !(/^[0-9]{1,4}$/.test(qualityText_) && Number(qualityText_) >= 1 && Number(qualityText_) <= QUALITY_MAX)) {
    $('status').textContent = `The quality must be a whole number from 1 to ${QUALITY_MAX}, or empty.`;
    qualityInput.focus();
    return;
  }
  const minText = minInput.value.trim();
  if (minText && !(/^[0-9]{1,7}(\.[0-9]{1,2})?$/.test(minText) && Number(minText) > 0 && Number(minText) <= 1000000)) {
    $('status').textContent = 'The minimum stock must be a number between 0.01 and 1,000,000, or empty.';
    minInput.focus();
    return;
  }
  if (!editingEntry) editingEntry = { id: crypto.randomUUID(), isNew: true };
  const target = editingEntry;
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Saving…';
  const code = state.code;
  try {
    await api.saveCatalogItem({ code, item, item_id: target.id, version: target.version, is_new: !!target.isNew });
    if (code !== state.code) return;
    // The aUEC price is saved next, only when it changed.
    const before = catalogAuec.has(String(target.id)) ? String(catalogAuec.get(String(target.id))) : '';
    let note = '';
    if (auecText !== before) {
      if (!auecReady && !before) {
        note = ' The aUEC price was not saved: run 15_item_auec_price.sql in Supabase.';
      } else {
        try {
          await rpc(code, 'set_item_auec_price', { p_item_id: target.id, p_price: auecText });
        } catch (err) {
          note = ' The aUEC price was not saved: ' + err.message;
        }
      }
    }
    // The vault group is saved next, only when it changed (a new item starts in Wikelo Items).
    const groupBefore = catalogGroups.get(String(target.id)) || 'wikelo';
    if (groupSelect.value !== groupBefore) {
      if (!groupsReady) {
        note += ' The vault group was not saved: run 19_vault_groups.sql in Supabase.';
      } else {
        try {
          await rpc(code, 'set_item_vault_group', { p_item_id: target.id, p_group: groupSelect.value });
        } catch (err) {
          note += ' The vault group was not saved: ' + err.message;
        }
      }
    }
    // The minimum stock is saved last (it needs the price that was just saved), only when it changed.
    const minBefore = catalogMin.has(String(target.id)) ? String(Number(catalogMin.get(String(target.id)).min_stock)) : '';
    const minNow = minText === '' ? '' : String(Number(minText));
    if (minNow !== minBefore) {
      if (!minReady && minText) {
        note += ' The minimum stock was not saved: run 21_restock_missions.sql in Supabase.';
      } else if (minReady || minText) {
        try {
          await rpc(code, 'set_item_min_stock', { p_item_id: target.id, p_min: minText === '' ? null : Number(minText) });
        } catch (err) {
          note += ' The minimum stock was not saved: ' + err.message;
        }
      }
    }
    // The quality is saved too, only when it changed.
    const qualityBefore = catalogQuality.has(String(target.id)) ? String(catalogQuality.get(String(target.id))) : '';
    if (qualityText_ !== qualityBefore) {
      if (!qualityReady && qualityText_) {
        note += ' The quality was not saved: run 24_item_quality.sql in Supabase.';
      } else if (qualityReady || qualityText_) {
        try {
          await rpc(code, 'set_item_quality', { p_item_id: target.id, p_min: qualityText_ === '' ? null : Number(qualityText_) });
        } catch (err) {
          note += ' The quality was not saved: ' + err.message;
        }
      }
    }
    if (code !== state.code) return;
    if (editingEntry === target) resetCatalogForm();
    $('status').textContent = 'Item saved.' + note;
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
function renderAdmin() {
  const code = state.code;
  if (state.tab === 'admin_inventory') {
    renderVaultAdmin(code);
    loadHolderOptions(code);
    loadCleanups(code);
    loadAdminCatalog(code).then(() => showCleanup()).catch(err => {
      if (code === state.code) $('status').textContent = err.message;
    });
  }
  if (state.tab === 'admin_items') renderCatalog(code);
  if (state.tab === 'admin_akp') { renderGrant(code); renderConversionsAdmin(code); }
  if (state.tab === 'admin_listings') fill('admin-listings-list', () => api.getAdminPosts(code), adminPostCard);
  if (state.tab === 'admin_events') {
    fill('admin-events-list', () => api.getAdminEvents(code), adminEventCard);
    loadEventImages(code);
  }
  if (state.tab === 'admin_missions') {
    fill('admin-missions-list', () => loadAdminMissions(code), adminMissionCard);
    loadMissionItems(code);
    renderRestockBox(code);
  }
  if (state.tab === 'admin_requests') {
    fill('admin-requests-list', () => api.getAdminRequests(code), adminRequestCard);
    renderReceived(code);
  }
  if (state.tab === 'admin_members') {
    fill('members-list', () => api.getMembers(code),
      m => card(el('h3', m.handle), el('p', [m.rank, m.division].filter(Boolean).join(' · '), 'muted'), rsiLink(m.handle)));
  }
  if (state.tab === 'admin_logs') renderLogs();
  if (state.tab === 'admin_log') renderLog(code);
  if (state.tab === 'admin_database') renderDatabase();
  if (state.tab === 'admin_deliveries') renderDeliveries(code);
  if (state.tab === 'admin_auec') renderAuecPayouts(code);
  if (state.tab === 'admin_akp') renderFeatureSwitches(code);
}
$('inventory-new').onclick = resetInventoryForm;
$('inventory-form').elements.catalog_item_id.onchange = showInventoryItem;
$('inventory-form').addEventListener('submit', async e => {
  e.preventDefault();
  const item = Object.fromEntries(new FormData(e.target));
  // The holder travels apart from the row fields.
  const holderId = item.holder_id;
  delete item.holder_id;
  if (!holderId) { $('status').textContent = 'Choose who holds this stock.'; return; }
  // A new item keeps the same reference if the request has to be retried.
  if (!editing) editing = { id: crypto.randomUUID(), isNew: true };
  const target = editing;
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Saving…';
  const code = state.code;
  try {
    const result = await rpc(code, 'save_inventory_held', {
      p_item: item, p_item_id: target.id, p_version: target.version || '',
      p_is_new: !!target.isNew, p_holder_id: holderId,
    });
    if (code !== state.code) return;
    if (editing === target) resetInventoryForm();
    if (item.catalog_item_id) vaultOpen.add(String(item.catalog_item_id)); // keep the saved item open
    // Rows of the same item, holder and location are merged into the saved one by the server.
    const merged = (result && result.merged) || 0;
    $('status').textContent = merged
      ? `Item saved. Merged with ${merged} other ${merged === 1 ? 'row' : 'rows'} of the same holder and location.`
      : 'Item saved.';
    render();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
// ---------- Notifications ----------
let shownNotifications = [];
let notificationLoad = 0;
async function markRead(ids) {
  const code = state.code;
  if (!ids.length) return;
  try {
    await api.markRead(code, ids);
    if (code === state.code) await refreshUser();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
function notificationItem(n) {
  const item = el('button', undefined, n.is_read ? 'notification' : 'notification unread');
  item.type = 'button';
  item.append(el('span', n.message), el('small',
    new Date(n.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) +
    (n.is_read ? '' : ' · New'), 'muted'));
  item.onclick = async e => {
    e.stopPropagation();
    // The page changes first; marking as read happens afterwards.
    const target = n.target_tab === 'missions' ? ['missions', null]
      : n.target_tab === 'review' && state.user && (state.user.can_review || state.user.is_admin) ? ['shop', 'review']
      : ['sell', 'wallet', 'requests'].includes(n.target_tab) ? ['home', null]
        : SECTIONS[n.target_tab] ? ['shop', n.target_tab] : null;
    if (target) {
      state.view = target[0];
      if (target[1]) state.tab = target[1];
      $('status').textContent = '';
      render();
    }
    if (!n.is_read) await markRead([n.id]);
  };
  return item;
}
async function loadNotifications() {
  const code = state.code;
  const id = ++notificationLoad;
  const box = $('notification-list');
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  $('notification-read').hidden = true;
  try {
    const list = await api.getNotifications(code);
    if (id !== notificationLoad || code !== state.code) return;
    shownNotifications = list;
    box.replaceChildren(...(list.length ? list.map(notificationItem) : [el('p', 'No notifications yet', 'muted')]));
    $('notification-read').hidden = !list.some(n => !n.is_read);
  } catch (err) {
    if (id === notificationLoad && code === state.code) {
      box.replaceChildren(el('p', 'Could not load: ' + err.message));
    }
  }
}
$('bell').onclick = () => {
  const open = $('notification-panel').hidden;
  closeMenus();
  $('notification-panel').hidden = !open;
  $('bell').setAttribute('aria-expanded', open);
  if (open) { refreshUser(); loadNotifications(); }
};
// Refresh also reloads the screen data counters.
$('notification-refresh').onclick = () => { refreshUser(); loadNotifications(); };
$('notification-read').onclick = async () => {
  $('notification-read').disabled = true;
  // Only what is on screen, so newer notifications stay unread.
  await markRead(shownNotifications.filter(n => !n.is_read).map(n => n.id));
  $('notification-read').disabled = false;
  if (!$('notification-panel').hidden) loadNotifications();
};
function closeMenus() {
  closeBrandMenu();
  $('notification-panel').hidden = true;
  $('bell').setAttribute('aria-expanded', 'false');
  $('nav').classList.remove('open');
  $('menu-toggle').setAttribute('aria-expanded', 'false');
}
// Loads the item or service list that matches the type selector.
async function loadCatalog() {
  const form = $('post-form');
  const type = form.elements.type.value;
  const select = form.elements.catalog_id;
  const id = ++catalogId;
  $('catalog-label').textContent = type === 'item' ? 'Item name' : 'Service';
  catalog = [];
  select.replaceChildren(new Option('Loading…', ''));
  updatePreview();
  try {
    const entries = await (type === 'item' ? api.getItemCatalog() : api.getServiceCatalog());
    if (id !== catalogId) return;
    catalog = entries;
    select.replaceChildren(new Option('Choose an option', ''),
      ...entries.map(c => new Option(`${c.name} (${c.category})`, c.id)));
  } catch (err) {
    if (id !== catalogId) return;
    select.replaceChildren(new Option('Could not load', ''));
    $('status').textContent = err.message;
  }
}
// ---------- Home page ----------
const orgLink = (url, text, className) => {
  if (!/^https:\/\/\S+$/i.test(url || '')) return null;
  const a = el('a', text, 'btn' + (className ? ' ' + className : ''));
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
};
const amount = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
function timeLeft(value) {
  const hours = (new Date(value) - Date.now()) / 3600000;
  if (hours < 1) return 'less than 1 hour';
  if (hours < 48) return Math.floor(hours) + (hours < 2 ? ' hour' : ' hours');
  return Math.floor(hours / 24) + ' days';
}
function markButtons(m) {
  const bar = el('div', undefined, 'toolbar marks');
  const individual = isIndividual(m);
  const make = (key, on, off) => {
    const button = el('button', m[key] ? on : off, m[key] ? 'mark-on' : '');
    button.setAttribute('aria-pressed', String(!!m[key]));
    button.onclick = async () => {
      // Individual mission: "Working on it" takes it; turning it off leaves it and loses the progress of that take.
      if (individual && key === 'in_progress') {
        if (m.take && m.take.pending) {
          $('status').textContent = 'A delivery for this mission is waiting for an admin. Wait for the review before leaving it.';
          return;
        }
        const question = m.in_progress
          ? `Leave "${m.title}"? What you delivered for it so far stops counting for this mission (the items stay paid).`
          : `Take "${m.title}"? Deliver its items with Add to Vault, choosing this mission. An admin approves it.`;
        if (!await askConfirm(question)) return;
      }
      bar.querySelectorAll('button').forEach(b => { b.disabled = true; });
      const code = state.code;
      const next = { favorite: m.favorite, in_progress: m.in_progress, [key]: !m[key] };
      try {
        await api.setMissionMark(code, m.id, next.favorite, next.in_progress);
        if (individual && key === 'in_progress') $('status').textContent = next.in_progress ? `Mission taken: ${m.title}.` : `Mission left: ${m.title}.`;
        if (code === state.code) render();
      } catch (err) {
        $('status').textContent = err.message;
        bar.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
    return button;
  };
  if (individual) {
    const done = !m.in_progress && !m.repeatable && Number(m.completed_times) > 0;
    if (m.in_progress && m.phase === 'running') {
      const deliver = el('button', m.take && m.take.pending ? 'Waiting for an admin' : 'Deliver', 'primary');
      deliver.type = 'button';
      deliver.disabled = !!(m.take && m.take.pending) || !m.take;
      deliver.onclick = () => openTrade('sell', null, { takeId: m.take.id });
      bar.append(deliver);
    }
    if (done) {
      const b = el('button', '✓ Completed', 'mark-on');
      b.type = 'button';
      b.disabled = true;
      b.title = 'You completed this mission. It cannot be repeated.';
      bar.append(b);
    } else {
      bar.append(make('in_progress', '✓ Taken', '▶ Take mission'));
    }
    bar.append(make('favorite', '★ Favorite', '☆ Add to favorites'));
    return bar;
  }
  bar.append(make('in_progress', '▶ Working on it', 'Mark as working on it'),
    make('favorite', '★ Favorite', '☆ Add to favorites'));
  return bar;
}
// A restock mission is made by the server when the vault holds less than the minimum of an item: it has no dates,
// its progress is the stock in the vault, and it is a priority when the vault has none.
const isRestock = m => m.kind === 'restock';
const isRestockPriority = m => isRestock(m) && !!m.priority;
// P1 (urgent) .. P3 (normal). The server sends priority_level; before patch 08 an empty restock was the only priority (P1).
const missionLevel = m => { const n = Number(m && m.priority_level); return n >= 1 && n <= 3 ? n : (isRestockPriority(m) ? 1 : 3); };
// The order of the missions a member sees. What the member marked always comes FIRST ("working on it", then favorites),
// then by level: P1, P2, P3, and inside each level the order the server gave. The sort is stable.
const missionRank = m => (m.in_progress ? 0 : m.favorite ? 1 : 1 + missionLevel(m));
const orderMissions = list => list.map((m, i) => ({ m, i }))
  .sort((a, b) => (missionRank(a.m) - missionRank(b.m)) || (a.i - b.i)).map(x => x.m);
// The line under the title of a mission: when it ends, or why a restock mission exists.
function missionNote(m) {
  const first = (m.items && m.items[0]) || {};
  return isRestock(m)
    ? (m.priority ? 'The vault is out of stock'
      : `Open until the vault holds ${amount(first.target)} ${first.unit}`)
    : {
      running: 'Ends in ' + timeLeft(m.ends_at) + ' · ' + dateText(m.ends_at),
      upcoming: 'Starts ' + dateText(m.starts_at),
      ended: 'Ended ' + dateText(m.ends_at),
      closed: 'Closed',
    }[m.phase];
}
const missionNoteClass = m => (m.priority ? 'status-pending' : m.phase === 'running' ? 'akp' : 'muted');
// Why a mission is where it is on the page: the same words as the buttons.
const missionTagText = m => [m.in_progress ? (isIndividual(m) ? '▶ Taken' : '▶ Working on it') : '',
  m.favorite ? '★ Favorite' : ''].filter(Boolean).join(' · ');
// One item of a mission: name, progress bar and (for members) the price and what they delivered.
function goalRow(m, i, forMember) {
  if (isIndividual(m)) return individualGoalRow(m, i, forMember);
  const done = Number(i.delivered) >= Number(i.target);
  const row = el('div', undefined, 'goal' + (done ? ' done' : ''));
  const label = el('div', undefined, 'goal-label');
  label.append(el('span', i.name),
    el('span', `${done ? '✓ ' : ''}${amount(i.delivered)} / ${amount(i.target)} ${i.unit}`));
  const bar = el('progress');
  bar.max = Number(i.target);
  bar.value = Math.min(Number(i.delivered), Number(i.target));
  bar.setAttribute('aria-label', i.name + ' progress');
  row.append(label, bar);
  if (isRestock(m)) {
    row.append(el('small', `Missing ${amount(m.missing)} ${i.unit}` + (hasPrice(i.price)
      ? ` · The Org pays ${amount(i.price)} AKP per ${i.unit === 'SCU' ? 'SCU' : 'unit'}` : ''), 'muted'));
  } else if (forMember === true) {
    row.append(el('small', (i.price === null || i.price === undefined ? 'No price set'
      : `${amount(i.price)} AKP per ${i.unit === 'SCU' ? 'SCU' : 'unit'}`) +
      ` · You delivered ${amount(i.mine)} ${i.unit}`, 'muted'));
  }
  return row;
}
// The buttons of a mission. A restock mission cannot be marked: it offers Add to Vault instead.
function missionAction(m, forMember) {
  if (isRestock(m) && state.user && state.user.is_member) {
    const sell = el('button', 'Add to Vault', 'primary');
    sell.type = 'button';
    sell.onclick = () => openTrade('sell', m.item_id);
    return sell;
  }
  return forMember === true ? markButtons(m) : null;
}
function missionCard(m, forMember) {
  const restock = isRestock(m);
  const head = el('h3', m.title, 'm-head');
  head.append(' ', prioChip(missionLevel(m)));
  const node = card(...[
    head,
    el('p', missionNote(m), missionNoteClass(m)),
    missionRewardLine(m),
    m.description && !restock ? el('p', m.description, 'description') : null,
    ...m.items.map(i => goalRow(m, i, forMember)),
    missionAction(m, forMember),
  ].filter(Boolean));
  if (m.in_progress) node.classList.add('tracked');
  if (restock) node.classList.add('restock');
  node.classList.add('prio-' + missionLevel(m));
  return node;
}
// ---------- Missions: cards of the same size, or one row per mission ----------
// A card shows the title, when it ends, 2 lines of the description and up to 2 items; everything else is in the
// details window. The grid gives every card the height of the tallest one, so they all have the same size.
const MISSION_TILE_ITEMS = 2;
let missionView = 'cards'; // 'cards' | 'list', remembered in this browser
try { if (localStorage.getItem('portal_mission_view') === 'list') missionView = 'list'; } catch (e) { /* ignore */ }
// The full mission in the floating window. Marking it there refreshes the page, which closes the window.
function openMissionDetail(m) {
  const node = missionCard(m, true);
  node.classList.add('mission-detail');
  $('detail-body').replaceChildren(node);
  detailRequest = true;
  $('detail').showModal();
}
// The title is a button, so the details can also be opened with the keyboard; the rest of the card opens them with a click.
function missionTitle(m) {
  const title = el('h3', undefined, 'm-title');
  const open = el('button', m.title, 'm-open');
  open.type = 'button';
  open.title = m.title;
  open.onclick = () => openMissionDetail(m);
  title.append(open);
  return title;
}
function missionMarks(node, m) {
  if (m.in_progress) node.classList.add('tracked');
  if (isRestock(m)) node.classList.add('restock');
  node.classList.add('prio-' + missionLevel(m));
  node.addEventListener('click', e => { if (!e.target.closest('button, a')) openMissionDetail(m); });
}
// opts.forMember: show the price and what the member delivered, and the mark buttons. opts.tag: say why it is here.
// opts.compact (My Account): title, tag and the Sell button on one line, when it ends, and the first item only.
function missionTile(m, opts = {}) {
  if (opts.compact) return missionTileCompact(m, opts);
  const items = m.items || [];
  const goals = el('div', undefined, 'm-items');
  items.slice(0, MISSION_TILE_ITEMS).forEach(i => goals.append(goalRow(m, i, opts.forMember)));
  if (items.length > MISSION_TILE_ITEMS) {
    goals.append(el('p', '+ ' + countText(items.length - MISSION_TILE_ITEMS, 'more item', 'more items'), 'm-more'));
  }
  const action = missionAction(m, opts.forMember);
  const actions = action ? el('div', undefined, 'm-actions') : null;
  if (actions) {
    actions.append(action);
    // The full text of a button that does not fit.
    actions.querySelectorAll('button').forEach(b => { b.title = b.textContent; });
  }
  const tag = opts.tag ? missionTagText(m) : '';
  const titleBar = el('div', undefined, 'm-titlebar');
  titleBar.append(missionTitle(m), prioChip(missionLevel(m)));
  const node = card(titleBar, tag ? el('span', tag, 'mission-mark') : null,
    el('p', missionNote(m), 'm-when ' + missionNoteClass(m)), missionRewardLine(m),
    el('p', isRestock(m) ? '' : m.description || '', 'm-desc'), goals, actions);
  node.classList.add('mission-tile');
  missionMarks(node, m);
  return node;
}
function missionTileCompact(m, opts) {
  const bar = el('div', undefined, 'm-titlebar');
  bar.append(missionTitle(m), prioChip(missionLevel(m)));
  const tag = opts.tag ? missionTagText(m) : '';
  if (tag) bar.append(el('span', tag, 'mission-mark'));
  const sell = missionAction(m, false); // only a restock mission has a button here
  if (sell) { sell.classList.add('m-sell'); sell.title = sell.textContent; bar.append(sell); }
  const goal = (m.items || [])[0] ? goalRow(m, m.items[0], false) : null;
  if (goal && goal.querySelector('small')) goal.querySelector('small').remove();
  const node = card(bar, el('p', missionNote(m), 'm-when ' + missionNoteClass(m)), goal);
  node.classList.add('mission-tile', 'compact');
  missionMarks(node, m);
  return node;
}
function missionRow(m) {
  const bar = el('div', undefined, 'm-titlebar');
  const tag = missionTagText(m);
  bar.append(missionTitle(m), prioChip(missionLevel(m)), ...(tag ? [el('span', tag, 'mission-mark')] : []));
  const info = el('div', undefined, 'm-info');
  info.append(bar, el('p', missionNote(m), 'm-when ' + missionNoteClass(m)));
  const reward = missionRewardLine(m);
  if (reward) info.append(reward);
  const items = m.items || [];
  const mid = el('div', undefined, 'm-mid');
  if (items.length) mid.append(goalRow(m, items[0], false));
  if (items.length > 1) mid.append(el('p', '+ ' + countText(items.length - 1, 'more item', 'more items'), 'm-more'));
  const action = missionAction(m, true);
  const actions = el('div', undefined, 'm-actions');
  if (action) {
    actions.append(action);
    actions.querySelectorAll('button').forEach(b => { b.title = b.textContent; });
  }
  const node = card(info, mid, actions);
  node.classList.add('mission-row');
  missionMarks(node, m);
  return node;
}
let missionFilter = 'all';
function renderMissions() {
  const code = state.code;
  document.querySelectorAll('#mission-filter button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.filter === missionFilter));
  });
  document.querySelectorAll('#mission-view button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.mode === missionView));
  });
  $('missions-list').classList.toggle('mission-rows', missionView === 'list');
  // Its own counter: the window can be open over another page, and its reload must not cancel that page's lists.
  const id = ++missionsLoad;
  const box = $('missions-list');
  if (!box.children.length) box.replaceChildren(el('p', 'Loading…', 'muted'));
  api.getMissions(code).then(list => {
    if (id !== missionsLoad || code !== state.code) return;
    const shown = orderMissions(list.filter(m => missionFilter === 'all' || m[missionFilter]));
    box.replaceChildren(...(shown.length
      ? shown.map(m => (missionView === 'list' ? missionRow(m) : missionTile(m, { forMember: true })))
      : [el('p', 'Nothing here yet', 'muted')]));
  }, err => {
    if (id === missionsLoad) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  });
}
let missionsLoad = 0;
document.querySelectorAll('#mission-filter button').forEach(button => {
  button.onclick = () => { missionFilter = button.dataset.filter; renderMissions(); };
});
// Missions is a window of My Account now (it used to be its own page).
function openMissions() {
  if (!(state.user && state.user.is_member)) return;
  if (!$('missions-dialog').open) $('missions-dialog').showModal();
  setBackground('missions');
  renderMissions();
}
$('missions-close').onclick = () => $('missions-dialog').close();
$('missions-dialog').addEventListener('close', () => {
  $('missions-list').replaceChildren();
  setBackground(backgroundKey());
});
document.querySelectorAll('#mission-view button').forEach(button => {
  button.onclick = () => {
    missionView = button.dataset.mode === 'list' ? 'list' : 'cards';
    try { localStorage.setItem('portal_mission_view', missionView); } catch (e) { /* ignore */ }
    renderMissions();
  };
});
// A stat tile of My Account. It opens a window, or goes to a tab of the shop/admin.
function statButton(label, value, detail, onClick, highlight, id) {
  const node = el('button', undefined, 'stat' + (highlight ? ' highlight' : ''));
  node.type = 'button';
  node.onclick = onClick;
  const strong = el('strong', value);
  if (id) strong.id = id;
  node.append(el('span', label, 'muted'), strong, el('span', detail, 'muted'));
  return node;
}
// ---------- My Account: one list of what I sent to the Org and asked from it ----------
let movements = [];
let movementFilter = 'all'; // all | pending | done
let movementLimit = 30;
const OPEN_REQUEST = ['quote', 'quoted', 'pending', 'accepted'];
const linesText = lines => (lines || []).map(l => `${l.item_name} ${amount(l.quantity)} ${l.unit || ''}`.trim()).join(', ');
function openMovement(node, isRequest) {
  detailRequest = !!isRequest;
  $('detail-body').replaceChildren(node);
  $('detail').showModal();
}
async function loadMovements(code) {
  const reviewer = !!(state.user && state.user.can_review);
  const [sales, requests, loot] = await Promise.all([
    api.getMySales(code),
    Promise.resolve(api.getMyRequests(code)).catch(() => ({ sent: [] })),
    reviewer ? Promise.resolve(rpc(code, 'my_party_loot')).catch(() => []) : [],
  ]);
  // Ores / Gems are not shown to members in party loot either: those lines are left out (admins see everything).
  const hideOres = !(state.user && state.user.is_admin);
  let oreIds = new Set();
  if (hideOres && Array.isArray(loot) && loot.length) {
    try { await fetchVault(code); } catch (e) { /* without the vault the lines are shown as they are */ }
    oreIds = new Set(vaultTotals.filter(v => v.vault_group === 'ores_gems').map(v => v.id));
  }
  const visibleLoot = (Array.isArray(loot) ? loot : []).map(x => (hideOres
    ? { ...x, lines: (x.lines || []).filter(l => !oreIds.has(l.item_id)) } : x))
    .filter(x => !hideOres || x.lines.length);
  const list = [];
  sales.forEach(sale => {
    const buying = sale.kind === 'buy';
    const shared = !buying && (sale.participants || []).length > 1 && sale.my_akp !== undefined;
    const money = sale.status === 'approved' ? (shared ? sale.my_akp : sale.awarded_akp)
      : !buying && (sale.participants || []).length > 1 ? estimatedShare(sale) : sale.total;
    list.push({
      at: sale.created_at, type: buying ? 'Purchase' : sale.is_own === false ? 'Shared delivery' : sale.mission ? 'Mission delivery' : 'Add to Vault',
      detail: linesText(sale.lines) + (sale.status === 'rejected' && sale.review_note ? ' · ' + sale.review_note : ''),
      state: sale.status === 'pending' ? 'pending' : 'done',
      status: { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected' }[sale.status] || sale.status,
      tone: 'status-' + sale.status,
      amount: sale.status === 'rejected' || money === null || money === undefined || money === '' ? '—'
        : Number(money) === 0 ? 'No AKP' : (buying ? '-' : '+') + formatNumber(money) + ' AKP',
      gain: !buying && sale.status !== 'rejected',
      open: () => openMovement(saleCard(sale), false),
    });
  });
  (requests.sent || []).forEach(r => {
    const open = OPEN_REQUEST.includes(r.status);
    list.push({
      at: r.created_at, type: 'Request', detail: r.title + (r.details ? ' · ' + r.details : ''),
      state: open ? 'pending' : 'done', status: STATUS_NAMES[r.status] || r.status, tone: 'status-' + r.status,
      amount: r.amount === null || ['rejected', 'cancelled'].includes(r.status) ? '—'
        : r.currency === 'AUEC' ? formatNumber(r.amount) + ' aUEC' : '-' + formatNumber(r.amount) + ' AKP',
      gain: false,
      open: () => openMovement(requestCard(r), true),
    });
  });
  visibleLoot.filter(x => x.is_own).forEach(x => list.push({
    at: x.created_at, type: 'Party loot', detail: linesText(x.lines),
    state: x.status === 'pending' ? 'pending' : 'done',
    status: { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected' }[x.status] || x.status,
    tone: 'status-' + x.status,
    amount: x.status === 'approved' ? (Number(x.my_akp) ? '+' + formatNumber(x.my_akp) + ' AKP' : '—')
      : x.status === 'pending' && x.suggested_akp ? '~' + formatNumber(x.suggested_akp) + ' AKP' : '—',
    gain: x.status === 'approved' && Number(x.my_akp) > 0,
    open: null,
  }));
  list.sort((a, b) => new Date(b.at) - new Date(a.at));
  return list;
}
function movementRow(m) {
  const row = el('div', undefined, 'mv' + (m.open ? ' clickable' : ''));
  row.append(el('span', new Date(m.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), 'muted'),
    el('span', m.type, 'mv-type'), el('span', m.detail, 'mv-detail'), el('span', m.status, 'mv-status ' + m.tone),
    el('span', m.amount, 'mv-amount' + (m.gain ? ' akp' : '')));
  if (m.open) {
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.title = 'Open the details';
    row.addEventListener('click', m.open);
    row.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); m.open(); } });
  }
  return row;
}
function drawMovements() {
  const box = $('home-movements');
  const pending = movements.filter(m => m.state === 'pending').length;
  const waiting = $('stat-waiting');
  if (waiting) waiting.textContent = String(pending);
  document.querySelectorAll('#movement-filter button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === movementFilter)));
  const rows = movements.filter(m => movementFilter === 'all' || m.state === movementFilter);
  const head = el('div', undefined, 'mv mv-head');
  ['When', 'Type', 'Detail', 'Status', 'AKP'].forEach((t, i) => head.append(el('span', t, i === 4 ? 'mv-amount' : '')));
  const list = rows.slice(0, movementLimit).map(movementRow);
  const more = rows.length > movementLimit ? el('button', `Show ${Math.min(50, rows.length - movementLimit)} more`) : null;
  if (more) { more.type = 'button'; more.onclick = () => { movementLimit += 50; drawMovements(); }; }
  box.replaceChildren(...(rows.length ? [head, ...list, more].filter(Boolean)
    : [el('p', movementFilter === 'all' ? 'Nothing yet. Sell items to the Org from the AzKz Vault, or buy from the AKP Shop.'
      : 'Nothing here.', 'muted')]));
}
document.querySelectorAll('#movement-filter button').forEach(b => {
  b.onclick = () => { movementFilter = b.dataset.filter; movementLimit = 30; drawMovements(); };
});
// My movements is a floating window: it opens from the "Waiting for the Org" and "Needs your OK" tiles.
function openMovements(filter) {
  if (!state.user || !state.user.is_member || $('movements-dialog').open) return;
  closeMenus();
  movementLimit = 30;
  // Nothing pending: show everything instead of an empty list.
  movementFilter = filter || (movements.some(m => m.state === 'pending') ? 'pending' : 'all');
  drawMovements();
  $('movements-dialog').showModal();
}
$('movements-close').onclick = () => $('movements-dialog').close();
// The missions of My Account: marked ones first and always the same (in progress, then favorites, each in the order
// of the server); the free places are filled with random running missions, chosen once per session so the page does
// not change every time it is redrawn.
let homeRandomIds = [];
// Fixed missions, in this order: the ones you are working on, your favorites, and then the urgent ones (P1).
// What you marked is never pushed out by an urgent mission.
const isFixedMission = m => m.in_progress || m.favorite || missionLevel(m) === 1;
function homeMissions(missions, limit) {
  const marked = orderMissions(missions.filter(isFixedMission));
  const fixed = marked.slice(0, limit);
  const room = limit - fixed.length;
  if (room <= 0) return fixed;
  const rest = missions.filter(m => !isFixedMission(m));
  const running = rest.filter(m => m.phase === 'running' || m.phase === 'restock');
  const pool = running.length >= room ? running : rest;
  // Keep the ones already chosen while they are still in the pool, then draw the rest. P2 goes before P3; inside a
  // level the kept ones come first.
  const picked = homeRandomIds.map(id => pool.find(m => m.id === id)).filter(Boolean);
  const extra = shuffled(pool.filter(m => !picked.includes(m)));
  const chosen = picked.concat(extra).map((m, i) => ({ m, i }))
    .sort((a, b) => (missionLevel(a.m) - missionLevel(b.m)) || (a.i - b.i)).map(x => x.m).slice(0, room);
  homeRandomIds = chosen.map(m => m.id);
  return fixed.concat(chosen);
}
const shuffled = list => {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
// Title and description for a member's top Discord role. The texts live in org.js (ORG.roles).
function roleInfo(rank) {
  const name = String(rank || '').trim();
  if (!name) return null;
  const prefix = ORG.name.toLowerCase() + ' ';
  const own = name.toLowerCase().startsWith(prefix) ? name.slice(prefix.length) : name;
  const known = (ORG.roles || []).find(r => new RegExp(r.match, 'i').test(name));
  return { title: ORG.name + ' ' + (known && known.title || own), text: known ? known.text : ORG.tagline };
}
function renderHome() {
  const id = renderId;
  const code = state.code;
  const user = state.user;
  const isMember = !!(user && user.is_member);
  $('hero-greeting').hidden = !user;
  $('hero-greeting').textContent = !user ? ''
    : isMember ? 'Welcome back' + (user.handle ? ', ' + user.handle : '')
      : 'You are signed in, but your Discord account has no member role yet.';
  // Members see their own rank (for example "AzKz Director") and what that role does.
  const roleCard = isMember ? roleInfo(user.rank) : null;
  $('hero-title').textContent = roleCard ? roleCard.title : ORG.name;
  $('hero-tagline').textContent = roleCard ? roleCard.text : ORG.tagline;
  const signIn = el('button', 'Member sign in');
  signIn.onclick = () => startDiscordLogin();
  $('hero-actions').replaceChildren(...[
    isMember ? null : orgLink(ORG.discordInvite, 'Join our Discord ↗', 'discord'),
    user ? null : signIn,
    orgLink(ORG.rsiOrgUrl, 'Our RSI page ↗'),
  ].filter(Boolean));
  const logo = imageSrc(ORG.logo);
  $('hero-logo').hidden = !logo;
  if (logo) { $('hero-logo').src = logo; $('hero-logo').onerror = () => { $('hero-logo').hidden = true; }; }
  // Visitors see who we are; members see what is going on.
  $('home-about').hidden = isMember;
  $('about-text').textContent = ORG.about;
  $('hero-title').closest('.hero').classList.toggle('landing', !isMember);
  $('about-activities').replaceChildren(...(ORG.activities || []).map(a => {
    const node = card(...[image(a.image, '', 'event-image'), el('h3', a.title), el('p', a.text, 'muted')].filter(Boolean));
    node.classList.add('event');
    return node;
  }));
  $('join-box').hidden = !(ORG.joinSteps || []).length;
  $('join-steps').replaceChildren(...(ORG.joinSteps || []).map(text => el('li', text)));
  $('home-summary').hidden = !isMember;
  $('home-missions-box').hidden = !isMember;
  $('home-listings-box').hidden = true;
  // Each block loads on its own, so one failure does not empty the page.
  const block = async (boxId, load, show) => {
    $(boxId).replaceChildren(el('p', 'Loading…', 'muted'));
    try {
      const data = await load();
      if (id === renderId && code === state.code) show($(boxId), data);
    } catch (err) {
      if (id === renderId && code === state.code) {
        $(boxId).replaceChildren(el('p', 'Could not load: ' + err.message, 'muted'));
      }
    }
  };
  // At most 3 upcoming events.
  block('home-events', upcomingEvents, (box, events) => {
    box.replaceChildren(...(events.length ? events.slice(0, 3).map(x => homeEventCard(x, 'cozy'))
      : [el('p', 'No upcoming events yet.', 'muted')]));
  });
  if (!isMember) return;
  block('home-listings', () => api.getLatestListings(code), (box, posts) => {
    const services = posts.filter(p => p.type === 'service');
    box.replaceChildren(...services.slice(0, 3).map(postCard));
    $('home-listings-box').hidden = !services.length;
  });
  // 3 missions: the ones you marked ("Working on it" first, then favorites) stay fixed; chance fills the rest.
  block('home-missions', () => api.getMissions(code), (box, missions) => {
    const shown = homeMissions(missions, 3);
    const hidden = missions.filter(isFixedMission).length - shown.filter(isFixedMission).length;
    // Same size for the three: they live in their own grid, so the "more" button below does not stretch.
    const tiles = el('div', undefined, 'mission-tiles');
    tiles.append(...shown.map(m => missionTile(m, { tag: isFixedMission(m), compact: true })));
    const nodes = shown.length ? [tiles] : [];
    if (hidden > 0) {
      const more = el('button', `+ ${countText(hidden, 'more priority or marked mission', 'more priority or marked missions')} in All missions`, 'mission-more');
      more.type = 'button';
      more.dataset.view = 'missions';
      nodes.push(more);
    }
    box.replaceChildren(...(nodes.length ? nodes : [el('p', 'No active missions right now.', 'muted')]));
  });
  block('home-movements', () => loadMovements(code), (box, list) => { movements = list; drawMovements(); });
  block('home-summary', () => Promise.all([api.getWallet(code), api.me(code)]), (box, [wallet, me]) => {
    state.user = me;
    updateHeader();
    const alerts = me.request_alerts || 0;
    const reviews = me.pending_reviews || 0;
    box.replaceChildren(...[
      statButton('Available AKP', formatNumber(wallet.available),
        Number(wallet.reserved) ? formatNumber(wallet.reserved) + ' reserved · open the wallet' : 'Open the wallet', openWallet),
      statButton('Waiting for the Org', String(movements.filter(m => m.state === 'pending').length),
        'open my movements', () => openMovements(), false, 'stat-waiting'),
      statButton('Needs your OK', String(alerts), alerts ? 'accept a price or confirm a delivery' : 'nothing waiting for you',
        () => openMovements('pending'), alerts),
      me.can_review ? statButton('Sales to review', String(reviews), reviews ? 'waiting for review' : 'all reviewed',
        () => { state.view = 'shop'; state.tab = 'review'; render(); }, reviews) : null,
    ].filter(Boolean));
  });
}
// Admin > Missions: the restock missions that exist right now, made from the minimum of each item (read only).
const restockBox = el('section', undefined, 'card restock-box');
restockBox.append(el('h3', 'Restock missions (automatic)'));
const restockList = el('div', undefined, 'restock-list');
restockList.setAttribute('aria-live', 'polite');
restockBox.append(el('p', 'They are not created by hand: an item with a minimum stock (Item list > Edit) gets one while the vault holds less than that. When the vault has none it goes up one priority level (P1 at most).', 'muted'), restockList);
(() => {
  const panel = $('admin_missions-panel');
  if (panel) panel.prepend(restockBox);
})();
let restockLoad = 0;
async function renderRestockBox(code) {
  const id = ++restockLoad;
  restockList.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const list = await rpc(code, 'restock_status');
    if (id !== restockLoad || code !== state.code) return;
    const states = { out: ['Out of stock · priority', 'vwarn'], low: ['Restock mission open', 'status-pending'],
      ok: ['Minimum met', 'status-approved'], paused: ['Paused: disabled or no price', 'muted'] };
    restockList.replaceChildren(...(list.length ? list.map(x => {
      const row = el('div', undefined, 'restock-row');
      const [text, cls] = states[x.state] || [x.state, 'muted'];
      row.append(el('strong', x.item_name), el('span', `${amount(x.stock)} / ${amount(x.min_stock)} ${x.unit}`, 'akp'), el('span', text, cls));
      return row;
    }) : [el('p', 'No item has a minimum stock yet. Set one in Item list > Edit.', 'muted')]));
  } catch (err) {
    if (id !== restockLoad) return;
    restockList.replaceChildren(el('p', /could not find the function/i.test(err.message)
      ? 'Run 21_restock_missions.sql in Supabase to use restock missions.' : 'Could not load: ' + err.message, 'muted'));
  }
}
// ---------- Events and missions (admins) ----------
const pad = n => String(n).padStart(2, '0');
// The date fields work in the time zone of this device; the server stores the exact moment.
const toInput = value => {
  if (!value) return '';
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromInput = value => (value ? new Date(value).toISOString() : '');
let editingEvent = null;
let editingMission = null;
let eventImages = [];
function fillEventImages(selected) {
  const select = $('event-form').elements.image_url;
  const options = eventImages.map(i => new Option(i.label, i.image_url));
  // Keep the saved choice even if it is not (or not yet) in the list.
  if (selected && !eventImages.some(i => i.image_url === selected)) options.push(new Option('Current image', selected));
  select.replaceChildren(new Option('No image', ''), ...options);
  select.value = selected || '';
  showEventPreview();
}
function showEventPreview() {
  const url = $('event-form').elements.image_url.value;
  const missing = () => $('event-preview').replaceChildren(
    el('p', 'Image file not found. Upload it to the img folder.', 'muted'));
  const img = url && image(url, 'Selected event image', 'detail-image', missing);
  $('event-preview').replaceChildren(...(img ? [img] : []));
}
async function loadEventImages(code) {
  try {
    const list = await api.getEventImages(code);
    if (code !== state.code) return;
    eventImages = list;
    fillEventImages($('event-form').elements.image_url.value);
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
$('event-form').elements.image_url.onchange = showEventPreview;
function resetEventForm() {
  editingEvent = null;
  $('event-form').reset();
  fillEventImages('');
  $('event-form-title').textContent = 'Add event';
}
function editEventEntry(x) {
  editingEvent = { id: x.id, version: x.version };
  const f = $('event-form').elements;
  ['title', 'description', 'location', 'visibility', 'status'].forEach(k => { f[k].value = x[k]; });
  f.starts_at.value = toInput(x.starts_at);
  f.ends_at.value = toInput(x.ends_at);
  fillEventImages(x.image_url);
  $('event-form-title').textContent = 'Edit event: ' + x.title;
  $('event-form').scrollIntoView({ block: 'start' });
  f.title.focus();
}
function adminEventCard(x) {
  const edit = el('button', 'Edit');
  edit.onclick = () => editEventEntry(x);
  const past = new Date(x.ends_at || x.starts_at) < new Date();
  const status = x.status === 'cancelled' ? el('p', 'Cancelled', 'status-rejected')
    : past ? el('p', 'Past', 'muted') : el('p', 'Visible', 'status-approved');
  const node = card(...[eventImage(x), el('p', dateText(x.starts_at), 'price'), el('h3', x.title),
    el('p', x.visibility === 'public' ? 'Everyone' : 'Members only', 'muted'), status, edit].filter(Boolean));
  node.classList.add('event');
  return node;
}
// Shared by both forms: one save at a time, and a retry reuses the same new id.
async function saveEntry(button, target, send, done, message) {
  button.disabled = true;
  $('status').textContent = 'Saving…';
  const code = state.code;
  try {
    await send({ code, item_id: target.id, version: target.version, is_new: !!target.isNew });
    if (code !== state.code) return;
    done();
    $('status').textContent = message;
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
  } finally {
    button.disabled = false;
  }
}
$('event-new').onclick = resetEventForm;
$('event-form').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target.elements;
  const item = {
    title: f.title.value, description: f.description.value, location: f.location.value,
    starts_at: fromInput(f.starts_at.value), ends_at: fromInput(f.ends_at.value),
    visibility: f.visibility.value, status: f.status.value, image_url: f.image_url.value,
  };
  if (!editingEvent) editingEvent = { id: crypto.randomUUID(), isNew: true };
  const target = editingEvent;
  saveEntry(e.target.querySelector('[type=submit]'), target, d => api.saveEvent({ ...d, item }),
    () => { if (editingEvent === target) resetEventForm(); }, 'Event saved.');
});
let missionOptions = []; // the item list, for the mission selectors
function missionItemOptions(select, selected) {
  // Disabled items stay available only in rows that already use them.
  const entries = missionOptions.filter(c => c.active || c.id === selected)
    .sort((a, b) => a.item_name.localeCompare(b.item_name));
  select.replaceChildren(new Option('Choose an item', ''),
    ...entries.map(c => new Option(`${c.item_name} (${c.category}, ${c.unit})`, c.id)));
  // Keep the saved choice even while the list is still loading.
  if (selected && !entries.some(c => c.id === selected)) select.append(new Option('Loading item…', selected));
  select.value = selected || '';
}
function addMissionLine(line) {
  if ($('mission-lines').children.length >= 20) return;
  const row = el('div', undefined, 'sale-line');
  const select = el('select');
  select.required = true;
  select.setAttribute('aria-label', 'Mission item');
  missionItemOptions(select, line && line.item_id);
  const target = el('input');
  Object.assign(target, { type: 'number', min: '1', step: '1', inputMode: 'numeric', required: true, placeholder: 'Target' });
  target.setAttribute('aria-label', 'Target quantity');
  if (line) target.value = line.target;
  const remove = el('button', 'Remove');
  remove.type = 'button';
  remove.onclick = () => {
    row.remove();
    if (!$('mission-lines').children.length) addMissionLine();
  };
  row.append(select, target, remove);
  $('mission-lines').append(row);
}
async function loadMissionItems(code) {
  try {
    const entries = await api.getAdminCatalog(code);
    if (code !== state.code) return;
    missionOptions = entries;
    $('mission-lines').querySelectorAll('select').forEach(s => missionItemOptions(s, s.value));
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
function resetMissionForm() {
  editingMission = null;
  $('mission-form').reset();
  $('mission-form-title').textContent = 'Add mission';
  $('mission-lines').replaceChildren();
  addMissionLine();
  fillMissionSettings(null);
}
function editMissionEntry(m) {
  editingMission = { id: m.id, version: m.version };
  const f = $('mission-form').elements;
  ['title', 'description', 'status'].forEach(k => { f[k].value = m[k]; });
  f.starts_at.value = toInput(m.starts_at);
  f.ends_at.value = toInput(m.ends_at);
  $('mission-lines').replaceChildren();
  m.items.forEach(addMissionLine);
  fillMissionSettings(m);
  $('mission-form-title').textContent = 'Edit mission: ' + m.title;
  $('mission-form').scrollIntoView({ block: 'start' });
  f.title.focus();
}
// ---------- Admin > Missions: followers and contributors, and the Results window (needs 22_mission_results.sql) ----------
// The numbers come from the server: who follows a mission (star or "working on it") and who delivered to it. Only admins
// see them, and the followers are only counted, never named.
let missionStatsReady = true;
const missionStatsNote = el('p', '', 'muted');
missionStatsNote.hidden = true;
(() => {
  const list = $('admin-missions-list');
  if (list) list.before(missionStatsNote);
})();
async function loadAdminMissions(code) {
  const [missions, stats] = await Promise.all([
    api.getAdminMissions(code),
    Promise.resolve(rpc(code, 'mission_stats')).then(rows => ({ rows }), error => ({ error })),
  ]);
  if (code !== state.code) return missions;
  if (stats.error) {
    missionStatsReady = false;
    missionStatsNote.textContent = /could not find the function/i.test(stats.error.message)
      ? 'Followers and contributors need 22_mission_results.sql in Supabase.'
      : 'Could not load followers and contributors: ' + stats.error.message;
    missionStatsNote.hidden = false;
    return missions;
  }
  missionStatsReady = true;
  missionStatsNote.hidden = true;
  const byId = new Map((stats.rows || []).map(r => [String(r.mission_id), r]));
  return missions.map(m => ({ ...m, stats: byId.get(String(m.id)) || null }));
}
const missionDone = m => m.phase === 'ended' || m.phase === 'closed';
// Two labelled rows: who follows the mission, and who delivered to it (so far, or the final result).
function missionStatsBox(m) {
  const t = m.stats;
  if (!t) return null;
  const box = el('div', undefined, 'mstats');
  const row = (label, chips, strong) => {
    const line = el('div', undefined, 'mstat-row');
    const values = el('div', undefined, 'mstat-vals');
    chips.forEach(([text, title]) => {
      const chip = el('span', text, 'mstat-chip' + (strong ? ' on' : ''));
      chip.title = title;
      values.append(chip);
    });
    line.append(el('span', label, 'mstat-label'), values);
    return line;
  };
  box.append(
    row('Followers', [[`★ ${formatNumber(t.fav_count)}`, countText(t.fav_count, 'member has it as favorite', 'members have it as favorite')],
      [`▶ ${formatNumber(t.progress_count)}`, countText(t.progress_count, 'member is working on it', 'members are working on it')],
      [countText(t.follower_count, 'member', 'members'), 'Members who follow it (favorite or working on it)']]),
    row(missionDone(m) ? 'Result' : 'So far', [[countText(t.contributor_count, 'contributor', 'contributors'), 'People who delivered to it'],
      [countText(t.sale_count, 'sale', 'sales'), 'Approved sales that counted']], Number(t.contributor_count) > 0));
  return box;
}
function adminMissionCard(m) {
  const edit = el('button', 'Edit');
  edit.type = 'button';
  edit.onclick = () => editMissionEntry(m);
  const node = missionCard(m, false);
  if (m.completed_at) node.append(el('p', '✓ Completed and paid ' + reportDate(m.completed_at), 'status-approved'));
  const stats = missionStatsBox(m);
  if (stats) node.append(stats);
  const bar = el('div', undefined, 'toolbar');
  if (missionStatsReady) {
    const results = el('button', missionDone(m) ? 'Results' : 'Results so far');
    results.type = 'button';
    results.onclick = () => openMissionReport(m);
    bar.append(results);
  }
  bar.append(edit);
  node.append(bar);
  return node;
}
const reportDate = value => new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const itemsText = items => (items || []).map(i => `${i.name} ${amount(i.quantity)} ${i.unit}`).join(', ');
// The same report as plain text, to paste into Discord.
function reportAsText(r) {
  const phase = { closed: 'closed', ended: 'ended', running: 'running, results so far', upcoming: 'not started yet' }[r.phase] || r.phase;
  const lines = [`MISSION RESULTS: ${r.title} (${phase})`,
    `${reportDate(r.starts_at)} to ${reportDate(r.ends_at)}`,
    `Contributors: ${r.contributors} · Sales: ${r.sales} · Favorites: ${r.followers.favorites} · Working on it: ${r.followers.in_progress}`, ''];
  (r.items || []).forEach(i => lines.push(i.delivered === null || i.delivered === undefined
    ? `${i.name}: ${amount(i.target)} ${i.unit} per member · ${countText(i.people, 'member delivered', 'members delivered')}` :
    `${i.name}: ${amount(i.delivered)} / ${amount(i.target)} ${i.unit}` +
    (i.percent === null ? '' : ` (${amount(i.percent)}%)`) + ` · ${countText(i.people, 'contributor', 'contributors')}`));
  lines.push('', 'CONTRIBUTORS');
  if (!(r.people || []).length) lines.push('Nobody delivered to this mission.');
  (r.people || []).forEach((p, index) => lines.push(`${index + 1}. ${p.handle} · ${countText(p.sales, 'sale', 'sales')} · ${itemsText(p.items)} · ` +
    `${formatNumber(p.akp)} AKP · last delivery ${reportDate(p.last_at)}`));
  if ((r.payouts || []).length) {
    lines.push('', 'MISSION REWARDS PAID');
    r.payouts.forEach(x => lines.push(`${x.handle}: ` + [Number(x.akp) ? formatNumber(x.akp) + ' AKP' : '',
      Number(x.auec) ? formatNumber(x.auec) + ' aUEC' : ''].filter(Boolean).join(' + ')));
  }
  return lines.join('\n');
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    // No clipboard permission: select the text in a hidden box and copy it the old way.
    // Inside the open window when there is one: the rest of the page is inert while a modal window is open.
    const box = el('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.setAttribute('aria-hidden', 'true');
    box.style.cssText = 'position:fixed;left:-9999px;top:0';
    (document.querySelector('dialog[open]') || document.body).append(box);
    box.focus();
    box.select();
    let done = false;
    try { done = document.execCommand('copy'); } catch (e) { done = false; }
    box.remove();
    return done;
  }
}
function showMissionReport(r) {
  const phase = { closed: 'Closed', ended: 'Ended', running: 'Running: results so far', upcoming: 'Not started yet' }[r.phase] || r.phase;
  const parts = [
    el('h2', 'Results: ' + r.title),
    el('p', `${phase} · ${reportDate(r.starts_at)} to ${reportDate(r.ends_at)}`, 'muted'),
  ];
  const grid = el('div', undefined, 'mr-grid');
  [['Contributors', r.contributors], ['Sales', r.sales], ['★ Favorites', r.followers.favorites], ['▶ Working on it', r.followers.in_progress]]
    .forEach(([label, value]) => {
      const box = el('div', undefined, 'mr-box');
      box.append(el('span', label, 'muted'), el('strong', formatNumber(value)));
      grid.append(box);
    });
  parts.push(grid);
  const kindLine = missionRewardLine(r.settings ? { ...r.settings, kind: r.kind } : { kind: r.kind });
  if (kindLine) parts.push(kindLine);
  (r.items || []).forEach(i => {
    if (i.delivered === null || i.delivered === undefined) {
      parts.push(el('p', `${i.name}: ${amount(i.target)} ${i.unit} per member · ${countText(i.people, 'member delivered', 'members delivered')}`, 'muted'));
      return;
    }
    const row = el('div', undefined, 'goal' + (Number(i.delivered) >= Number(i.target) ? ' done' : ''));
    const label = el('div', undefined, 'goal-label');
    label.append(el('span', i.name), el('span', `${amount(i.delivered)} / ${amount(i.target)} ${i.unit}` +
      (i.percent === null ? '' : ` · ${amount(i.percent)}%`)));
    const bar = el('progress');
    bar.max = Number(i.target) || 1;
    bar.value = Math.min(Number(i.delivered), Number(i.target) || 1);
    bar.setAttribute('aria-label', i.name + ' progress');
    row.append(label, bar, el('small', countText(i.people, 'contributor', 'contributors'), 'muted'));
    parts.push(row);
  });
  parts.push(el('h3', `Contributors (${r.contributors})`));
  const people = r.people || [];
  if (!people.length) parts.push(el('p', 'Nobody delivered to this mission.', 'muted'));
  else {
    const head = el('div', undefined, 'mr-row mr-head');
    ['Member', 'Sales', 'Delivered', 'Earned'].forEach((t, i) => head.append(el('span', t, i === 3 ? 'mr-end' : '')));
    parts.push(head);
    people.forEach(p => {
      const row = el('div', undefined, 'mr-row');
      const who = el('span');
      who.append(el('strong', p.handle), el('small', 'last: ' + reportDate(p.last_at), 'muted'));
      row.append(who, el('span', String(p.sales)), el('span', itemsText(p.items), 'mr-items'), el('span', formatNumber(p.akp) + ' AKP', 'mr-end akp'));
      parts.push(row);
    });
  }
  parts.push(...reportExtras(r));
  parts.push(el('p', r.kind === 'individual'
    ? 'Counted: approved Add to Vault lines marked for this mission. Each member has their own progress.'
    : 'Counted: approved Add to Vault deliveries sent while the mission ran, of the mission items, shared by everybody in each split. Purchases from the Org are not counted.', 'muted'));
  const message = el('p', '', 'muted');
  message.setAttribute('role', 'status');
  const copy = el('button', 'Copy results as text');
  copy.type = 'button';
  copy.onclick = async () => { message.textContent = (await copyText(reportAsText(r))) ? 'Copied. Paste it where you want.' : 'Could not copy. Select the text of the list and copy it by hand.'; };
  const bar = el('div', undefined, 'toolbar');
  bar.append(copy);
  parts.push(bar, message);
  detailRequest = false;
  $('detail-body').replaceChildren(...parts);
  $('detail').showModal();
}
async function openMissionReport(m) {
  const code = state.code;
  try {
    const report = await rpc(code, 'mission_report', { p_mission_id: m.id });
    if (code !== state.code) return;
    showMissionReport(report);
  } catch (err) {
    if (code === state.code) $('status').textContent = /could not find the function/i.test(err.message)
      ? 'Run 22_mission_results.sql in Supabase to see the results.' : 'Could not load the results: ' + err.message;
  }
}
document.querySelectorAll('[data-range]').forEach(button => {
  button.onclick = () => {
    const f = $('mission-form').elements;
    if (!f.starts_at.value) f.starts_at.value = toInput(new Date());
    const end = new Date(f.starts_at.value);
    if (button.dataset.range === 'week') end.setDate(end.getDate() + 7);
    else {
      // Same day next month, or its last day when that month is shorter.
      const day = end.getDate();
      end.setDate(1);
      end.setMonth(end.getMonth() + 1);
      end.setDate(Math.min(day, new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate()));
    }
    f.ends_at.value = toInput(end);
  };
});
$('mission-add-line').onclick = () => addMissionLine();
$('mission-new').onclick = resetMissionForm;
$('mission-form').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target.elements;
  const item = {
    title: f.title.value, description: f.description.value, status: f.status.value,
    starts_at: fromInput(f.starts_at.value), ends_at: fromInput(f.ends_at.value),
    items: [...$('mission-lines').children].map(row => ({
      item_id: row.querySelector('select').value, target: row.querySelector('input').value,
    })),
  };
  const settings = readMissionSettings();
  if (settings.error) { $('status').textContent = settings.error; return; }
  if (!editingMission) editingMission = { id: crypto.randomUUID(), isNew: true };
  const target = editingMission;
  // The mission first, then its type and reward (patch 06). A retry sends both again: saving the same
  // new mission twice is accepted by the server.
  saveEntry(e.target.querySelector('[type=submit]'), target, async d => {
    await api.saveMission({ ...d, item });
    if (settings.value) await api.saveMissionSettings(d.code, target.id, settings.value);
  }, () => { if (editingMission === target) resetMissionForm(); }, 'Mission saved.');
});
// ---------- Custom service ----------
let customReference = null; // reused while the same text is retried, so it is not sent twice
$('custom-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.elements;
  const data = { title: f.title.value.trim(), details: f.details.value.trim() };
  const key = JSON.stringify(data);
  if (!customReference || customReference.key !== key) customReference = { key, id: crypto.randomUUID() };
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Sending…';
  const code = state.code;
  try {
    await api.createCustomRequest({ ...data, code, client_id: customReference.id });
    if (code !== state.code) return;
    customReference = null;
    e.target.reset();
    state.tab = 'requests';
    $('status').textContent = 'Request updated. The organization will send you a price.';
    render();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not sent: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
// ---------- AKP management (admins) ----------
const GRANT_STORE = 'portal_grant';
let grantMembers = [];
const grantSelected = new Set();
function showGrantSummary() {
  const value = Number($('grant-form').elements.amount.value);
  const count = grantSelected.size;
  $('grant-summary').textContent = count + (count === 1 ? ' member selected' : ' members selected') +
    (count && Number.isInteger(value) && value ? ` · ${value > 0 ? 'Giving' : 'Removing'} ` +
      `${formatNumber(Math.abs(value) * count)} AKP in total` : '');
}
function showGrantMembers() {
  const term = $('grant-search').value.trim().toLowerCase();
  const shown = grantMembers.filter(m => `${m.handle} ${m.rank} ${m.division}`.toLowerCase().includes(term));
  $('grant-members').replaceChildren(...(shown.length ? shown.map(m => {
    const box = el('input');
    Object.assign(box, { type: 'checkbox', checked: grantSelected.has(m.id), disabled: m.is_me });
    box.dataset.id = m.id;
    box.onchange = () => {
      if (box.checked) grantSelected.add(m.id); else grantSelected.delete(m.id);
      showGrantSummary();
    };
    const label = el('label', undefined, 'check');
    label.append(box, el('span', m.handle + (m.is_me ? ' (you)' : '')),
      el('span', formatNumber(m.balance) + ' AKP' +
        (Number(m.reserved) ? ` (${formatNumber(m.reserved)} reserved)` : ''), 'akp'));
    return label;
  }) : [el('p', 'No members match', 'muted')]));
  showGrantSummary();
}
$('grant-search').oninput = showGrantMembers;
$('grant-all').onclick = () => {
  $('grant-members').querySelectorAll('input:not(:disabled)').forEach(box => {
    box.checked = true;
    grantSelected.add(box.dataset.id);
  });
  showGrantSummary();
};
$('grant-none').onclick = () => { grantSelected.clear(); showGrantMembers(); };
$('grant-form').elements.amount.oninput = showGrantSummary;
function resetGrantForm() {
  $('grant-form').reset();
  grantSelected.clear();
  grantMembers = [];
  $('grant-members').replaceChildren();
  showGrantSummary();
}
async function renderGrant(code) {
  renderLedger(code);
  try {
    const members = await api.getAdminMembers(code);
    if (code !== state.code) return;
    grantMembers = members;
    // People who are no longer members leave the selection.
    [...grantSelected].filter(id => !members.some(m => m.id === id)).forEach(id => grantSelected.delete(id));
    showGrantMembers();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
// ---------- Admin > AKP: AKP to aUEC conversions (needs 26_akp_conversion.sql) ----------
let conversionAdminLoad = 0;
const conversionDate = value => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
function conversionAdminCard(x, waiting) {
  const parts = [
    el('h3', `${x.member}: ${formatNumber(x.amount)} AKP → ${formatNumber(x.result)} aUEC`),
    el('p', `1 AKP = ${rateText(x.rate)} aUEC · ${conversionDate(x.created_at)}`, 'muted'),
  ];
  if (!waiting) {
    parts.splice(1, 0, el('p', CONVERSION_STATUS[x.status] || x.status, 'status-' + x.status));
    if (x.reviewer) parts.push(el('p', 'Reviewed by ' + x.reviewer + (x.review_note ? ': ' + x.review_note : ''), 'muted'));
    return card(...parts);
  }
  if (x.is_own) {
    parts.push(el('p', 'This is your own conversion. Another admin has to review it.', 'muted'));
    return card(...parts);
  }
  const note = el('input');
  note.maxLength = 300;
  const noteLabel = el('label', 'Note (required to reject)');
  noteLabel.append(note);
  const approve = el('button', 'I sent the aUEC: approve', 'primary');
  const reject = el('button', 'Reject and return the AKP');
  approve.type = reject.type = 'button';
  const actions = el('div', undefined, 'toolbar');
  actions.append(approve, reject);
  const send = async decision => {
    if (decision === 'reject' && !note.value.trim()) {
      $('status').textContent = 'Add a note explaining the rejection.';
      note.focus();
      return;
    }
    const question = decision === 'approve'
      ? `Confirm you sent ${formatNumber(x.result)} aUEC to ${x.member} in game? The ${formatNumber(x.amount)} AKP stay with the Org.`
      : `Reject and return ${formatNumber(x.amount)} AKP to ${x.member}?`;
    if (!await askConfirm(question)) return;
    approve.disabled = reject.disabled = true;
    const code = state.code;
    try {
      await rpc(code, 'review_conversion', { p_id: x.id, p_decision: decision, p_note: note.value });
      if (code !== state.code) return;
      $('status').textContent = decision === 'approve'
        ? 'Conversion approved: the aUEC were sent.' : 'Conversion rejected: the AKP were returned.';
    } catch (err) {
      if (code !== state.code) return;
      $('status').textContent = err.message;
    }
    renderConversionsAdmin(code, true); // the card is replaced by the list as it is now
  };
  approve.onclick = () => send('approve');
  reject.onclick = () => send('reject');
  return card(...parts, noteLabel, actions);
}
// keepForm: reload only the lists (after a review), so what is being typed in the settings is not replaced.
async function renderConversionsAdmin(code, keepForm) {
  const id = ++conversionAdminLoad;
  const pending = $('conv-pending');
  if (!pending.children.length) pending.replaceChildren(el('p', 'Loading…', 'muted'));
  const form = $('conv-settings-form');
  const controls = [...form.querySelectorAll('input, button')];
  try {
    const [settings, lists] = await Promise.all([rpc(code, 'admin_conversion_settings'), rpc(code, 'admin_conversions')]);
    if (id !== conversionAdminLoad || code !== state.code) return;
    $('conv-admin-note').hidden = true;
    controls.forEach(c => { c.disabled = false; });
    const s = (Array.isArray(settings) ? settings : []).find(x => x.direction === CONVERSION);
    if (s && !keepForm) {
      const f = form.elements;
      f.enabled.checked = !!s.enabled;
      f.rate.value = s.rate;
      f.min_amount.value = hasPrice(s.min_amount) ? s.min_amount : '';
      f.max_amount.value = hasPrice(s.max_amount) ? s.max_amount : '';
    }
    const waiting = (lists && lists.pending) || [];
    const done = (lists && lists.history) || [];
    pending.replaceChildren(...(waiting.length ? waiting.map(x => conversionAdminCard(x, true))
      : [el('p', 'Nothing is waiting for payment.', 'muted')]));
    $('conv-history').replaceChildren(...(done.length ? done.map(x => conversionAdminCard(x, false))
      : [el('p', 'No conversions yet.', 'muted')]));
  } catch (err) {
    if (id !== conversionAdminLoad || code !== state.code) return;
    $('conv-admin-note').textContent = /could not find the function/i.test(err.message)
      ? 'Run 26_akp_conversion.sql in Supabase to use conversions.' : 'Could not load the conversions: ' + err.message;
    $('conv-admin-note').hidden = false;
    controls.forEach(c => { c.disabled = true; });
    pending.replaceChildren();
    $('conv-history').replaceChildren();
  }
}
$('conv-settings-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.elements;
  const rate = f.rate.value.trim();
  const min = f.min_amount.value.trim();
  const max = f.max_amount.value.trim();
  const msg = $('conv-settings-msg');
  if (!/^[0-9]{1,7}(\.[0-9]{1,4})?$/.test(rate) || Number(rate) <= 0 || Number(rate) > 1000000) {
    msg.textContent = 'The rate must be greater than 0 and up to 1,000,000, with up to 4 decimals.'; return;
  }
  if (min && !/^[1-9][0-9]{0,11}$/.test(min)) { msg.textContent = 'The minimum must be a whole number greater than 0, or empty.'; return; }
  if (max && !/^[1-9][0-9]{0,11}$/.test(max)) { msg.textContent = 'The maximum must be a whole number greater than 0, or empty.'; return; }
  if (min && max && Number(max) < Number(min)) { msg.textContent = 'The maximum cannot be lower than the minimum.'; return; }
  const on = f.enabled.checked;
  if (!await askConfirm(on ? `Save the settings? Members can convert at 1 AKP = ${rateText(rate)} aUEC.`
    : 'Save the settings? Conversions will be switched off for members.')) return;
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  msg.textContent = 'Saving…';
  const code = state.code;
  try {
    await rpc(code, 'save_conversion_settings', { p_direction: CONVERSION, p_enabled: on, p_rate: rate, p_min: min, p_max: max });
    if (code !== state.code) return;
    msg.textContent = 'Conversion settings saved.';
    $('status').textContent = 'Conversion settings saved.';
    renderConversionsAdmin(code);
  } catch (err) {
    if (code === state.code) msg.textContent = 'Not saved: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
// The same reference is reused until the server confirms, even after a reload,
// so retrying a grant can never pay twice.
function grantReference(key) {
  try {
    const stored = JSON.parse(sessionStorage.getItem(GRANT_STORE));
    if (stored && stored.key === key) return stored.id;
  } catch (e) { /* ignore */ }
  const id = crypto.randomUUID();
  try { sessionStorage.setItem(GRANT_STORE, JSON.stringify({ key, id })); } catch (e) { /* ignore */ }
  return id;
}
$('grant-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.elements;
  const value = f.amount.value.trim();
  const reason = f.reason.value.trim();
  const ids = [...grantSelected].sort();
  if (!/^-?[1-9][0-9]*$/.test(value)) { $('status').textContent = 'Enter a whole number different from 0.'; return; }
  if (!reason) { $('status').textContent = 'Enter a reason.'; return; }
  if (!ids.length) { $('status').textContent = 'Select at least one member.'; return; }
  const names = grantMembers.filter(m => grantSelected.has(m.id)).map(m => m.handle);
  const who = names.length > 5 ? names.length + ' members' : names.join(', ');
  const verb = value > 0 ? `Give ${formatNumber(value)} AKP to each of: ` : `Remove ${formatNumber(-value)} AKP from each of: `;
  if (!await askConfirm(verb + who + '?')) return;
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Saving…';
  const code = state.code;
  try {
    const result = await api.grantAkp({
      code, member_ids: ids, amount: value, reason,
      client_id: grantReference(JSON.stringify([state.user.handle, ids, value, reason])),
    });
    try { sessionStorage.removeItem(GRANT_STORE); } catch (err) { /* ignore */ }
    if (code !== state.code) return;
    resetGrantForm();
    $('status').textContent = result.repeated ? 'AKP were already applied. Nothing was added twice.' : 'AKP updated.';
    refreshUser();
    renderAdmin();
  } catch (err) {
    if (code === state.code) {
      $('status').textContent = 'Not confirmed: ' + err.message + '. Check the movements before trying again.';
    }
  } finally {
    button.disabled = false;
  }
});
// ---------- Party Logs: the logs of events and sessions sent from the desktop app (needs 18_org_trade_rework.sql) ----------
const timeText = value => new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function logDuration(from, to) {
  const seconds = Math.max(0, Math.round((new Date(to) - new Date(from)) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}
function logEntryNode(e) {
  const row = el('div', undefined, 'log-entry');
  let text;
  if (e.type === 'mission') {
    text = `Mission ${e.status || ''}: ${e.title || ''}`;
  } else {
    const what = { added: 'added', removed: 'removed', reset: 'reset', sent: 'sent to the Org' }[e.kind] ||
      (Number(e.delta) > 0 ? '+' + e.delta : String(e.delta));
    text = `${e.name} ${what}` + (e.total !== undefined && e.total !== null ? ` (total ${e.total})` : '');
  }
  const people = e.present || e.members || [];
  row.append(el('span', timeText(e.time), 'mono'), el('span', text),
    people.length ? el('small', (e.type === 'mission' ? 'Members: ' : 'Present: ') + people.join(', '), 'muted') : '');
  return row;
}
async function openLog(id) {
  const code = state.code;
  try {
    const log = await rpc(code, 'event_log_get', { p_id: id });
    if (code !== state.code) return;
    const when = new Date(log.started_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    const people = (log.members || []).map(m => `${m.name} ${m.role ? '(' + m.role + ') ' : ''}${logDuration(0, (m.seconds || 0) * 1000)}`);
    const raw = el('details');
    const pre = el('pre', log.report, 'log-pre');
    raw.append(el('summary', 'Full report'), pre);
    $('detail-body').replaceChildren(...[
      el('h2', (log.kind === 'session' ? 'Solo session' : 'Party event') + ' · ' + when),
      el('p', `${logDuration(log.started_at, log.ended_at)} · sent by ${log.by}` + (log.leader ? ` · leader ${log.leader}` : ''), 'muted'),
      people.length ? el('p', 'Party: ' + people.join(' · '), 'description') : null,
      el('h3', 'Timeline'),
      ...((log.entries || []).length ? log.entries.map(logEntryNode) : [el('p', 'No extras or missions were logged.', 'muted')]),
      raw,
    ].filter(Boolean));
    $('detail').showModal();
  } catch (err) {
    $('status').textContent = err.message;
  }
}
function logCard(x) {
  const open = el('button', 'View log');
  open.type = 'button';
  open.onclick = () => openLog(x.id);
  const when = new Date(x.started_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  return card(el('h3', (x.kind === 'session' ? 'Solo session' : 'Party event') + ' · ' + when),
    el('p', `${logDuration(x.started_at, x.ended_at)} · ${plural(x.members, 'member', 'members')} · ` +
      `${plural(x.extras, 'extra', 'extras')} · ${plural(x.missions, 'mission', 'missions')}`, 'muted'),
    el('p', 'Sent by ' + x.by + (x.leader ? ' · leader ' + x.leader : ''), 'muted'), open, ownLogCheck(x));
}
// ---------- Party Logs: delete my own logs (needs patch_03_event_log_delete.sql) ----------
// Only the logs of the person who is signed in can be deleted (the server repeats the check). It cannot be undone.
const logSelected = new Set(); // ids of my logs ticked in the list
let logDeleteBusy = false;
let logDeleteSelectedButton = null;
(() => {
  const css = document.createElement('style');
  css.textContent = '.log-tools{grid-column:1/-1;display:grid;gap:8px;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}' +
    '.log-tools p{margin:0}.log-tools .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.log-tools input[type=number]{width:7rem}' +
    '.card label.check{display:inline-flex;gap:6px;align-items:center;margin:6px 0 0}';
  document.head.append(css);
})();
function refreshLogTools() {
  if (!logDeleteSelectedButton) return;
  logDeleteSelectedButton.textContent = `Delete selected (${logSelected.size})`;
  logDeleteSelectedButton.disabled = !logSelected.size;
}
// A tick box on my own logs; null for the logs of other people.
function ownLogCheck(x) {
  if (!x.is_own) return null;
  const box = el('input');
  box.type = 'checkbox';
  box.checked = logSelected.has(x.id);
  box.dataset.logId = x.id;
  box.setAttribute('aria-label', 'Select this log to delete it');
  box.onchange = () => {
    if (box.checked) logSelected.add(x.id); else logSelected.delete(x.id);
    refreshLogTools();
  };
  const label = el('label', undefined, 'check');
  label.append(box, el('span', 'Select to delete'));
  return label;
}
async function runLogDelete(bar, send) {
  if (logDeleteBusy) return;
  logDeleteBusy = true;
  bar.querySelectorAll('button, input').forEach(b => { b.disabled = true; });
  $('status').textContent = 'Deleting…';
  const code = state.code;
  try {
    const result = await send(code);
    if (code !== state.code) return;
    logSelected.clear();
    $('status').textContent = `Logs deleted: ${formatNumber(result.deleted)}. You have ${formatNumber(result.remaining)} left.`;
    renderLogs();
  } catch (err) {
    if (code === state.code) {
      $('status').textContent = /could not find the function/i.test(err.message)
        ? 'Run patch_03_event_log_delete.sql in Supabase to delete logs.' : 'Not deleted: ' + err.message;
      bar.querySelectorAll('button, input').forEach(b => { b.disabled = false; });
      refreshLogTools();
    }
  } finally {
    logDeleteBusy = false;
  }
}
// The bar above the list: only when the list has logs of mine.
function logTools(list) {
  const mine = list.filter(x => x.is_own);
  if (!mine.length) return null;
  const bar = el('div', undefined, 'log-tools');
  bar.append(el('p', `${plural(mine.length, 'log', 'logs')} of yours in this list. Up to 300 logs are kept per member; the list shows the latest 100.`, 'muted'));
  const pick = el('div', undefined, 'row');
  const all = el('button', 'Select all mine');
  all.type = 'button';
  all.onclick = () => {
    mine.forEach(x => logSelected.add(x.id));
    $('logs-list').querySelectorAll('input[data-log-id]').forEach(b => { b.checked = true; });
    refreshLogTools();
  };
  const none = el('button', 'Clear selection');
  none.type = 'button';
  none.onclick = () => {
    logSelected.clear();
    $('logs-list').querySelectorAll('input[data-log-id]').forEach(b => { b.checked = false; });
    refreshLogTools();
  };
  const del = el('button', 'Delete selected (0)', 'danger');
  del.type = 'button';
  del.disabled = true;
  logDeleteSelectedButton = del;
  del.onclick = async () => {
    const ids = [...logSelected];
    if (!ids.length) return;
    if (!await askConfirm(`Delete ${plural(ids.length, 'log', 'logs')}? This cannot be undone.`)) return;
    runLogDelete(bar, code => rpc(code, 'delete_event_logs', { p_ids: ids }));
  };
  pick.append(all, none, del);
  const old = el('div', undefined, 'row');
  const days = el('input');
  Object.assign(days, { type: 'number', min: '1', max: '3650', step: '1', value: '30' });
  days.setAttribute('aria-label', 'Days');
  const oldButton = el('button', 'Delete my logs older than these days', 'danger');
  oldButton.type = 'button';
  oldButton.onclick = async () => {
    const n = days.value.trim();
    if (!/^[1-9][0-9]{0,3}$/.test(n) || Number(n) > 3650) { $('status').textContent = 'Enter a number of days from 1 to 3650.'; days.focus(); return; }
    if (!await askConfirm(`Delete all your logs that started more than ${n} days ago? This includes logs that are not in this list. This cannot be undone.`)) return;
    runLogDelete(bar, code => rpc(code, 'clear_my_event_logs', { p_older_than_days: Number(n) }));
  };
  const everything = el('button', 'Delete all my logs', 'danger');
  everything.type = 'button';
  everything.onclick = async () => {
    if (!await askConfirm('Delete ALL your logs? This cannot be undone.')) return;
    if (!await askConfirm('Are you sure? Every log you sent will be deleted, also the ones that are not in this list.')) return;
    runLogDelete(bar, code => rpc(code, 'clear_my_event_logs', { p_older_than_days: 0 }));
  };
  old.append(el('span', 'Older than'), days, el('span', 'days'), oldButton, everything);
  bar.append(pick, old);
  return bar;
}
async function renderLogs() {
  const code = state.code;
  const id = ++renderId;
  const box = $('logs-list');
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const list = await rpc(code, 'event_log_list');
    if (id !== renderId) return;
    logSelected.clear();
      logDeleteSelectedButton = null;
      box.replaceChildren(...(list.length ? [logTools(list), ...list.map(logCard)].filter(Boolean)
      : [el('p', 'No logs yet. In the desktop app, finish an event or session and press "Send to web".', 'muted')]));
  } catch (err) {
    if (id !== renderId) return;
    box.replaceChildren(el('p', /could not find the function|not found/i.test(err.message)
      ? 'Party Logs are not set up in this portal yet (18_org_trade_rework.sql).' : 'Could not load: ' + err.message, 'muted'));
  }
}
// ---------- Sales to the organization ----------
let buyList = []; // what the Org is buying now: priority and mission of each item
let tradeMode = 'sell'; // 'sell' = Add to Vault (server kind 'sell'), 'buy' = Buy from Org
let tradeGroup = 'wikelo'; // tab shown in the window
let tradeCart = []; // [{ id, qty }] items chosen in the window
function updateHeader() {
  const unread = (state.user && state.user.unread_notifications) || 0;
  $('bell').hidden = !state.user;
  // Admins open the Admin menu; a reviewer who is not an admin goes straight to Review sales.
  $('admin-nav').hidden = !(state.user && (state.user.is_admin || state.user.can_review));
  $('admin-nav').dataset.tab = state.user && state.user.is_admin ? 'admin_akp' : 'review';
  $('bell-count').hidden = !unread;
  $('bell-count').textContent = unread;
  $('bell').setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
  const isMember = !!(state.user && state.user.is_member);
  $('who').hidden = !state.user;
  $('who').replaceChildren(...(state.user ? [
    el('span', state.user.handle || 'New user'),
    isMember ? el('span', formatNumber(state.user.points_balance) + ' AKP', 'akp balance')
             : el('span', 'External', 'muted'),
  ] : []));
  $('who').disabled = !isMember;
  $('who').title = isMember ? 'Open the wallet' : '';
  const pending = state.user && state.user.can_review && state.user.pending_reviews;
  const suffix = pending ? ' (' + state.user.pending_reviews + ')' : '';
  $('review-tab').textContent = 'Review sales' + suffix;
  $('admin-nav').textContent = 'Admin' + suffix;
  // Permissions may have changed after a refresh.
  if (state.view === 'shop') updateTabs();
}
// Reloads balance, permissions and the pending counter.
async function refreshUser() {
  const code = state.code;
  try {
    const user = await api.me(code);
    if (code !== state.code) return;
    state.user = user;
    updateHeader();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
// Same rounding as the server: each line becomes whole AKP.
const lineValue = (quantity, unitPrice) =>
  Math.round(Math.round(Number(quantity) * 100) * Math.round(Number(unitPrice) * 100) / 10000);
// ---------- Add to Vault / Buy from Org: one floating window ----------
const SELL_TABS = [['operation', 'Operation Assets'], ['wikelo', 'Wikelo Items'], ['crafted', 'Crafted Items']];
const BUY_TABS = [['wikelo', 'Wikelo Items'], ['crafted', 'Crafted Items']];
const tradeTabs = () => (tradeMode === 'buy' ? BUY_TABS : SELL_TABS);
// What the window offers in a tab. Selling: what the Org is buying (never Ores / Gems). Buying: what is in stock.
// Level of an item of the Add to Vault list (priority_level comes from patch 08; before it, the old flag is P1).
const buyLevel = b => { const n = Number(b && b.priority_level); return n >= 1 && n <= 3 ? n : (b && b.priority ? 1 : 3); };
function tradePool(group) {
  if (group === 'services') return [];
  const info = new Map(buyList.map(i => [i.id, i]));
  const base = tradeMode === 'buy'
    ? vaultTotals.filter(x => x.vault_group === group && Number(x.stock) > 0 && hasPrice(x.akp_price))
    : vaultTotals.filter(x => x.vault_group === group && x.vault_group !== 'ores_gems' && x.sellable);
  return base.map(x => {
    const b = info.get(x.id) || {};
    return { ...x, stock: Number(x.stock), priority: !!b.priority, level: buyLevel(b), mission: b.mission || null };
  }).sort((a, b) => (a.level - b.level) || a.item_name.localeCompare(b.item_name));
}
const tradeItem = id => {
  const x = vaultTotals.find(v => v.id === id);
  const b = buyList.find(i => i.id === id) || {};
  return x ? { ...x, stock: Number(x.stock), priority: !!b.priority, level: buyLevel(b), mission: b.mission || null } : null;
};
// Every item counts in whole units / SCU: only whole numbers from 1 to 1,000,000.
const readQty = text => {
  const t = String(text).trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 1000000 ? n : null;
};
// An item with no AKP price but with an aUEC price is sold for aUEC: it gives no AKP (needs patch_05_sell_auec_items.sql).
const paysAuec = item => !!item && !hasPrice(item.akp_price) && hasPrice(item.auec_price);
const lineAuec = (quantity, unitAuec) => Math.round(Math.round(Number(quantity) * 100) * Number(unitAuec) / 100);
function tradeAuecTotal() {
  let total = 0;
  tradeCart.forEach(c => {
    const item = tradeItem(c.id);
    const qty = readQty(c.qty);
    if (paysAuec(item) && qty) total += lineAuec(qty, item.auec_price);
  });
  return total;
}
function tradeTotal() {
  let total = 0;
  tradeCart.forEach(c => {
    const item = tradeItem(c.id);
    const qty = readQty(c.qty);
    if (item && qty && hasPrice(item.akp_price)) total += lineValue(qty, item.akp_price);
  });
  return total;
}
function drawTradeTotal() {
  const buying = tradeMode === 'buy';
  const total = tradeTotal();
  const have = state.user && state.user.points_balance;
  const short = buying && have !== undefined && have !== null && total > Number(have);
  const auecTotal = buying ? 0 : tradeAuecTotal();
  const parts = [];
  if (total || !auecTotal) parts.push(el('span', formatNumber(total) + ' AKP', 'akp'));
  if (auecTotal) {
    if (parts.length) parts.push(el('span', ' + '));
    parts.push(el('span', formatNumber(auecTotal) + ' aUEC', 'akp'), el('span', ' (no AKP for the aUEC items)', 'muted'));
  }
  $('trade-total').replaceChildren(el('span', buying ? 'Estimated cost: ' : 'Estimated total: '),
    ...parts,
    buying && have !== undefined && have !== null
      ? el('span', ` · you have ${formatNumber(have)} AKP` + (short ? ' (not enough)' : ''), short ? 'vwarn' : 'muted') : '');
  return total;
}
function drawTradeShell() {
  const buying = tradeMode === 'buy';
  $('trade-title').textContent = buying ? 'Buy from Org' : 'Add to Vault';
  $('trade-help').textContent = buying
    ? 'You pay the Item list price in AKP. An admin hands the items over from their own vault stock and approves it: the AKP leave your balance then.'
    : 'Only what the Org is buying is shown. The Org pays a fixed AKP price. A reviewer confirms the delivery and enters where the items are. Quantities are whole units / SCU. Items that only have an aUEC price are paid in aUEC in game: they give no AKP.';
  $('trade-cart-title').textContent = buying ? 'Buying' : 'Adding to the vault';
  $('trade-notes-label').textContent = buying ? 'Notes (where to meet, when you are online)' : 'Notes (quality, delivery location, availability)';
  $('trade-submit').textContent = buying ? 'Send purchase order' : 'Add to Vault';
}
// Short text under the dropdown: loading, errors, or why there is nothing to pick.
function tradeNote(text, warn) {
  $('trade-empty').textContent = text || '';
  $('trade-empty').className = warn ? 'vwarn' : 'muted';
}
const tradeOption = (item, buying) => {
  const text = `${item.level < 3 ? 'P' + item.level + ' · ' : ''}${item.item_name}${item.quality_min ? ' · ' + qualityText(item.quality_min) : ''} · ${paysAuec(item) ? formatNumber(item.auec_price) + ' aUEC' : amount(item.akp_price) + ' AKP'}/${perUnit(item.unit)}` +
    (buying ? ` · ${qtyText(item.stock, item.unit)} in stock` : '') +
    (item.mission ? (String(item.mission).startsWith('Restock') ? ' · Restock' : ' · Mission') : '');
  const option = new Option(text, item.id);
  option.title = item.item_name;
  return option;
};
function drawTrade() {
  drawTradeShell();
  const tabs = tradeTabs();
  if (!tabs.some(t => t[0] === tradeGroup)) tradeGroup = tabs[0][0];
  $('trade-tabs').replaceChildren(...tabs.map(([group, label]) => {
    const b = el('button', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(group === tradeGroup));
    b.onclick = () => { tradeGroup = group; drawTrade(); };
    return b;
  }));
  const pool = tradePool(tradeGroup);
  const buying = tradeMode === 'buy';
  // The dropdown lists what is not in the order yet; choosing an item adds it below.
  const added = new Set(tradeCart.map(c => c.id));
  const available = pool.filter(item => !added.has(item.id));
  const pick = $('trade-pick');
  pick.replaceChildren(new Option(available.length ? `Choose an item to add… (${available.length})` : 'Nothing to add', ''),
    ...available.map(item => tradeOption(item, buying)));
  pick.value = '';
  pick.disabled = !available.length;
  tradeNote(!pool.length
    ? (buying ? 'Nothing in stock in this category.' : 'The Org is not buying anything in this category right now.')
    : !available.length ? 'You added every item of this category.' : '');
  // The chosen items, with their quantities.
  $('trade-lines').replaceChildren(...(tradeCart.length ? tradeCart.map(c => {
    const item = tradeItem(c.id);
    const row = el('div', undefined, 'trade-line');
    const qty = el('input');
    Object.assign(qty, { type: 'number', min: '1', max: '1000000', step: '1', inputMode: 'numeric', placeholder: 'Quantity', value: c.qty });
    // No decimals: the keys that write them are ignored (the wheel and the arrows already move by 1).
    qty.addEventListener('keydown', e => { if (['.', ',', 'e', 'E', '+', '-'].includes(e.key)) e.preventDefault(); });
    qty.setAttribute('aria-label', 'Quantity of ' + (item ? item.item_name : ''));
    const value = el('span', '—', 'muted');
    const refresh = () => {
      const q = readQty(c.qty);
      const bad = c.qty !== '' && q === null;
      value.textContent = q && item ? (paysAuec(item) ? formatNumber(lineAuec(q, item.auec_price)) + ' aUEC' : formatNumber(lineValue(q, item.akp_price)) + ' AKP') : bad ? 'invalid' : '—';
      value.className = q ? 'akp' : bad ? 'vwarn' : 'muted';
      if (buying && item && q && q > item.stock) value.textContent += ` · only ${amount(item.stock)}`;
    };
    qty.addEventListener('input', () => { c.qty = qty.value; refresh(); drawTradeTotal(); drawSharePreview(); });
    const remove = el('button', '✕');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + (item ? item.item_name : 'item'));
    remove.onclick = () => { tradeCart = tradeCart.filter(x => x !== c); drawTrade(); };
    const name = el('span', item ? item.item_name + (item.quality_min ? ` (${qualityText(item.quality_min)})` : '') : 'Unknown item');
    if (!buying && tradeLineInMission(c.id)) name.append(' ', el('span', 'In mission', 'mission-chip'));
    row.append(name, qty, value, remove);
    refresh();
    return row;
  }) : [el('p', buying ? 'Choose the items you want to buy in the list above.' : 'Choose the items you are adding to the vault in the list above.', 'muted')]));
  drawTradeTotal();
  drawTradeExtras();
  $('trade-submit').disabled = !tradeCart.length;
}
// opts.takeId: the take of an individual mission this delivery is for (its items are added to the order).
async function openTrade(mode, itemId, opts = {}) {
  if (!state.user || !state.user.is_member || $('trade-dialog').open) return;
  if ($('detail').open) $('detail').close();
  const code = state.code;
  tradeMode = mode;
  tradeCart = [];
  resetTradeExtras();
  $('trade-form').reset();
  $('trade-msg').textContent = '';
  drawTradeShell();
  $('trade-pick').replaceChildren(new Option('Loading…', ''));
  $('trade-pick').disabled = true;
  tradeNote('');
  $('trade-lines').replaceChildren();
  $('trade-submit').disabled = true;
  $('trade-dialog').showModal();
  try {
    const [totals, buying] = await Promise.all([
      fetchVault(code),
      mode === 'sell' ? api.getBuyList(code) : Promise.resolve(buyList),
    ]);
    if (code !== state.code) return;
    vaultTotals = totals;
    buyList = buying;
    if (mode === 'sell') {
      await loadTradeExtras(code);
      if (code !== state.code) return;
    }
    const pre = itemId ? tradeItem(itemId) : null;
    if (pre && tradePool(pre.vault_group).some(i => i.id === pre.id)) {
      tradeGroup = pre.vault_group;
      tradeCart.push({ id: pre.id, qty: '' });
    } else {
      // The first tab that has something to offer.
      tradeGroup = (tradeTabs().find(t => tradePool(t[0]).length) || tradeTabs()[0])[0];
    }
    if (mode === 'sell' && opts.takeId) chooseTradeMission(opts.takeId);
    drawTrade();
    const qty = $('trade-lines').querySelector('input');
    if (qty) qty.focus();
  } catch (err) {
    if (code === state.code) {
      $('trade-pick').replaceChildren(new Option('Nothing to add', ''));
      tradeNote(err.message, true);
    }
  }
}
$('trade-close').onclick = () => $('trade-dialog').close();
// Choosing an item in the dropdown adds it to the order and puts the cursor in its quantity.
$('trade-pick').addEventListener('change', () => {
  const id = $('trade-pick').value;
  if (!id || tradeCart.some(c => c.id === id)) return;
  if (tradeCart.length >= 20) {
    $('trade-msg').textContent = 'An order can have up to 20 items.';
    $('trade-pick').value = '';
    return;
  }
  $('trade-msg').textContent = '';
  tradeCart.push({ id, qty: '' });
  drawTrade();
  const inputs = $('trade-lines').querySelectorAll('input');
  if (inputs.length) inputs[inputs.length - 1].focus();
});
$('trade-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('trade-msg');
  const lines = [];
  for (const c of tradeCart) {
    const item = tradeItem(c.id);
    const qty = readQty(c.qty);
    if (!item || !qty) { msg.textContent = `Enter a whole quantity between 1 and 1,000,000 for ${item ? item.item_name : 'every item'}.`; return; }
    if (tradeMode === 'buy' && qty > item.stock) { msg.textContent = `There is only ${amount(item.stock)} ${item.unit} of ${item.item_name} in the vault.`; return; }
    lines.push({ item_id: c.id, quantity: String(qty) });
  }
  if (!lines.length) { msg.textContent = 'Choose at least one item.'; return; }
  const missionProblem = tradeMissionProblem();
  if (missionProblem) { msg.textContent = missionProblem; return; }
  const total = tradeTotal();
  if (tradeMode === 'buy' && total > Number(state.user.points_balance || 0)) { msg.textContent = `Not enough AKP: this order costs ${formatNumber(total)} AKP and you have ${formatNumber(state.user.points_balance || 0)}.`; return; }
  const button = $('trade-submit');
  button.disabled = true;
  msg.textContent = 'Submitting…';
  const code = state.code;
  const kind = tradeMode;
  try {
    const extra = kind === 'sell' ? { participants: [...tradeShare], take_id: tradeTake ? tradeTake.take.id : null } : {};
    await api.createTrade(code, { kind, lines, notes: e.target.elements.notes.value, total, ...extra });
    if (code !== state.code) return;
    const forMission = kind === 'sell' && tradeTake ? tradeTake.title : '';
    $('trade-dialog').close();
    tradeCart = [];
    resetTradeExtras();
    $('status').textContent = kind === 'buy' ? 'Purchase order sent for review.'
      : 'Add to Vault delivery sent for review.' + (forMission ? ` Mission: ${forMission} (an admin approves it).` : '');
    state.view = 'home';
    render();
  } catch (err) {
    // Prices or stock may have changed: load them again so the new total can be reviewed.
    msg.textContent = 'Could not submit: ' + err.message;
    if (/prices changed|from the list|in the vault|not buying/.test(err.message)) {
      try {
        const [totals, buying] = await Promise.all([fetchVault(code), api.getBuyList(code)]);
        vaultTotals = totals; buyList = buying; tradeCart = tradeCart.filter(c => tradeItem(c.id)); drawTrade();
      } catch (e2) { /* the message above stays */ }
    }
    button.disabled = !tradeCart.length;
  }
});
// The quality an item asks for, found by its name in the vault totals that were loaded (members and reviewers).
const qualityOfName = name => {
  const found = vaultTotals.find(v => String(v.item_name).toLowerCase() === String(name).toLowerCase());
  return found ? qualityText(found.quality_min) : '';
};
// "1,200 AKP", "75,000 aUEC (no AKP for these items)" or both.
const saleTotalText = sale => {
  const auec = Number(sale.total_auec || 0);
  const akp = Number(sale.total) > 0 || !auec ? formatNumber(sale.total) + ' AKP' : '';
  return akp + (auec ? (akp ? ' + ' : '') + formatNumber(auec) + ' aUEC (no AKP for these items)' : '');
};
function saleSummary(sale) {
  const list = el('ul');
  list.append(...sale.lines.map(l => el('li', `${l.item_name}: ${formatNumber(l.quantity)} ${l.unit}` +
    (l.line_auec !== null && l.line_auec !== undefined ? ` × ${formatNumber(l.unit_auec)} aUEC = ${formatNumber(l.line_auec)} aUEC (no AKP)`
      : l.line_akp === null ? '' : ` × ${amount(l.unit_price)} AKP = ${formatNumber(l.line_akp)} AKP`) +
    (qualityOfName(l.item_name) ? ` · Quality ${qualityOfName(l.item_name)}` : '') +
    (l.for_mission ? ' · in mission' : ''))));
  return [
    sale.kind === 'buy' ? el('p', 'Purchase from the Org', 'status-pending') : null,
    sale.mission ? el('p', 'For the mission: ' + sale.mission.title, 'mission-for') : null,
    el('p', new Date(sale.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
    list,
    sale.status === 'pending' ? el('p', sale.total === null
      ? 'Sent before fixed prices: it can only be rejected.' : 'Total: ' + saleTotalText(sale),
    sale.total === null ? 'status-pending' : 'akp') : null,
    sale.notes ? el('p', 'Notes: ' + sale.notes, 'description') : null,
    sale.kind !== 'buy' && sale.status === 'approved' && sale.location ? el('p', 'Delivered at: ' + sale.location, 'muted') : null,
    participantsLine(sale),
  ];
}
function saleCard(sale) {
  const status = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected' }[sale.status] || sale.status;
  const shared = sale.kind !== 'buy' && (sale.participants || []).length > 1;
  return card(el('h3', (sale.is_own === false ? 'Shared with you by ' + sale.seller + ' · ' : '') + status, 'status-' + sale.status), ...saleSummary(sale),
    sale.status === 'approved' ? (shared && sale.my_akp !== undefined
      ? el('p', 'Your part: ' + mySaleAmount(sale), 'akp')
      : Number(sale.awarded_akp) === 0 ? el('p', 'No AKP paid (aUEC items)', 'muted')
        : el('p', (sale.kind === 'buy' ? '-' : '+') + formatNumber(sale.awarded_akp) + ' AKP', 'akp')) : null,
    sale.reviewer ? el('p', 'Reviewed by: ' + sale.reviewer, 'muted') : null,
    sale.review_note ? el('p', 'Reviewer note: ' + sale.review_note) : null);
}
function reviewCard(sale) {
  const buying = sale.kind === 'buy';
  const note = el('input');
  note.maxLength = 500;
  const noteLabel = el('label', 'Note (required to reject)');
  noteLabel.append(note);
  // Where the items are now: required to approve a sale. They enter the Vault in your hands at that place.
  const place = el('input');
  Object.assign(place, { maxLength: 100, placeholder: 'For example: Port Olisar, Hangar 3' });
  place.setAttribute('aria-label', 'Location of the items');
  const placeLabel = el('label', 'Location (required): where the items are now', 'sale-loc');
  placeLabel.append(place);
  const approve = el('button', buying ? 'Hand over and approve' : 'Approve', 'primary');
  approve.hidden = sale.total === null;
  const reject = el('button', 'Reject');
  const actions = el('div', undefined, 'toolbar');
  actions.append(approve, reject);
  const own = sale.is_own;
  // A mission delivery can only be reviewed by an admin (the server checks it too).
  const blocked = sale.can_review === false;
  if (blocked) approve.hidden = reject.hidden = true;
  const send = async decision => {
    const location = place.value.trim();
    if (decision === 'reject' && !note.value.trim()) {
      $('status').textContent = 'Add a note explaining the rejection.';
      return;
    }
    if (decision === 'approve' && !buying && location.length < 2) {
      $('status').textContent = 'Enter the location of the items.';
      place.focus();
      return;
    }
    if (decision === 'approve' && buying && own) {
      $('status').textContent = 'Another admin must hand over and approve your purchase.';
      return;
    }
    const question = decision === 'reject' ? `Reject the ${buying ? 'purchase' : 'sale'} from ${sale.seller}?`
      : buying
        ? `Hand over these items to ${sale.seller}? They leave YOUR vault stock and ${sale.seller} pays ${formatNumber(sale.total)} AKP.`
        : `Confirm you received everything? ${splitText(sale)} The items go to your vault stock at "${location}".` +
          (sale.mission ? ` This delivery is for the mission "${sale.mission.title}": it may complete it and pay its reward.` : '') +
          (own ? ' You are the seller: this is your own sale.' : '');
    if (!await askConfirm(question)) return;
    approve.disabled = reject.disabled = true;
    const code = state.code;
    try {
      await rpc(code, 'review_sale', {
        p_sale_id: sale.id, p_decision: decision, p_note: note.value, p_location: buying ? null : location,
      });
      if (code !== state.code) return;
      $('status').textContent = decision === 'approve' ? 'Order approved.' : 'Order rejected.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      approve.disabled = reject.disabled = false;
    }
  };
  approve.onclick = () => send('approve');
  reject.onclick = () => send('reject');
  const parts = [el('h3', (buying ? 'Purchase order from ' : 'Add to Vault from ') + sale.seller), ...saleSummary(sale)];
  if (blocked) parts.push(el('p', 'Mission delivery: only an admin can approve or reject it.', 'vwarn'));
  else if (sale.mission) parts.push(el('p', 'Mission delivery: only admins can review it.', 'muted'));
  if (own) parts.push(el('p', buying ? 'This is your own purchase: another admin has to approve it.'
    : 'This is your own sale: you can review it yourself. It is recorded in the Change log.', 'muted'));
  if (blocked) return card(...parts);
  if (buying) parts.push(el('p', 'The items must be in your own vault stock: they leave it when you approve.', 'muted'));
  else parts.push(placeLabel);
  return card(...parts, noteLabel, actions);
}
const dateText = value => new Date(value).toLocaleString('en-GB',
  { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
async function upcomingEvents() {
  const code = state.code;
  const isMember = state.user && state.user.is_member;
  const lists = await Promise.all([api.getEvents(), isMember ? api.getMemberEvents(code) : []]);
  return lists.flat()
    .filter(x => new Date(x.ends_at || x.starts_at) >= new Date())
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
}
// Opens the full event in the same dialog the listings use.
function openEvent(x) {
  const parts = [
    image(x.image_url, x.title, 'detail-image'),
    el('p', dateText(x.starts_at), 'price'),
    el('h2', x.title),
    x.description ? el('p', x.description, 'description') : null,
    x.location ? el('p', x.location, 'muted') : null,
  ];
  $('detail-body').replaceChildren(...parts.filter(Boolean));
  $('detail').showModal();
}
// Wide event banner for the home page: event image as background, title, date and time on the left,
// description framed in the middle.
function homeEventCard(x, size) {
  const start = new Date(x.starts_at);
  const node = document.createElement('article');
  node.className = 'hev' + (size ? ' ' + size : '');
  const bg = x.image_url ? image(x.image_url, '', 'hev-bg') : null;
  if (bg) node.append(bg);
  const info = el('div', undefined, 'hev-info');
  if (start <= new Date()) info.append(el('span', 'Happening now', 'hev-live'));
  info.append(
    el('h3', x.title, 'hev-title'),
    el('p', start.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
      .replace(',', '').toUpperCase(), 'hev-date'),
    el('p', start.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ' | ' +
      start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), 'hev-time'));
  if (x.location) info.append(el('p', x.location, 'hev-where'));
  const more = el('button', 'View details', 'hev-btn');
  more.type = 'button';
  more.onclick = () => {
    $('detail-body').replaceChildren(...[
      eventImage(x),
      el('h2', x.title),
      el('p', dateText(x.starts_at), 'akp'),
      x.location ? el('p', x.location, 'muted') : null,
      x.description ? el('p', x.description, 'description') : null,
    ].filter(Boolean));
    $('detail').showModal();
  };
  info.append(more);
  const desc = el('div', undefined, 'hev-desc');
  if (x.description) desc.append(el('p', x.description));
  node.append(info, desc);
  return node;
}
// Wide card, same structure as the service listings (see imageCard):
// image behind, text on the dark left half.
function eventCard(x) {
  const now = new Date(x.starts_at) <= new Date();
  const open = el('button', 'View details');
  open.onclick = () => openEvent(x);
  const header = el('div', undefined, 'listing-title');
  const title = el('h3', x.title);
  title.title = x.title;
  header.append(title);
  const actions = el('div', undefined, 'listing-actions');
  actions.append(open);
  const content = el('div', undefined, 'listing-body');
  content.append(...[
    listingLine(el('span', (now ? 'Happening now · ' : '') + dateText(x.starts_at)), 'akp'),
    x.description ? el('p', x.description, 'summary') : null,
    x.location ? listingLine(el('span', x.location), 'muted') : null,
  ].filter(Boolean), actions);
  const node = card(header, content);
  node.classList.add('listing', 'clickable', 'event-wide');
  const bg = image(x.image_url, '', 'card-bg');
  if (bg) node.prepend(bg);
  node.addEventListener('click', e => { if (!e.target.closest('a, button')) openEvent(x); });
  return node;
}
const eventImage = x => image(x.image_url, '', 'event-image');
function render() {
  const isMember = !!(state.user && state.user.is_member);
  // Events and Members are managed from Admin now; the old pages are gone.
  if (['events', 'members'].includes(state.view)) state.view = 'home';
  // Only members use the vault, the shop, missions and their account.
  // Missions is not a page any more: going there opens its window over My Account.
  let showMissions = false;
  if (state.view === 'missions') { state.view = 'home'; showMissions = isMember; }
  if (['vault', 'shop'].includes(state.view) && !isMember) state.view = 'home';
  // Visitors see the landing page; My Account is only for people who signed in.
  if (!state.user && state.view === 'home') state.view = 'landing';
  if (state.user && state.view === 'landing') state.view = 'home';
  if (LEGACY_TABS[state.tab]) state.tab = LEGACY_TABS[state.tab];
  if (state.tab === 'custom' && !CUSTOM_SERVICE_ENABLED) state.tab = 'services';
  if ((ADMIN_TABS.includes(state.tab) || state.tab === 'publish') && !(state.user && state.user.is_admin)) {
    state.tab = 'wikelo';
  }
  // Admins review too (they are reviewers by role): Review sales stays inside Admin instead of sending them to the shop.
  if (state.tab === 'review' && !(state.user && (state.user.can_review || state.user.is_admin))) state.tab = 'wikelo';
  if (state.tab === 'admin_logs' && !(state.user && state.user.is_admin)) state.tab = 'wikelo';
  // A request opened from My movements closes when it changes something.
  if (detailRequest) { detailRequest = false; $('detail').close(); }
  document.querySelectorAll('[data-member]').forEach(n => { n.hidden = !isMember; });
  document.querySelectorAll('[data-user]').forEach(n => { n.hidden = !state.user; });
  document.querySelectorAll('[data-visitor]').forEach(n => { n.hidden = !!state.user; });
  document.querySelectorAll('[data-admin]').forEach(n => { n.hidden = !(state.user && state.user.is_admin); });
  document.querySelectorAll('[data-page]').forEach(n => { n.hidden = n.dataset.page !== state.view; });
  document.querySelectorAll('#nav button').forEach(b => {
    const current = b.dataset.view === state.view &&
      (state.view !== 'shop' || b.dataset.section === SECTIONS[state.tab]);
    if (current) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  // Landing and About us live in the AzKz menu: visitors have nothing left in the bar, so it is hidden.
  $('nav').hidden = !state.user;
  $('menu-toggle').hidden = !state.user;
  document.querySelectorAll('#brand-menu button').forEach(b => {
    if (b.dataset.view === state.view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('discord-login').hidden = true; // the only Discord sign-in button is the one of the landing page
  $('code-toggle').hidden = !!state.user;
  if (state.user) $('login').hidden = true;
  // Manual sign-in (testing): only offered while the database switch is on.
  $('manual-toggle').hidden = !!state.user || !manualEnabled;
  if (state.user || !manualEnabled) $('manual-login').hidden = true;
  $('handle-form').hidden = !(state.user && state.user.needs_handle);
  $('logout').hidden = !state.user;
  updateHeader();
  // Leaving a section removes its private data from the page.
  $('members-list').replaceChildren();
  $('shop-list').replaceChildren();
  $('review-list').replaceChildren();
  $('received-list').replaceChildren();
  ['admin-inventory-list', 'admin-catalog-list', 'admin-requests-list', 'admin-log-list',
    'admin-events-list', 'admin-missions-list', 'admin-database-list', 'home-missions', 'home-events',
    'home-listings', 'home-summary', 'home-movements', 'missions-list', 'admin-listings-list',
    'grant-members', 'admin-ledger-list', 'logs-list', 'vault-items', 'conv-pending', 'conv-history'].forEach(id => $(id).replaceChildren());
  if (!state.user) {
    $('notification-list').replaceChildren(); shownNotifications = [];
    resetEventForm(); resetMissionForm(); resetGrantForm();
    $('custom-form').reset();
    ['trade-dialog', 'wallet-dialog', 'movements-dialog', 'missions-dialog', 'detail'].forEach(id => $(id).close());
    $('detail-body').replaceChildren();
  }
  closeMenus();
  ++renderId;
  if (state.view === 'home') renderHome();
  if (state.view === 'landing' && window.renderLanding) window.renderLanding();
  if (state.view === 'about' && window.renderAbout) window.renderAbout();
  if (state.view === 'vault') renderVault();
  if (state.view === 'shop') renderShop();
  if (!isMember && $('missions-dialog').open) $('missions-dialog').close();
  if (showMissions) openMissions();
  else if ($('missions-dialog').open) renderMissions(); // marks changed: the list is drawn again
  else setBackground(backgroundKey());
}
function saveCode(code) {
  try {
    if (code) sessionStorage.setItem('portal_code', code);
    else sessionStorage.removeItem('portal_code');
  } catch (e) { /* no storage: the session lasts until reload */ }
}
async function login(code) {
  const button = $('login').querySelector('button');
  button.disabled = true;
  $('status').textContent = 'Signing in…';
  try {
    state.user = await api.me(code);
    state.code = code;
    saveCode(code);
    $('login').reset();
    $('status').textContent = '';
    render();
  } catch (err) {
    $('status').textContent = 'Sign-in failed: ' + err.message;
  } finally {
    button.disabled = false;
  }
}
document.addEventListener('click', e => {
  const target = e.target.closest('[data-view], [data-tab]');
  if (!target) {
    if (!e.target.closest('#who, #menu-toggle, #nav, #bell, #notification-panel')) closeMenus();
    return;
  }
  if (target.dataset.view) state.view = target.dataset.view;
  if (target.dataset.tab) state.tab = target.dataset.tab;
  // Going to another page from inside the Missions window closes it.
  if (state.view !== 'missions' && $('missions-dialog').open && target.closest('#missions-dialog')) $('missions-dialog').close();
  $('status').textContent = '';
  render();
  // Counters update while browsing; the review tab already refreshes on its own.
  const selfRefreshing = state.view === 'shop' && state.tab === 'review';
  if (state.user && !selfRefreshing) refreshUser();
});
// The balance in the header opens the wallet.
$('who').onclick = openWallet;
$('wallet-close').onclick = () => $('wallet-dialog').close();
$('menu-toggle').onclick = () => {
  const open = !$('nav').classList.contains('open');
  closeMenus();
  $('nav').classList.toggle('open', open);
  $('menu-toggle').setAttribute('aria-expanded', open);
};
// ---------- AzKz menu: the icon at the top left opens Landing and About us ----------
function closeBrandMenu() {
  const menu = $('brand-menu');
  if (menu.hidden) return;
  menu.hidden = true;
  $('brand').setAttribute('aria-expanded', 'false');
}
function openBrandMenu() {
  closeMenus();
  const box = $('brand').getBoundingClientRect();
  const menu = $('brand-menu');
  menu.style.left = Math.max(8, box.left) + 'px';
  menu.style.top = (box.bottom + 8) + 'px';
  menu.hidden = false;
  $('brand').setAttribute('aria-expanded', 'true');
  const first = [...menu.querySelectorAll('button')].find(b => !b.hidden);
  if (first) first.focus();
}
// Capture phase: a click on the icon belongs to the menu and to nothing else.
document.addEventListener('click', e => {
  if (!e.target.closest('#brand')) return;
  e.stopPropagation();
  e.preventDefault();
  if ($('brand-menu').hidden) openBrandMenu(); else closeBrandMenu();
}, true);
// The menu is fixed on screen: it would stay behind if the page moved.
window.addEventListener('resize', closeBrandMenu);
window.addEventListener('scroll', closeBrandMenu, { passive: true });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const menuWasOpen = !$('brand-menu').hidden;
  closeMenus();
  if (menuWasOpen) $('brand').focus();
});
$('login').addEventListener('submit', e => { e.preventDefault(); login(e.target.elements.code.value.trim()); });
$('logout').onclick = () => {
  // Also ends the session on the server.
  if (state.code) api.logout(state.code).catch(() => { /* it expires by itself */ });
  state.code = state.user = null;
  adminCatalog = [];
  holderOptions = [];
  vaultRows = [];
  vaultOpen.clear();
  vaultClosed.clear();
  catalogClosed.clear();
  catalogAuec.clear();
  auecReady = false;
  vaultSearch.value = '';
  vaultHolderFilter.replaceChildren();
  vaultPlaceFilter.replaceChildren();
  vaultAttention.checked = false;
  vaultSummary.textContent = '';
  cleanupList = null;
  cleanupSelected.clear();
  cleanupReference = null;
  cleanupReason.value = '';
  cleanupSearch.value = '';
  cleanupBox.open = false;
  cleanupActionStock.checked = true;
  cleanupOnlyVault.checked = true;
  maintenanceHealth = null; maintenanceTables = []; maintenanceIssue = null;
  notificationPreview = null; notificationDeleteRef = null;
  resetInventoryForm();
  resetCatalogForm();
  $('catalog-search').value = '';
  buyList = [];
  vaultTotals = [];
  tradeMode = 'sell';
  tradeCart = [];
  resetTradeExtras();
  shareMembers = []; deliveryRows = []; auecRows = []; auecSelected.clear();
  walletSwitches = null;
  movements = [];
  movementFilter = 'all';
  homeRandomIds = [];
  vaultView.group = 'operation';
  vaultView.filters = {};
  catalogGroups.clear();
  groupsReady = false;
  catalogMin.clear();
  minReady = false;
  catalogQuality.clear();
  qualityReady = false;
  catalogLevels.clear();
  prioReady = false;
  ++conversionLoad; ++conversionAdminLoad;
  conversionOptions = null; conversionList = [];
  $('convert-form').reset(); $('convert-msg').textContent = '';
  $('conv-settings-form').reset(); $('conv-settings-msg').textContent = '';
  drawConversions();
  saveCode(null);
  $('post-form').reset();
  $('transfer-form').reset();
  $('transfer-form').elements.recipient.replaceChildren(new Option('Loading…', ''));
  loadCatalog();
  $('detail').close();
  $('status').textContent = '';
  render();
};
$('search').addEventListener('input', applySearch);
$('post-form').elements.catalog_id.addEventListener('change', updatePreview);
$('post-form').elements.type.addEventListener('change', loadCatalog);
$('detail-close').onclick = () => $('detail').close();
$('detail').addEventListener('close', () => { detailRequest = false; });
$('layout').onclick = () => {
  state.list = !state.list;
  $('shop-list').classList.toggle('list', state.list);
  $('layout').textContent = state.list ? 'View as cards' : 'View as list';
};
$('transfer-form').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  data.reason = data.reason.trim();
  if (!data.reason) { $('status').textContent = 'Enter a reason.'; $('wallet-msg').textContent = 'Enter a reason.'; return; }
  if (!await askConfirm(`Send ${formatNumber(data.amount)} AKP to ${data.recipient}? This cannot be undone.`)) return;
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Sending…';
  const code = state.code;
  try {
    const result = await api.createTransfer({
      ...data, code,
      client_id: transferReference(JSON.stringify([state.user.handle, data.recipient, data.amount, data.reason])),
    });
    clearTransferReference();
    if (code !== state.code) return;
    form.reset();
    const done = result.repeated
      ? 'This transfer had already been sent. It was not sent again.'
      : `Sent ${formatNumber(data.amount)} AKP to ${data.recipient}.`;
    $('status').textContent = done;
    $('wallet-msg').textContent = done;
    loadWallet();
  } catch (err) {
    if (code === state.code) {
      const text = 'Not confirmed: ' + err.message + '. Check your history before trying again.';
      $('status').textContent = text;
      $('wallet-msg').textContent = text;
    }
  } finally {
    button.disabled = false;
  }
});
$('post-form').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  data.code = state.code;
  if (!data.price && !data.price_auec) { $('status').textContent = 'Enter an AKP price, an aUEC price or both.'; return; }
  const button = form.querySelector('button');
  button.disabled = true;
  $('status').textContent = 'Publishing…';
  try {
    await api.createPost(data);
    if (data.code !== state.code) return;
    form.reset();
    loadCatalog();
    $('status').textContent = 'Published.';
    state.tab = 'admin_listings';
    render();
  } catch (err) {
    $('status').textContent = 'Could not publish: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
// ---------- Discord sign-in ----------
// Must be listed in Supabase: Authentication > URL Configuration > Redirect URLs.
const redirectUri = location.origin + location.pathname.replace(/index\.html$/, '');
async function startDiscordLogin() {
  const button = $('discord-login');
  button.disabled = true;
  try {
    await api.startLogin(redirectUri);
  } catch (err) {
    $('status').textContent = 'Could not start Discord sign-in: ' + err.message;
    button.disabled = false;
  }
}
// Handles the return from Discord. Returns true if this load was a return.
async function finishDiscordLogin() {
  const params = new URLSearchParams(location.search);
  // Errors can arrive after "?" or after "#".
  const fragment = new URLSearchParams(location.hash.slice(1));
  const problem = params.get('error_description') || params.get('error') ||
    fragment.get('error_description') || fragment.get('error');
  if (!params.has('code') && !problem) return false;
  history.replaceState(null, '', location.pathname); // remove the code from the address bar
  if (problem) {
    $('status').textContent = 'Discord sign-in failed: ' + problem.slice(0, 200);
    return true;
  }
  $('status').textContent = 'Signing in with Discord…';
  $('discord-login').disabled = true;
  try {
    await login(await api.finishLogin(params.get('code')));
  } catch (err) {
    $('status').textContent = 'Sign-in failed: ' + err.message;
  } finally {
    $('discord-login').disabled = false;
  }
  return true;
}
$('discord-login').onclick = startDiscordLogin;
$('code-toggle').onclick = () => { $('login').hidden = !$('login').hidden; };
// ---------- Manual sign-in (testing) ----------
$('manual-toggle').onclick = () => {
  $('manual-login').hidden = !$('manual-login').hidden;
  if (!$('manual-login').hidden) $('manual-login').elements.email.focus();
};
$('manual-login').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const button = form.querySelector('[type=submit]');
  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;
  form.elements.password.value = ''; // the password never stays in the page
  button.disabled = true;
  $('status').textContent = 'Signing in…';
  try {
    await login(await api.manualLogin(email, password));
    form.reset();
  } catch (err) {
    $('status').textContent = 'Sign-in failed: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
// Asks the database whether the switch is on; if the request fails, the option simply stays hidden.
api.loginOptions().then(options => {
  manualEnabled = !!(options && options.manual_login);
  render();
}).catch(() => { /* stays hidden */ });
$('handle-form').addEventListener('submit', async e => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  const code = state.code;
  try {
    await api.setHandle(code, e.target.elements.handle.value.trim());
    await refreshUser();
    if (code !== state.code) return;
    $('status').textContent = 'Handle saved.';
    render();
  } catch (err) {
    $('status').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});
// =====================================================================================================
// ---------- Patch 06 (stage 3): missions with rewards, shared deliveries, register, aUEC, switches ----------
// Needs patch_06_missions_vault.sql. Every call that only exists in patch 06 fails softly when it is missing.
// =====================================================================================================
const PATCH06 = 'Run patch_06_missions_vault.sql in Supabase first.';
const missingFn = err => /could not find the function|not found in the schema cache/i.test(String(err && err.message));
const isIndividual = m => !!m && m.kind === 'individual';
const auecText = n => formatNumber(n) + ' aUEC';

// ---------- Missions: reward line and the progress of an individual mission ----------
// One line under the title: the kind of mission and what it pays. General missions without a reward show nothing,
// so they look as before.
function missionRewardLine(m) {
  if (!m || isRestock(m)) return null;
  const akp = Number(m.reward_akp || 0);
  const auec = Number(m.reward_auec || 0);
  let text = '';
  if (isIndividual(m)) {
    const pay = akp ? formatNumber(akp) + ' AKP' : auec ? auecText(auec) + ' (paid in game)' : 'no reward';
    const opts = [m.repeatable ? 'repeatable' : 'once per member', m.partial ? 'partial deliveries OK' : 'deliver everything at once'];
    if (m.counts_for_general === false) opts.push('does not count for general missions');
    text = `Individual · Reward ${pay} · ${opts.join(' · ')}`;
    if (Number(m.completed_times) > 0) text += ` · You completed it ${formatNumber(m.completed_times)}×`;
  } else if (akp || auec) {
    const money = [akp ? formatNumber(akp) + ' AKP' : '', auec ? auecText(auec) + ' (paid in game)' : ''].filter(Boolean).join(' + ');
    text = m.reward_mode === 'proportional'
      ? `Bonus when every target is reached: a pool of ${money}, split by the AKP value each contributor delivered`
      : `Bonus when every target is reached: ${money} for each contributor`;
    if (m.completed_at) text = '✓ Completed · ' + text.replace('Bonus when every target is reached: ', 'bonus paid: ');
  } else {
    return null;
  }
  const line = el('p', text, 'm-reward' + (isIndividual(m) ? ' individual' : ''));
  line.title = text;
  return line;
}
// Individual mission: each member has their own progress (in m.take). Without a take it shows what is asked.
function individualGoalRow(m, i, forMember) {
  const row = el('div', undefined, 'goal');
  const label = el('div', undefined, 'goal-label');
  const progress = m.take && (m.take.progress || []).find(p => p.item_id === i.item_id);
  if (!m.take) {
    label.append(el('span', i.name), el('span', `${amount(i.target)} ${i.unit}` + (forMember === true ? '' : ' per member')));
    row.append(label);
    if (forMember === true) row.append(el('small', (hasPrice(i.price) ? `${amount(i.price)} AKP per ${perUnit(i.unit)} · ` : '') +
      'Take the mission to start', 'muted'));
    return row;
  }
  const delivered = Number(progress ? progress.delivered : i.mine || 0);
  const pending = Number(progress ? progress.pending : 0);
  const done = delivered >= Number(i.target);
  if (done) row.classList.add('done');
  label.append(el('span', i.name), el('span', `${done ? '✓ ' : ''}${amount(delivered)} / ${amount(i.target)} ${i.unit}`));
  const bar = el('progress');
  bar.max = Number(i.target);
  bar.value = Math.min(delivered, Number(i.target));
  bar.setAttribute('aria-label', i.name + ' your progress');
  row.append(label, bar);
  if (forMember === true) {
    row.append(el('small', 'Your progress' + (pending ? ` · ${amount(pending)} ${i.unit} waiting for an admin` : '') +
      (hasPrice(i.price) ? ` · ${amount(i.price)} AKP per ${perUnit(i.unit)}` : ''), 'muted'));
  }
  return row;
}

// ---------- Admin > Missions: type and reward of the mission form ----------
const msetForm = () => $('mission-form').elements;
buildPrioSeg($('mission-priority'), 'm_priority', 3);
function drawMissionSettings() {
  const f = msetForm();
  const individual = f.m_kind.value === 'individual';
  $('mset-general').hidden = individual;
  $('mset-individual').hidden = !individual;
  $('mset-general-reward').hidden = !f.g_reward.checked;
  const pool = f.g_mode.value === 'proportional';
  $('g-akp-label').textContent = pool ? 'AKP pool (split)' : 'AKP per person';
  $('g-auec-label').textContent = pool ? 'aUEC pool (split, paid in game)' : 'aUEC per person (paid in game)';
}
function fillMissionSettings(m) {
  const f = msetForm();
  const kind = m && m.kind === 'individual' ? 'individual' : 'general';
  f.m_kind.value = kind;
  const akp = m && m.reward_akp ? String(m.reward_akp) : '';
  const auec = m && m.reward_auec ? String(m.reward_auec) : '';
  f.g_reward.checked = kind === 'general' && !!(akp || auec);
  f.g_mode.value = m && m.reward_mode === 'proportional' ? 'proportional' : 'fixed';
  f.g_akp.value = kind === 'general' ? akp : '';
  f.g_auec.value = kind === 'general' ? auec : '';
  f.i_currency.value = kind === 'individual' && !akp && auec ? 'auec' : 'akp';
  f.i_amount.value = kind === 'individual' ? akp || auec : '';
  f.i_repeatable.checked = !!(m && m.repeatable);
  f.i_partial.checked = !!(m && m.partial);
  f.i_counts.checked = !(m && m.counts_for_general === false);
  const radio = document.querySelector(`#mission-form input[name="m_priority"][value="${prioNumber(m && m.priority_level)}"]`);
  if (radio) radio.checked = true;
  // A completed general mission was already paid: its reward cannot change.
  const locked = !!(m && m.completed_at);
  $('mission-priority-box').disabled = locked;
  $('mission-settings').disabled = locked;
  $('mset-locked').hidden = !locked;
  drawMissionSettings();
}
const wholeText = value => String(value || '').trim();
const isWhole = (text, max) => /^[0-9]+$/.test(text) && Number(text) >= 1 && Number(text) <= max;
// { value: settings to send } | { value: null } (nothing to send) | { error: text }
const missionFormPriority = () => { const r = document.querySelector('#mission-form input[name="m_priority"]:checked'); return r ? Number(r.value) : 3; };
function readMissionSettings() {
  if ($('mission-settings').disabled) return { value: null };
  const f = msetForm();
  const priority = missionFormPriority();
  if (f.m_kind.value === 'individual') {
    const amountText = wholeText(f.i_amount.value);
    const akp = f.i_currency.value === 'akp';
    if (!isWhole(amountText, akp ? 1e9 : 1e12)) return { error: 'Enter the reward of the individual mission as a whole number.' };
    return { value: {
      kind: 'individual', reward_akp: akp ? amountText : '', reward_auec: akp ? '' : amountText,
      repeatable: f.i_repeatable.checked, partial: f.i_partial.checked, counts_for_general: f.i_counts.checked, priority,
    } };
  }
  if (!f.g_reward.checked) return { value: { kind: 'general', reward_akp: '', reward_auec: '', priority } };
  const akp = wholeText(f.g_akp.value);
  const auec = wholeText(f.g_auec.value);
  if (!akp && !auec) return { error: 'Enter the bonus in AKP, in aUEC or both, or untick "Bonus when every target is reached".' };
  if (akp && !isWhole(akp, 1e9)) return { error: 'The AKP bonus must be a whole number.' };
  if (auec && !isWhole(auec, 1e12)) return { error: 'The aUEC bonus must be a whole number.' };
  return { value: { kind: 'general', reward_mode: f.g_mode.value, reward_akp: akp, reward_auec: auec, priority } };
}
['m_kind', 'g_mode', 'i_currency'].forEach(name => {
  document.querySelectorAll(`#mission-form [name="${name}"]`).forEach(r => r.addEventListener('change', drawMissionSettings));
});
msetForm().g_reward.addEventListener('change', drawMissionSettings);

// ---------- Admin > Missions > Results: takes and rewards paid ----------
function reportExtras(r) {
  const parts = [];
  const takes = r.takes || [];
  if (r.kind === 'individual') {
    parts.push(el('h3', `Members who took it (${takes.length})`));
    if (!takes.length) parts.push(el('p', 'Nobody took this mission yet.', 'muted'));
    takes.forEach(t => {
      const row = el('div', undefined, 'mr-row');
      const who = el('span');
      who.append(el('strong', t.handle), el('small', 'since ' + reportDate(t.created_at), 'muted'));
      const status = { in_progress: 'Working on it', completed: '✓ Completed', cancelled: 'Left' }[t.status] || t.status;
      const progress = (t.progress || []).map(p => `${p.name} ${amount(p.delivered)}/${amount(p.target)}`).join(', ');
      const reward = [Number(t.reward_akp) ? formatNumber(t.reward_akp) + ' AKP' : '', Number(t.reward_auec) ? auecText(t.reward_auec) : '']
        .filter(Boolean).join(' + ');
      row.append(who, el('span', status, t.status === 'completed' ? 'status-approved' : 'muted'),
        el('span', progress, 'mr-items'), el('span', reward || '—', 'mr-end akp'));
      parts.push(row);
    });
  }
  const payouts = r.payouts || [];
  if (payouts.length) {
    parts.push(el('h3', `Mission rewards paid (${payouts.length})`));
    payouts.forEach(x => {
      const row = el('div', undefined, 'mr-row');
      row.append(el('strong', x.handle), el('span', reportDate(x.created_at), 'muted'),
        el('span', Number(x.credit_akp) ? `credit ${amount(x.credit_akp)} AKP delivered` : '', 'mr-items'),
        el('span', [Number(x.akp) ? '+' + formatNumber(x.akp) + ' AKP' : '', Number(x.auec) ? auecText(x.auec) : '']
          .filter(Boolean).join(' + ') || '—', 'mr-end akp'));
      parts.push(row);
    });
  }
  return parts;
}

// ---------- Deliveries: participants and the split ----------
const shareOf = (total, n, isSeller) => {
  const t = Number(total) || 0;
  const each = Math.floor(t / n);
  return each + (isSeller ? t - each * n : 0);
};
function participantsLine(sale) {
  const people = sale.participants || [];
  if (sale.kind === 'buy' || people.length < 2) return null;
  const approved = sale.status === 'approved';
  const text = people.map(p => p.handle + (p.is_seller ? ' (delivered)' : '') + (approved
    ? ': ' + [Number(p.akp) ? formatNumber(p.akp) + ' AKP' : '', Number(p.auec) ? auecText(p.auec) : ''].filter(Boolean).join(' + ') || ': 0'
    : '')).join(' · ');
  return el('p', 'Shared in equal parts: ' + text, 'share-line');
}
function mySaleAmount(sale) {
  return [Number(sale.my_akp) ? '+' + formatNumber(sale.my_akp) + ' AKP' : '',
    Number(sale.my_auec) ? auecText(sale.my_auec) + ' (paid in game)' : ''].filter(Boolean).join(' + ') || 'no AKP';
}
function estimatedShare(sale) {
  if (sale.total === null || sale.total === undefined || sale.total === '') return sale.total;
  return shareOf(sale.total, (sale.participants || []).length || 1, sale.is_own !== false);
}
// The approval question: who gets what.
function splitText(sale) {
  const people = sale.participants || [];
  const n = people.length || 1;
  const akp = Number(sale.total) || 0;
  const auec = Number(sale.total_auec) || 0;
  const money = (a, b) => [a ? formatNumber(a) + ' AKP' : '', b ? auecText(b) + ' to pay in game' : ''].filter(Boolean).join(' + ') || 'no AKP';
  if (n < 2) return `${sale.seller} gets ${money(akp, auec)}.`;
  const others = people.filter(p => !p.is_seller).map(p => p.handle);
  return `${n} members share it in equal parts: ${sale.seller} gets ${money(shareOf(akp, n, true), shareOf(auec, n, true))}; ` +
    `${others.join(', ')} get ${money(shareOf(akp, n, false), shareOf(auec, n, false))} each.`;
}

// ---------- Add to Vault: delivery for an individual mission, and the split with other members ----------
let tradeShare = new Set(); // handles chosen to share the payment (the sender is always included)
let tradeTake = null; // the individual mission (with its take) this delivery is for
let tradeMissions = []; // my individual missions in progress
let shareMembers = []; // members that can be chosen
function resetTradeExtras() {
  tradeShare = new Set();
  tradeTake = null;
  tradeMissions = [];
  $('share-panel').hidden = true;
  $('share-toggle').setAttribute('aria-expanded', 'false');
  $('share-q').value = '';
  $('trade-mission-note').textContent = '';
}
async function loadTradeExtras(code) {
  const [members, missions] = await Promise.all([
    Promise.resolve(api.getMembers(code)).catch(() => []),
    Promise.resolve(api.getMissions(code)).catch(() => []),
  ]);
  if (code !== state.code) return;
  const me = String((state.user && state.user.handle) || '').toLowerCase();
  shareMembers = (Array.isArray(members) ? members : []).map(m => String(m.handle))
    .filter(h => h && h.toLowerCase() !== me).sort((a, b) => a.localeCompare(b));
  tradeMissions = (Array.isArray(missions) ? missions : [])
    .filter(m => isIndividual(m) && m.take && m.take.status === 'in_progress' && m.phase === 'running');
}
// What is still missing of each item of the mission (target - approved).
const takeMissing = m => (m.items || []).map(i => {
  const p = ((m.take && m.take.progress) || []).find(x => x.item_id === i.item_id);
  const delivered = Number(p ? p.delivered : i.mine || 0);
  return { item_id: i.item_id, name: i.name, unit: i.unit, missing: Math.max(0, Math.ceil(Number(i.target) - delivered)) };
});
function chooseTradeMission(takeId) {
  const m = tradeMissions.find(x => x.take.id === takeId) || null;
  tradeTake = m && !m.take.pending ? m : null;
  $('trade-mission').value = tradeTake ? takeId : '';
  if (!tradeTake) return;
  // The items still missing are added to the order with the quantity that completes them.
  let firstGroup = null;
  takeMissing(tradeTake).forEach(x => {
    const item = tradeItem(x.item_id);
    if (!item || x.missing <= 0) return;
    const line = tradeCart.find(c => c.id === x.item_id);
    if (line) { if (!readQty(line.qty)) line.qty = String(x.missing); }
    else if (tradeCart.length < 20) tradeCart.push({ id: x.item_id, qty: String(x.missing) });
    if (!firstGroup) firstGroup = item.vault_group;
  });
  if (firstGroup && tradeTabs().some(t => t[0] === firstGroup)) tradeGroup = firstGroup;
}
const tradeLineInMission = itemId => !!tradeTake && (tradeTake.items || []).some(i => i.item_id === itemId);
// Checked again by the server.
function tradeMissionProblem() {
  if (tradeMode !== 'sell' || !tradeTake) return '';
  if (!tradeCart.some(c => tradeLineInMission(c.id))) return `Add at least one item of the mission "${tradeTake.title}".`;
  if (tradeTake.partial) return '';
  const short = takeMissing(tradeTake).find(x => {
    if (x.missing <= 0) return false;
    const line = tradeCart.find(c => c.id === x.item_id);
    return !line || (readQty(line.qty) || 0) < x.missing;
  });
  return short ? `This mission does not accept partial deliveries: add ${amount(short.missing)} ${short.unit} of ${short.name}.` : '';
}
function drawTradeExtras() {
  const selling = tradeMode === 'sell';
  // Mission selector: only with individual missions in progress.
  $('trade-mission-box').hidden = !selling || !tradeMissions.length;
  if (selling && tradeMissions.length) {
    const select = $('trade-mission');
    select.replaceChildren(new Option('No mission', ''), ...tradeMissions.map(m => {
      const o = new Option(m.title + (m.take.pending ? ' (waiting for an admin)' : ''), m.take.id);
      o.disabled = !!m.take.pending;
      return o;
    }));
    select.value = tradeTake ? tradeTake.take.id : '';
    $('trade-mission-note').textContent = tradeTake
      ? 'Lines marked "In mission" count for it. Only an admin approves this delivery. ' +
        (tradeTake.partial ? 'Partial deliveries are accepted.' : 'Deliver everything that is missing at once.')
      : '';
  }
  // Split with other members.
  $('trade-share').hidden = !selling;
  if (!selling) return;
  const chips = $('share-chips');
  const me = el('span', ((state.user && state.user.handle) || 'You') + ' (you, always included)', 'share-chip fixed');
  chips.replaceChildren(me, ...[...tradeShare].sort((a, b) => a.localeCompare(b)).map(h => {
    const chip = el('span', h, 'share-chip');
    const x = el('button', '✕');
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove ' + h);
    x.onclick = () => { tradeShare.delete(h); drawTradeExtras(); };
    chip.append(x);
    return chip;
  }));
  $('share-toggle').textContent = tradeShare.size ? `Add or remove members… (${tradeShare.size})` : 'Add members…';
  drawShareList();
  drawSharePreview();
}
function drawShareList() {
  const term = $('share-q').value.trim().toLowerCase();
  const shown = shareMembers.filter(h => !term || h.toLowerCase().includes(term));
  $('share-list').replaceChildren(...(shown.length ? shown.slice(0, 200).map(h => {
    const label = el('label', undefined, 'check share-opt');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = tradeShare.has(h);
    box.onchange = () => {
      if (box.checked && tradeShare.size >= 29) { box.checked = false; $('trade-msg').textContent = 'Up to 30 members can share a delivery.'; return; }
      if (box.checked) tradeShare.add(h); else tradeShare.delete(h);
      const keep = $('share-q').value;
      drawTradeExtras();
      $('share-q').value = keep;
    };
    label.append(box, document.createTextNode(' ' + h));
    return label;
  }) : [el('p', shareMembers.length ? 'Nobody matches the search.' : 'Could not load the members.', 'muted')]));
}
function drawSharePreview() {
  const preview = $('share-preview');
  if (tradeMode !== 'sell') { preview.textContent = ''; return; }
  const n = tradeShare.size + 1;
  if (n === 1) { preview.textContent = 'Nobody else: you get the whole payment.'; return; }
  const akp = tradeTotal();
  const auec = tradeAuecTotal();
  const part = (mine) => [akp ? formatNumber(shareOf(akp, n, mine)) + ' AKP' : '', auec ? auecText(shareOf(auec, n, mine)) : '']
    .filter(Boolean).join(' + ') || '0 AKP';
  preview.textContent = `${n} members, equal parts: you get ${part(true)}, every other member ${part(false)}` +
    ((akp % n) || (auec % n) ? ' (the remainder goes to you).' : '.');
}
$('trade-mission').addEventListener('change', () => {
  const id = $('trade-mission').value;
  if (id) chooseTradeMission(id); else tradeTake = null;
  drawTrade();
});
$('share-toggle').addEventListener('click', () => {
  const open = $('share-panel').hidden;
  $('share-panel').hidden = !open;
  $('share-toggle').setAttribute('aria-expanded', String(open));
  if (open) { drawShareList(); $('share-q').focus(); }
});
$('share-q').addEventListener('input', drawShareList);
$('share-panel').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $('share-panel').hidden = true; $('share-toggle').setAttribute('aria-expanded', 'false'); $('share-toggle').focus(); }
});
$('trade-dialog').addEventListener('click', e => {
  if (!$('share-panel').hidden && !e.target.closest('.share-drop')) {
    $('share-panel').hidden = true;
    $('share-toggle').setAttribute('aria-expanded', 'false');
  }
});

// ---------- Wallet: Send AKP switch and the aUEC still to receive ----------
let walletSwitches = null;
async function loadWalletSwitches() {
  const code = state.code;
  try {
    walletSwitches = await api.getFeatureSwitches(code);
  } catch (err) {
    walletSwitches = missingFn(err) ? { transfers_enabled: true } : walletSwitches; // before patch 06: as before
  }
  if (code !== state.code) return;
  const on = !walletSwitches || walletSwitches.transfers_enabled !== false;
  $('transfer-form').hidden = !on;
  if (on) loadRecipients();
}
async function loadMyAuec() {
  const code = state.code;
  try {
    const list = await api.getMyAuecPayouts(code);
    if (code !== state.code) return;
    const rows = Array.isArray(list) ? list : [];
    const pending = rows.filter(x => x.status === 'pending');
    const total = pending.reduce((s, x) => s + Number(x.amount || 0), 0);
    $('auec-box').hidden = !rows.length;
    $('auec-mine-total').textContent = pending.length ? `${auecText(total)} waiting to be paid in game` : 'Nothing waiting: everything was paid.';
    $('auec-mine').replaceChildren(...rows.slice(0, 10).map(x => {
      const row = el('div', undefined, 'conv-item');
      const info = el('div', undefined, 'conv-info');
      info.append(el('strong', auecText(x.amount)), el('small', [x.details, new Date(x.created_at).toLocaleString('en-GB',
        { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(' · '), 'muted'));
      const side = el('div', undefined, 'conv-side');
      side.append(el('span', x.status === 'paid' ? 'Paid' : 'Waiting', x.status === 'paid' ? 'status-approved' : 'status-pending'));
      row.append(info, side);
      return row;
    }));
  } catch (err) {
    if (code === state.code) $('auec-box').hidden = true;
  }
}

// ---------- Admin > AKP: Send AKP switch ----------
async function renderFeatureSwitches(code) {
  const box = $('transfers-switch');
  box.disabled = true;
  $('feature-msg').textContent = '';
  try {
    const s = await api.getFeatureSwitches(code);
    if (code !== state.code) return;
    box.checked = !!s.transfers_enabled;
    box.disabled = false;
  } catch (err) {
    if (code === state.code) $('feature-msg').textContent = missingFn(err) ? PATCH06 : 'Could not load: ' + err.message;
  }
}
$('transfers-switch').addEventListener('change', async () => {
  const box = $('transfers-switch');
  const on = box.checked;
  if (!await askConfirm(on ? 'Turn ON "Send AKP"? Members can send AKP to each other again.'
    : 'Turn OFF "Send AKP"? It is hidden in the wallet and the server refuses new transfers.')) { box.checked = !on; return; }
  box.disabled = true;
  const code = state.code;
  try {
    await api.setTransfers(code, on);
    if (code !== state.code) return;
    $('feature-msg').textContent = on ? 'AKP transfers on.' : 'AKP transfers off.';
    $('status').textContent = $('feature-msg').textContent;
  } catch (err) {
    box.checked = !on;
    $('feature-msg').textContent = 'Not changed: ' + err.message;
  } finally {
    box.disabled = false;
  }
});

// ---------- Admin > Deliveries: register of what was delivered to the Org ----------
let deliveryRows = [];
let deliveryLoad = 0;
const SOURCE_NAMES = { vault: 'Add to Vault', party_loot: 'Party loot' };
const dlLines = x => (x.lines || []).map(l => `${l.item_name} ${amount(l.quantity)} ${l.unit}` + (l.for_mission ? ' (mission)' : '')).join(', ');
const dlPeople = x => (x.participants || []).map(p => p.handle + ': ' +
  ([Number(p.akp) ? formatNumber(p.akp) + ' AKP' : '', Number(p.auec) ? auecText(p.auec) : ''].filter(Boolean).join(' + ') || '0')).join(' · ');
async function renderDeliveries(code) {
  const id = ++deliveryLoad;
  $('admin-deliveries-list').replaceChildren(el('p', 'Loading…', 'muted'));
  $('dl-count').textContent = '';
  try {
    const rows = await api.getDeliveryLog(code, $('dl-days').value);
    if (id !== deliveryLoad || code !== state.code) return;
    deliveryRows = Array.isArray(rows) ? rows : [];
    drawDeliveries();
  } catch (err) {
    if (id === deliveryLoad) $('admin-deliveries-list').replaceChildren(el('p', missingFn(err) ? PATCH06 : 'Could not load: ' + err.message, 'muted'));
  }
}
function shownDeliveries() {
  const source = $('dl-source').value;
  const term = $('dl-q').value.trim().toLowerCase();
  return deliveryRows.filter(x => (!source || x.source === source) && (!term ||
    [x.deliverer, x.reviewer, x.location, x.mission, x.notes, dlLines(x), dlPeople(x)].join(' ').toLowerCase().includes(term)));
}
function drawDeliveries() {
  const shown = shownDeliveries();
  const akp = shown.reduce((s, x) => s + Number(x.total_akp || 0), 0);
  const auec = shown.reduce((s, x) => s + Number(x.total_auec || 0), 0);
  $('dl-count').textContent = `${countText(shown.length, 'delivery', 'deliveries')} · ${formatNumber(akp)} AKP` +
    (auec ? ' · ' + auecText(auec) : '') + (deliveryRows.length >= 500 ? ' · showing the latest 500' : '');
  $('admin-deliveries-list').replaceChildren(...(shown.length ? shown.map(x => {
    const node = card(
      el('div', undefined, 'dl-head'),
      el('p', dlLines(x), 'dl-items'),
      x.participants && x.participants.length ? el('p', 'Paid to: ' + dlPeople(x), 'muted') : null,
      x.mission ? el('p', 'Mission: ' + x.mission, 'mission-for') : null,
      el('p', ['Location: ' + (x.location || 'not set'), x.reviewer ? 'approved by ' + x.reviewer : '',
        'sent ' + reportDate(x.sent_at)].filter(Boolean).join(' · '), 'muted'),
      x.notes ? el('p', 'Notes: ' + x.notes, 'muted') : null);
    const head = node.querySelector('.dl-head');
    head.append(el('strong', x.deliverer), el('span', SOURCE_NAMES[x.source] || x.source, 'dl-src ' + x.source),
      el('span', reportDate(x.approved_at), 'muted'),
      el('span', [formatNumber(x.total_akp || 0) + ' AKP', Number(x.total_auec) ? auecText(x.total_auec) : ''].filter(Boolean).join(' + '), 'akp dl-total'));
    node.classList.add('dl-card');
    return node;
  }) : [el('p', deliveryRows.length ? 'Nothing matches the filters.' : 'No approved deliveries in this period.', 'muted')]));
}
const csvCell = v => {
  const t = String(v === null || v === undefined ? '' : v);
  return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};
$('dl-csv').addEventListener('click', () => {
  const rows = shownDeliveries();
  if (!rows.length) { $('status').textContent = 'Nothing to download.'; return; }
  const head = ['approved_at', 'sent_at', 'source', 'delivered_by', 'items', 'total_akp', 'total_auec', 'paid_to', 'mission', 'location', 'approved_by', 'notes', 'id'];
  const lines = [head.join(',')].concat(rows.map(x => [x.approved_at, x.sent_at, SOURCE_NAMES[x.source] || x.source, x.deliverer, dlLines(x),
    x.total_akp || 0, x.total_auec || 0, dlPeople(x), x.mission || '', x.location, x.reviewer, x.notes, x.id].map(csvCell).join(',')));
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const link = el('a');
  link.href = URL.createObjectURL(blob);
  link.download = `azkz-deliveries-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
$('dl-days').addEventListener('change', () => renderDeliveries(state.code));
$('dl-source').addEventListener('change', drawDeliveries);
$('dl-q').addEventListener('input', drawDeliveries);

// ---------- Admin > aUEC to pay ----------
let auecRows = [];
let auecStatus = 'pending';
let auecLoad = 0;
const auecSelected = new Set();
const AUEC_SOURCES = { delivery: 'Add to Vault (aUEC items)', mission_reward: 'Mission reward', mission_bonus: 'Mission bonus' };
async function renderAuecPayouts(code) {
  const id = ++auecLoad;
  document.querySelectorAll('#auec-filter button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.status === auecStatus)));
  $('admin-auec-list').replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const rows = await api.getAuecPayouts(code, auecStatus);
    if (id !== auecLoad || code !== state.code) return;
    auecRows = Array.isArray(rows) ? rows : [];
    const ids = new Set(auecRows.filter(x => x.status === 'pending').map(x => x.id));
    [...auecSelected].forEach(x => { if (!ids.has(x)) auecSelected.delete(x); });
    drawAuec();
  } catch (err) {
    if (id === auecLoad) $('admin-auec-list').replaceChildren(el('p', missingFn(err) ? PATCH06 : 'Could not load: ' + err.message, 'muted'));
  }
}
function drawAuec() {
  const pending = auecRows.filter(x => x.status === 'pending');
  // Totals per member: a button selects all of that member's pending payments.
  const byMember = new Map();
  pending.forEach(x => byMember.set(x.member, (byMember.get(x.member) || 0) + Number(x.amount)));
  $('auec-summary').replaceChildren(...[...byMember.entries()].sort((a, b) => b[1] - a[1]).map(([member, total]) => {
    const b = el('button', `${member}: ${auecText(total)}`, 'auec-chip');
    b.type = 'button';
    b.title = 'Select all pending payments of ' + member;
    b.onclick = () => { pending.filter(x => x.member === member).forEach(x => auecSelected.add(x.id)); drawAuec(); };
    return b;
  }));
  $('admin-auec-list').replaceChildren(...(auecRows.length ? auecRows.map(x => {
    const row = el('div', undefined, 'auec-row' + (x.status === 'paid' ? ' paid' : ''));
    const pick = el('input');
    pick.type = 'checkbox';
    pick.disabled = x.status !== 'pending';
    pick.checked = auecSelected.has(x.id);
    pick.setAttribute('aria-label', `Select ${auecText(x.amount)} for ${x.member}`);
    pick.onchange = () => { if (pick.checked) auecSelected.add(x.id); else auecSelected.delete(x.id); drawAuecSelection(); };
    const info = el('div', undefined, 'auec-info');
    info.append(el('strong', x.member), el('small', [AUEC_SOURCES[x.source] || x.source, x.details,
      new Date(x.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(' · '), 'muted'));
    if (x.status === 'paid') info.append(el('small', `Paid ${reportDate(x.paid_at)}` + (x.paid_by ? ' by ' + x.paid_by : '') +
      (x.paid_note ? ' · ' + x.paid_note : ''), 'status-approved'));
    row.append(pick, info, el('span', auecText(x.amount), 'akp auec-amount'));
    return row;
  }) : [el('p', auecStatus === 'pending' ? 'Nothing to pay right now.' : 'Nothing here yet.', 'muted')]));
  drawAuecSelection();
}
function drawAuecSelection() {
  const chosen = auecRows.filter(x => auecSelected.has(x.id));
  const total = chosen.reduce((s, x) => s + Number(x.amount), 0);
  $('auec-pay-form').hidden = !chosen.length;
  $('auec-selected').textContent = `${countText(chosen.length, 'payment', 'payments')} selected · ${auecText(total)}` +
    ` · ${[...new Set(chosen.map(x => x.member))].join(', ')}`;
}
document.querySelectorAll('#auec-filter button').forEach(b => {
  b.addEventListener('click', () => { auecStatus = b.dataset.status; auecSelected.clear(); renderAuecPayouts(state.code); });
});
$('auec-pay-form').addEventListener('submit', async e => {
  e.preventDefault();
  const chosen = auecRows.filter(x => auecSelected.has(x.id) && x.status === 'pending');
  if (!chosen.length) return;
  const total = chosen.reduce((s, x) => s + Number(x.amount), 0);
  if (!await askConfirm(`Mark ${countText(chosen.length, 'payment', 'payments')} (${auecText(total)}) as paid? ` +
    'Do it only after sending the aUEC in game. The members are notified.')) return;
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  const code = state.code;
  try {
    const r = await api.markAuecPaid(code, chosen.map(x => x.id), e.target.elements.note.value.trim());
    if (code !== state.code) return;
    auecSelected.clear();
    e.target.reset();
    $('status').textContent = `aUEC marked as paid: ${countText(r.paid, 'payment', 'payments')}, ${auecText(r.total_auec)}` +
      (r.skipped ? ` (${r.skipped} were already paid)` : '') + '.';
    renderAuecPayouts(code);
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not marked: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
window.AzKzApp = { state, render, startDiscordLogin, upcomingEvents }; // used by landing.js
resetMissionForm();
render();
finishDiscordLogin().then(returned => {
  if (returned) return;
  let saved = null;
  try { saved = sessionStorage.getItem('portal_code'); } catch (e) { /* ignore */ }
  if (saved) login(saved);
});
// ---------- Animated background, one per section ----------
// Files (all optional), in media/: bg-account, bg-vault, bg-shop, bg-missions, bg-admin (.webp still and .webm video).
// A section without its own file uses media/background.webp / .webm. Landing and About keep the default one.
// Changing section fades the new background in over the old one.
const BG_KEYS = ['account', 'vault', 'shop', 'missions', 'admin'];
function backgroundKey() {
  if ($('missions-dialog') && $('missions-dialog').open) return 'missions';
  if (state.view === 'home') return 'account';
  if (state.view === 'vault') return 'vault';
  if (state.view === 'shop') return SECTIONS[state.tab] === 'admin' ? 'admin' : 'shop';
  return 'default';
}
(function setupBackground() {
  const video = $('bg-video');
  const layers = [$('bg-a'), $('bg-b')];
  const toggle = $('motion-toggle');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let paused = reduced;
  try {
    const stored = localStorage.getItem('portal_motion');
    if (stored) paused = stored === 'off';
  } catch (e) { /* ignore */ }
  const stillOf = key => (BG_KEYS.includes(key) ? `media/bg-${key}.webp` : 'media/background.webp');
  const clipOf = key => (BG_KEYS.includes(key) ? `media/bg-${key}.webm` : 'media/background.webm');
  const missing = new Set(); // files that failed once are not asked again
  let current = null;
  let front = 0;
  let videoKey = null;
  let ticket = 0;
  // The still image: the new one loads in the hidden layer and fades in over the visible one.
  function showStill(key, id) {
    let url = stillOf(key);
    if (missing.has(url)) url = 'media/background.webp';
    const probe = new Image();
    probe.onload = () => {
      if (id !== ticket) return;
      const next = layers[1 - front];
      next.style.backgroundImage = `url("${url}")`;
      next.classList.add('on');
      layers[front].classList.remove('on');
      front = 1 - front;
    };
    probe.onerror = () => {
      if (id !== ticket) return;
      if (url !== 'media/background.webp') { missing.add(url); showStill('default', id); }
      else layers.forEach(l => l.classList.remove('on')); // no file at all: only the gradient
    };
    probe.src = url;
  }
  // The video fades out, changes its file and fades in again once the new one can play.
  function loadClip(key) {
    let url = clipOf(key);
    if (missing.has(url)) url = 'media/background.webm';
    if (missing.has(url)) { video.classList.remove('ready'); return; }
    if (videoKey === url) { if (!paused) video.play().catch(() => {}); return; }
    videoKey = url;
    video.classList.remove('ready');
    setTimeout(() => {
      if (videoKey !== url) return;
      video.src = url;
      if (!paused) video.play().catch(() => { /* autoplay blocked: the still image stays */ });
    }, reduced ? 0 : 400);
  }
  video.addEventListener('loadeddata', () => { if (!paused) video.classList.add('ready'); });
  video.addEventListener('error', () => {
    const bad = videoKey;
    video.classList.remove('ready');
    if (!bad) return;
    missing.add(bad);
    videoKey = null;
    if (bad !== 'media/background.webm') loadClip('default');
  });
  function apply() {
    toggle.textContent = paused ? 'Play background' : 'Pause background';
    if (paused) { video.pause(); video.classList.remove('ready'); return; }
    loadClip(current || 'default');
  }
  setBackground = key => {
    key = key || 'default';
    if (key === current) return;
    current = key;
    const id = ++ticket;
    showStill(key, id);
    if (!paused) loadClip(key);
  };
  toggle.onclick = () => {
    paused = !paused;
    try { localStorage.setItem('portal_motion', paused ? 'off' : 'on'); } catch (e) { /* ignore */ }
    apply();
  };
  setBackground(backgroundKey());
  apply();
})();
