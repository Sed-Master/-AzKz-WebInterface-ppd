// AzKz portal - HUD icon set (32 icons, SVG). Replaces the standard emojis and text symbols of the page.
// Load it after mobile.js in index.html:   <script src="icons.js?v=1"></script>
// Nothing else changes: app.js / mobile.js keep drawing their emojis and symbols, and this script swaps them for
// the SVG icons (also in content drawn later). To undo: delete that line.
//
//   * Style: 24x24 grid, 1.75 stroke, mitered corners, chamfered shapes. They use "currentColor": they follow the
//     text color, the active state of a button, and the theme. Currency icons: AKP cyan, aUEC gold.
//   * Admin sidebar: icons by section (see SIDEBAR). Main menu: icons shown on phones (up to 700 px).
//   * Use one yourself:  AzKzIcons.svg('akp') -> HTML string,  AzKzIcons.el('akp', 'lead') -> element.
(() => {
  'use strict';
  if (window.AzKzIcons) return;
  const NS = 'http://www.w3.org/2000/svg';
  const SPRITE = `<symbol id="i-review" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Review sales</title><path d="M12 2.5 20 5.5v6.5l-8 9.5-8-9.5V5.5z"/><path d="m8.5 11.7 2.4 2.4 4.6-5"/></symbol><symbol id="i-requests" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Open requests</title><path d="M5.5 3.5h13l2 2v10l-2 2H12l-4.5 3.5v-3.5h-2l-2-2v-10z"/><path d="M7.5 8.5h9"/><path d="M7.5 12h5.5" opacity=".55"/></symbol><symbol id="i-auec" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>aUEC to pay</title><path d="M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7z"/><path d="M9.8 9.8h4.7V16H9.8v-3.5h4.7"/></symbol><symbol id="i-akp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AKP</title><path d="M12 2.5 20 7v10l-8 4.5L4 17V7z"/><path d="m12 7.5 1.4 3.1 3.1 1.4-3.1 1.4-1.4 3.1-1.4-3.1L7.5 12l3.1-1.4z" fill="currentColor" fill-opacity=".3"/></symbol><symbol id="i-inventory" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Inventory</title><path d="M3.5 5.5l2-2h13l2 2v13l-2 2h-13l-2-2z"/><path d="M9 6.5v11M15 6.5v11" opacity=".55"/><path d="M3.5 9.5h17"/></symbol><symbol id="i-items" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Item list</title><path d="M3.5 3.5H12l8.5 8.5-8.5 8.5-8.5-8.5z"/><path d="M7 7h2v2H7z" fill="currentColor" stroke="none"/><path d="m10.5 10.5 3.5 3.5" opacity=".55"/></symbol><symbol id="i-listings" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Shop listings</title><path d="M3.5 9.5 5 4h14l1.5 5.5z"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-5h4v5"/><path d="M9.5 4 9 9.5M14.5 4l.5 5.5" opacity=".55"/></symbol><symbol id="i-missions" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Missions</title><circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><path d="M10.5 10.5h3v3h-3z" fill="currentColor" stroke="none"/></symbol><symbol id="i-events" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Events</title><path d="M5.5 5h13L20 6.5V19l-1.5 1.5h-13L4 19V6.5z"/><path d="M4 10h16"/><path d="M8.5 2.5v4M15.5 2.5v4"/><path d="M7.5 13h2v2h-2zM11 13h2v2h-2zM14.5 13h2v2h-2z" fill="currentColor" stroke="none"/><path d="M7.5 16.5h2v2h-2z" fill="currentColor" stroke="none" fill-opacity=".55"/></symbol><symbol id="i-deliveries" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Deliveries</title><path d="M5.5 3.5h9l4 4v13h-13z"/><path d="M14.5 3.5v4h4"/><path d="m8.5 12.5 2 2 4-4.5"/><path d="M8.5 17.5h7" opacity=".55"/></symbol><symbol id="i-members" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Members</title><circle cx="9" cy="8" r="3"/><path d="M3.5 20v-2l2.5-3.5h6L14.5 18v2z"/><path d="M15.5 5.3a3 3 0 0 1 0 5.4" opacity=".55"/><path d="M17 14.5 20.5 18v2" opacity=".55"/></symbol><symbol id="i-logs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Party Logs</title><path d="M3.5 5.5l2-2h13l2 2v13l-2 2h-13l-2-2z"/><path d="m7 9.5 3 2.5-3 2.5"/><path d="M12.5 15h5"/><path d="M12.5 10h4" opacity=".55"/></symbol><symbol id="i-changelog" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Change log</title><path d="M4.2 8.5A8.5 8.5 0 1 1 3.6 12"/><path d="M3.8 4v4.5h4.5"/><path d="M12 7.5V12l3 2" /></symbol><symbol id="i-database" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Database</title><path d="M5.5 3.5h13l1 1v3l-1 1h-13l-1-1v-3z"/><path d="M5.5 9.5h13l1 1v3l-1 1h-13l-1-1v-3z"/><path d="M5.5 15.5h13l1 1v3l-1 1h-13l-1-1v-3z"/><path d="M7.5 5.2h1.5v1.5H7.5zM7.5 11.2h1.5v1.5H7.5zM7.5 17.2h1.5v1.5H7.5z" fill="currentColor" stroke="none"/></symbol><symbol id="i-bell" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Notifications</title><path d="M12 3 8 4.5 6.5 8.5V13L4 17v1.5h16V17l-2.5-4V8.5L16 4.5z"/><path d="M10 21h4"/><path d="M2.5 9v2.5M21.5 9v2.5" opacity=".55"/></symbol><symbol id="i-menu" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Menu</title><path d="M4 6h16M4 12h11M4 18h16"/></symbol><symbol id="i-chevron-down" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Dropdown</title><path d="m6 9.5 6 6 6-6"/></symbol><symbol id="i-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Close</title><path d="m6 6 12 12M18 6 6 18"/></symbol><symbol id="i-external" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>External link</title><path d="M14 4h6v6"/><path d="m20 4-9 9"/><path d="M18 14v6H4V6h6"/></symbol><symbol id="i-arrow-right" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Next</title><path d="M3.5 12h15"/><path d="m14 7 5 5-5 5"/></symbol><symbol id="i-prio-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Priority (on)</title><path d="M12 2.5 21 11.5v6L12 8.5l-9 9v-6z" fill="currentColor" stroke="none"/><path d="M3 20h18v2H3z" fill="currentColor" stroke="none"/></symbol><symbol id="i-prio-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Priority (off)</title><path d="m4.5 14.5 7.5-7.5 7.5 7.5"/><path d="M4.5 20.5h15"/></symbol><symbol id="i-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Done</title><path d="m4.5 12.5 5 5L19.5 7"/></symbol><symbol id="i-waypoint" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Take mission</title><path d="M12 21.5l-6-8V7.5L12 3l6 4.5v6z"/><path d="M10.5 8.5h3v3h-3z" fill="currentColor" stroke="none"/></symbol><symbol id="i-grid" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Cards</title><path d="M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z"/></symbol><symbol id="i-list" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>List</title><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 5h2v2H4zM4 11h2v2H4zM4 17h2v2H4z" fill="currentColor" stroke="none"/></symbol><symbol id="i-cur-akp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AKP currency</title><path d="M12 2.5 20 7v10l-8 4.5L4 17V7z"/><path d="m8.5 16 3.5-8 3.5 8M9.8 13.5h4.4"/></symbol><symbol id="i-cur-auec" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>aUEC currency</title><path d="M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7z"/><path d="M9.8 9.8h4.7V16H9.8v-3.5h4.7"/><path d="M12 5.5v1.2M12 17.3v1.2" opacity=".55"/></symbol><symbol id="i-nav-account" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>My Account</title><circle cx="12" cy="8.5" r="3"/><path d="M5.5 20v-2l3-3.5h7l3 3.5v2z"/></symbol><symbol id="i-nav-vault" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AzKz Vault</title><path d="M4.5 4.5h15v15h-15z"/><circle cx="12" cy="12" r="3.5"/><path d="M12 6v2.5M12 15.5V18M6 12h2.5M15.5 12H18"/><path d="M3 8.5h1.5M3 15.5h1.5" opacity=".55"/></symbol><symbol id="i-nav-shop" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AKP Shop</title><path d="M5 8h14l1 12.5H4z"/><path d="M9 11V7l1.5-2.5h3L15 7v4"/></symbol><symbol id="i-nav-admin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Admin</title><path d="M4 7h16M4 12h16M4 17h16" opacity=".55"/><path d="M14 5h3v4h-3zM7 10h3v4H7zM13 15h3v4h-3z" fill="currentColor" stroke="none"/></symbol>`;

  // Admin tab (data-tab / data-go of mobile.js) -> icon
  const SIDEBAR = {
    review: 'review', admin_requests: 'requests', admin_auec: 'auec', admin_akp: 'akp',
    admin_inventory: 'inventory', admin_items: 'items', admin_listings: 'listings',
    admin_missions: 'missions', admin_events: 'events', admin_deliveries: 'deliveries',
    admin_members: 'members', admin_logs: 'logs', admin_log: 'changelog', admin_database: 'database',
  };
  // Symbol -> icon (a symbol is replaced only at the start or the end of a button / link text)
  const LEADING = { '✕': 'close', '☰': 'menu', '▾': 'chevron-down', '▦': 'grid', '★': 'prio-on', '☆': 'prio-off', '✓': 'check', '▶': 'waypoint' };
  const TRAILING = { '↗': 'external', '→': 'arrow-right', '▾': 'chevron-down' };
  const EMOJI = /^[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F\s]+$/u;

  const CSS = `
.ico{width:1.25em;height:1.25em;vertical-align:-.26em;flex:none;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linejoin:miter;stroke-linecap:square}
.ico.lead{margin-right:.45em}.ico.trail{margin-left:.4em}.ico.mid{margin:0 .4em}
.ico.only{width:1.15em;height:1.15em;vertical-align:middle}
.ico-akp{color:var(--akp,#4de3f0)}.ico-auec{color:#e6c366}
#bell .ico{width:1.4em;height:1.4em;vertical-align:middle}
#brand .ico{width:.95em;height:.95em;vertical-align:-.12em;margin-left:.3em}
.an2-ico{display:inline-grid;place-items:center;line-height:0}
.an2-ico .ico{width:20px;height:20px;vertical-align:middle;margin:0}
.nav-ico{display:none;margin-right:.45em}
@media (max-width:700px){#nav .nav-ico{display:inline-block}}
@media (prefers-reduced-motion:no-preference){.ico{transition:color .15s}}
`;

  function install() {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.style.cssText = 'position:absolute;overflow:hidden';
    svg.innerHTML = SPRITE;
    document.body.prepend(svg);
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
  }

  const known = () => window.AzKzIcons.names;
  function el(name, cls) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ico ' + (cls || '') + (name === 'cur-akp' ? ' ico-akp' : name === 'cur-auec' ? ' ico-auec' : ''));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }
  const html = (name, cls) => el(name, cls).outerHTML;

  // ---------- replacements ----------
  const SKIP = 'script,style,textarea,select,option,[data-noicons]';
  const HOST = 'button,a,summary,[role="button"],#bell,#brand';
  function label(host, name) {
    if (name && host && !host.getAttribute('aria-label') && !(host.textContent || '').trim()) host.setAttribute('aria-label', name);
  }
  function text(t) {
    const p = t.parentElement;
    if (!p || p.closest(SKIP)) return;
    const s = t.nodeValue;
    if (p.classList.contains('an2-ico')) { sidebar(p.parentNode); return; } // an emoji written into a sidebar icon
    if (!s || s.length > 80) return;
    const host = p.closest(HOST);

    // 14 emojis of the sidebar / bell: handled by element below. Any other lone emoji in a host: leave it.
    if (host) {
      const bare = s.trim();
      // the whole text is one symbol: an icon-only button
      if (bare.length === 1 && (LEADING[bare] || (TRAILING[bare] && bare !== '▾'))) {
        const name = bare === '☰' && host.dataset && host.dataset.mode === 'list' ? 'list' : (LEADING[bare] || TRAILING[bare]);
        t.replaceWith(el(name, 'only'));
        label(host, name === 'close' ? (host.closest('dialog,#detail') ? 'Close' : 'Remove') : name === 'prio-on' || name === 'prio-off' ? 'Priority' : '');
        return;
      }
      const lead = /^(\s*)([✕☰▾▦★☆✓▶])\s+/.exec(s);
      if (lead) {
        const name = lead[2] === '☰' && host.dataset && host.dataset.mode === 'list' ? 'list' : LEADING[lead[2]];
        t.replaceWith(el(name, 'lead'), document.createTextNode(s.slice(lead[0].length)));
        return;
      }
      const tail = /\s+([↗→])\s*$/.exec(s);
      if (tail) {
        t.replaceWith(document.createTextNode(s.slice(0, tail.index)), el(TRAILING[tail[1]], 'trail'));
        return;
      }
    }
    // "300 AKP → 300 aUEC" (conversion rows)
    const conv = /^(\s*[\d.,]+\s*AKP)\s*→\s*([\d.,]+\s*aUEC\s*)$/.exec(s);
    if (conv) {
      t.replaceWith(document.createTextNode(conv[1]), el('arrow-right', 'mid'), document.createTextNode(conv[2]));
      return;
    }
    // Balance in the header: "500 AKP" gets the AKP icon in front
    if (p.closest('#who') && /^\s*[\d.,]+\s*AKP\s*$/.test(s)) {
      const before = t.previousSibling;
      if (!(before && before.nodeType === 1 && before.classList.contains('ico-akp'))) t.before(el('cur-akp', 'lead'));
    }
  }
  function sidebar(root) {
    const boxes = root.querySelectorAll ? [...root.querySelectorAll('.an2-ico')] : [];
    if (root.classList && root.classList.contains('an2-ico')) boxes.push(root);
    boxes.forEach(box => {
      const go = box.closest('[data-go]');
      const name = go && SIDEBAR[go.dataset.go];
      if (name && !box.querySelector('svg.ico')) box.replaceChildren(el(name));
    });
  }
  function bell() {
    const b = document.getElementById('bell');
    const s = b && b.querySelector('span[aria-hidden]');
    if (s && !s.querySelector('svg.ico') && EMOJI.test(s.textContent || '')) s.replaceChildren(el('bell'));
  }
  function nav() {
    document.querySelectorAll('#nav button').forEach(b => {
      if (b.querySelector(':scope > .nav-ico')) return;
      const name = b.dataset.section === 'admin' ? 'nav-admin' : b.dataset.section === 'market' ? 'nav-shop'
        : b.dataset.view === 'home' ? 'nav-account' : b.dataset.view === 'vault' ? 'nav-vault' : '';
      if (name) b.prepend(el(name, 'nav-ico'));
    });
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { text(root); return; }
    if (root.nodeType !== 1) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const list = [];
    while (w.nextNode()) list.push(w.currentNode);
    list.forEach(text);
    sidebar(root);
  }

  // ---------- run + watch ----------
  const queue = new Set();
  let queued = false;
  function flush() {
    queued = false;
    const items = [...queue];
    queue.clear();
    items.forEach(n => { if (n.isConnected) walk(n); });
    bell();
    nav();
  }
  function schedule(node) {
    queue.add(node);
    if (!queued) { queued = true; requestAnimationFrame(flush); }
  }
  function start() {
    install();
    walk(document.body);
    bell();
    nav();
    new MutationObserver(records => {
      records.forEach(r => {
        if (r.type === 'characterData') schedule(r.target);
        else r.addedNodes.forEach(n => schedule(n));
      });
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  window.AzKzIcons = { names: ["review", "requests", "auec", "akp", "inventory", "items", "listings", "missions", "events", "deliveries", "members", "logs", "changelog", "database", "bell", "menu", "chevron-down", "close", "external", "arrow-right", "prio-on", "prio-off", "check", "waypoint", "grid", "list", "cur-akp", "cur-auec", "nav-account", "nav-vault", "nav-shop", "nav-admin"], el, svg: html, apply: walk };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
