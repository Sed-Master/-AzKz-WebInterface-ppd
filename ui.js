// =====================================================================================================================
// AzKz portal - ui.js: layout helpers that run AFTER app.js (index.html loads it last). Styles: styles.css.
// It does not change how the portal works: it reads what app.js draws and adds or rearranges controls.
//
// PARTS (each in its own try block, so one error does not stop the others):
//   1. Sidebar and phone layout   Admin menu by screen width (sidebar > 900 px, rows 701-900 px, dropdown on phones),
//                                 the market tabs as a dropdown on phones, the Add to Vault bottom bar on phones.
//                                 ADMIN_GROUPS: which Admin tab goes in which area (edit there to move a tab).
//                                 META: icon and tooltip of each Admin tab.
//   2. Icons                      SVG sprite that replaces emojis and text symbols (also in content drawn later).
//                                 window.AzKzIcons.el(name) / .svg(name). SIDEBAR: icon of each Admin tab.
//   3. Admin tab headers          TABS: title, icon and an optional one-line hint of every Admin tab.
//      and hideable forms         FORMS: the forms with "Hide / Show"; their state is remembered (localStorage
//                                 "portal_admin_forms"). window.AzKzAdminUI.open(id) / .setAll(closed).
//   4. Tools menu                 AzKz menu > Tools: folded list of external links (only for signed-in users).
// It reads window.AzKzApp.state (set by app.js) to know the current page and tab.
// =====================================================================================================================

// ===================================== 1. Sidebar and phone layout =====================================
try {
// Phone layout and the Admin menu (sidebar). It reads the buttons app.js already draws and clicks them for you,
// so every page keeps working. Styles: styles.css, section "Phone layout and Admin sidebar".
//
//   * Admin menu by screen width:
//       wider than 900 px  sidebar: a vertical menu on the left, the areas as headings, counters of pending work.
//                          The button at its top folds it into a narrow strip of icons (and opens it again). The choice is
//                          remembered; until you choose, it starts folded on screens narrower than 1100 px.
//       701 to 900 px      two rows: the 4 areas, then the sections of the active area
//       up to 700 px       one dropdown with the areas as headings
//   * Other rows of 3 or more tabs (AKP Shop, AzKz Vault groups, Add to Vault categories): a dropdown on phones.
//   * Add to Vault: the Submit button and its message stay at the bottom of the window on phones.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const tabsBox = $('tabs');
  if (!tabsBox) return;
  const page = tabsBox.closest('[data-page]');
  const appState = () => (window.AzKzApp && window.AzKzApp.state) || {};
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // The menu layout switch of stage 5 is gone: forget the layout it saved.
  try { localStorage.removeItem('portal_admin_nav'); } catch (e) { /* ignore */ }

  // ---------- Admin areas: edit here to move a tab ----------
  // "tabs" are the data-tab names of the Admin buttons of index.html. A tab that is not listed goes to "More".
  // The icon is shown in the sidebar; the hint is its tooltip.
  const ADMIN_GROUPS = [
    { id: 'process', label: 'Review & pay', tabs: ['review', 'admin_requests', 'admin_auec', 'admin_akp'] },
    { id: 'stock', label: 'Edit Items & Stock', tabs: ['admin_inventory', 'admin_items', 'admin_images', 'admin_listings'] },
    { id: 'missions', label: 'Missions & events', tabs: ['admin_missions', 'admin_events'] },
    { id: 'records', label: 'Members & records', tabs: ['admin_deliveries', 'admin_members', 'admin_logs', 'admin_log', 'admin_database'] },
  ];
  const META = {
    review: ['✅', 'Add to Vault deliveries and party loot waiting for approval'],
    admin_requests: ['📨', 'Requests sent to the Org'],
    admin_auec: ['🪙', 'aUEC to pay in game'],
    admin_akp: ['💰', 'Give or remove AKP, wallet options, conversions'],
    admin_inventory: ['📦', 'What the vault holds and who holds it'],
    admin_items: ['🏷️', 'Item list, prices and minimum stock'],
    admin_images: ['🖼️', 'Upload and review images'],
    admin_listings: ['🛒', 'Listings of the AKP Shop'],
    admin_missions: ['🎯', 'Create and follow missions'],
    admin_events: ['📅', 'Events of the Org'],
    admin_deliveries: ['🧾', 'Register of everything delivered'],
    admin_members: ['👥', 'Members and game links'],
    admin_logs: ['📜', 'Party logs sent from the app'],
    admin_log: ['🕓', 'Change log of the admins'],
    admin_database: ['🛠️', 'Health checks and cleanup'],
  };
  const ALIAS = { publish: 'admin_listings' }; // a page of the Admin that has no tab button of its own

  // ---------- helpers ----------
  const later = fn => {
    let queued = false;
    return () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; fn(); });
    };
  };
  function observe(node, fn) {
    new MutationObserver(later(fn)).observe(node, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-pressed', 'hidden'],
    });
  }
  // A native dropdown (the phone shows its own comfortable list) placed before "anchor".
  function picker(anchor, caption, extraClass) {
    const wrap = el('label', 'm-pick' + (extraClass ? ' ' + extraClass : ''));
    const label = el('span', 'm-pick-l', caption);
    const select = el('select');
    wrap.append(label, select);
    anchor.before(wrap);
    let handler = null;
    let signature = '';
    select.addEventListener('change', () => { if (handler) handler(select.value); });
    return {
      show: on => wrap.classList.toggle('on', !!on),
      // options: [{ value, text, group? }]; selected: a value (or '' for none).
      set(options, selected, onPick, captionText) {
        handler = onPick;
        if (captionText !== undefined) label.textContent = captionText;
        const next = JSON.stringify([options, selected]);
        if (next === signature) return;
        signature = next;
        select.replaceChildren();
        const heads = new Map();
        options.forEach(o => {
          const option = new Option(o.text, o.value);
          if (!o.group) { select.append(option); return; }
          if (!heads.has(o.group)) {
            const head = document.createElement('optgroup');
            head.label = o.group;
            heads.set(o.group, head);
            select.append(head);
          }
          heads.get(o.group).append(option);
        });
        if (options.some(o => o.value === selected)) select.value = selected; else select.selectedIndex = -1;
      },
    };
  }

  // ---------- rows of pills that turn into a dropdown on phones ----------
  // The pills stay (they are what app.js updates); on phones CSS hides them and the dropdown clicks the real button.
  function watchPills(container, caption, { auto }) {
    const pick = picker(container, caption);
    const visible = () => [...container.querySelectorAll('button')].filter(b => !b.hidden);
    const run = () => {
      const list = visible();
      const on = list.length >= 3;
      pick.show(on);
      container.classList.toggle('m-as-select', on);
      pick.set(list.map((b, i) => ({ value: String(i), text: b.textContent.trim() })),
        String(list.findIndex(b => b.getAttribute('aria-pressed') === 'true')),
        value => { const b = visible()[Number(value)]; if (b) b.click(); });
    };
    if (auto) observe(container, run);
    run();
    return { pick, run, container };
  }
  const market = watchPills(tabsBox, 'Section', { auto: false });
  ['vault-groups', 'trade-tabs'].forEach(id => {
    const node = $(id);
    if (node) watchPills(node, 'Category', { auto: true });
  });

  // ---------- Admin menu ----------
  const toolbar = tabsBox.parentElement;
  const adminBox = el('div', 'an2');
  adminBox.id = 'admin-nav2';
  adminBox.hidden = true;
  const groupRow = el('div', 'pills an2-groups');
  groupRow.setAttribute('role', 'group');
  groupRow.setAttribute('aria-label', 'Admin area');
  adminBox.append(groupRow);
  const adminPick = picker(groupRow, 'Admin', 'an2-pick');   // first child of adminBox
  const tabRow = el('div', 'pills an2-tabs');
  tabRow.setAttribute('role', 'group');
  tabRow.setAttribute('aria-label', 'Admin section');
  const side = el('nav', 'an2-side');
  side.setAttribute('aria-label', 'Admin sections');
  adminBox.append(tabRow, side);
  toolbar.append(adminBox);

  // ---------- Fold / open the sidebar (wide screens) ----------
  const SIDE_KEY = 'portal_admin_side'; // 'open' | 'closed'; nothing saved = automatic by width
  const narrow = window.matchMedia('(max-width: 1099px)');
  const savedSide = () => { try { return localStorage.getItem(SIDE_KEY); } catch (e) { return null; } };
  const isFolded = () => (savedSide() === 'closed' ? true : savedSide() === 'open' ? false : narrow.matches);
  const toggle = el('button', 'an2-toggle');
  toggle.type = 'button';
  toggle.append(el('span', 'an2-ico an2-chev'), el('span', 'an2-name'));
  function applyFold() {
    const folded = isFolded();
    page.classList.toggle('an-side-collapsed', folded);
    toggle.setAttribute('aria-expanded', String(!folded));
    const label = folded ? 'Show menu' : 'Hide menu';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.querySelector('.an2-chev').textContent = folded ? '»' : '«';
    toggle.querySelector('.an2-name').textContent = label;
  }
  toggle.onclick = () => {
    try { localStorage.setItem(SIDE_KEY, isFolded() ? 'open' : 'closed'); } catch (e) { /* ignore */ }
    applyFold();
  };
  if (narrow.addEventListener) narrow.addEventListener('change', applyFold);
  applyFold();
  const titleRow = page.querySelector('.page-title');
  const lastTab = {};
  let shape = '';

  // The Admin buttons that app.js shows now, arranged in groups (empty groups are left out).
  function adminModel() {
    const buttons = [...tabsBox.querySelectorAll('[data-tab]')].filter(b => !b.hidden && b.dataset.group === 'admin');
    if (!buttons.length) return null;
    const byTab = new Map(buttons.map(b => [b.dataset.tab, b]));
    const groups = ADMIN_GROUPS.map(g => ({ id: g.id, label: g.label, items: g.tabs.filter(t => byTab.has(t)).map(t => byTab.get(t)) }))
      .filter(g => g.items.length);
    const known = new Set(ADMIN_GROUPS.flatMap(g => g.tabs));
    const rest = buttons.filter(b => !known.has(b.dataset.tab));
    if (rest.length) groups.push({ id: 'more', label: 'More', items: rest });
    return groups;
  }
  // "Review sales (3)" counts pending work: the group shows the same number.
  const pendingOf = b => { const m = /\((\d+)\)\s*$/.exec(b.textContent); return m ? Number(m[1]) : 0; };
  const plain = b => b.textContent.replace(/\s*\(\d+\)\s*$/, '').trim();
  const groupCount = g => g.items.reduce((s, b) => s + pendingOf(b), 0);
  const groupText = g => g.label + (groupCount(g) ? ` (${groupCount(g)})` : '');
  const badge = n => (n ? el('span', 'an2-badge', String(n)) : null);

  function syncAdmin(groups) {
    const wanted = ALIAS[appState().tab] || appState().tab;
    const current = groups.find(g => g.items.some(b => b.dataset.tab === wanted)) || groups[0];
    const active = current.items.some(b => b.dataset.tab === wanted) ? wanted : current.items[0].dataset.tab;
    lastTab[current.id] = active;
    const click = tab => { const real = tabsBox.querySelector(`[data-tab="${tab}"]`); if (real) real.click(); };
    const total = groups.reduce((s, g) => s + g.items.length, 0);
    // One section only (a reviewer who is not admin): no menu at all, only the title.
    const sidebar = total > 1;
    page.classList.add('an-admin');
    page.classList.toggle('an-mode-sidebar', sidebar);

    const sig = JSON.stringify([sidebar, current.id, active, groups.map(g => [g.id, groupText(g), g.items.map(b => [b.dataset.tab, b.textContent.trim()])])]);
    if (sig !== shape) {
      shape = sig;
      // groups
      groupRow.hidden = groups.length < 2;
      groupRow.replaceChildren(...groups.map(g => {
        const b = el('button', '', groupText(g));
        b.type = 'button';
        b.dataset.go = g.id;
        b.onclick = () => click(lastTab[g.id] && g.items.some(x => x.dataset.tab === lastTab[g.id]) ? lastTab[g.id] : g.items[0].dataset.tab);
        return b;
      }));
      tabRow.replaceChildren(...current.items.map(real => {
        const b = el('button', '', real.textContent.trim());
        b.type = 'button';
        b.dataset.go = real.dataset.tab;
        b.onclick = () => click(real.dataset.tab);
        return b;
      }));
      // sidebar
      side.replaceChildren(toggle, ...groups.flatMap(g => {
        const head = el('p', 'an2-side-head');
        head.append(el('span', 'an2-hl', g.label));
        const list = g.items.map(real => {
          const b = el('button', 'an2-side-item');
          b.type = 'button';
          b.dataset.go = real.dataset.tab;
          const hint = (META[real.dataset.tab] || [])[1] || '';
          b.title = plain(real) + (hint ? ' - ' + hint : ''); // the folded strip shows only icons
          b.setAttribute('aria-label', plain(real));
          const ico = el('span', 'an2-ico', (META[real.dataset.tab] || ['•'])[0]);
          ico.setAttribute('aria-hidden', 'true');
          b.append(ico, el('span', 'an2-name', plain(real)));
          const c = badge(pendingOf(real));
          if (c) b.append(c);
          b.onclick = () => click(real.dataset.tab);
          return b;
        });
        return [head, ...list];
      }));
    }
    groupRow.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.go === current.id)));
    tabRow.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.go === active)));
    side.querySelectorAll('button').forEach(b => b.setAttribute('aria-current', b.dataset.go === active ? 'page' : 'false'));

    // Dropdown (phones). The areas are its headings.
    const options = groups.flatMap(g => g.items.map(b => ({ value: b.dataset.tab, text: b.textContent.trim(), group: groups.length > 1 ? groupText(g) : undefined })));
    adminPick.show(options.length > 1);
    adminPick.set(options, active, click, groups.length > 1 ? 'Admin · ' + groupText(current) : 'Admin');
  }

  // The sidebar is a column of the page (wide screens); narrower screens show the menu in the toolbar (CSS).
  function place(sidebar) {
    if (sidebar && adminBox.parentElement !== page) page.insertBefore(adminBox, titleRow ? titleRow.nextSibling : page.firstChild);
    if (!sidebar && adminBox.parentElement !== toolbar) toolbar.append(adminBox);
  }

  function syncTabs() {
    const groups = adminModel();
    if (groups) {
      tabsBox.classList.add('an2-hide');
      tabsBox.classList.remove('m-as-select');
      market.pick.show(false);
      adminBox.hidden = false;
      syncAdmin(groups);
      place(page.classList.contains('an-mode-sidebar'));
    } else {
      tabsBox.classList.remove('an2-hide');
      place(false);
      adminBox.hidden = true;
      adminPick.show(false);
      page.classList.remove('an-admin', 'an-mode-sidebar');
      market.run();
    }
  }
  observe(tabsBox, syncTabs);
  syncTabs();

  // ---------- Add to Vault: the Submit button and its message in one bar (fixed at the bottom on phones) ----------
  (() => {
    const submit = $('trade-submit');
    const message = $('trade-msg');
    if (!submit || !message || (submit.parentElement && submit.parentElement.classList.contains('m-bar'))) return;
    const bar = el('div', 'm-bar');
    submit.before(bar);
    bar.append(submit, message); // phones show the message above the button (CSS)
  })();
})();
} catch (err) { console.error('[sidebar]', err); }

// ===================================== 2. Icons =====================================
try {
// HUD icon set (SVG). app.js and part 1 keep drawing emojis and text symbols; this part swaps them for the SVG
// icons, also in content drawn later. Styles: styles.css, section "Icons".
//
//   * Style: 24x24 grid, 1.75 stroke, mitered corners, chamfered shapes. They use "currentColor": they follow the
//     text color, the active state of a button, and the theme. Currency icons: AKP cyan, aUEC gold.
//   * Admin sidebar: icons by section (see SIDEBAR). Main menu: icons shown on phones (up to 700 px).
//   * Use one yourself:  AzKzIcons.svg('akp') -> HTML string,  AzKzIcons.el('akp', 'lead') -> element.
(() => {
  'use strict';
  if (window.AzKzIcons) return;
  const NS = 'http://www.w3.org/2000/svg';
  const SPRITE = `<symbol id="i-review" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Review sales</title><path d="M12 2.5 20 5.5v6.5l-8 9.5-8-9.5V5.5z"/><path d="m8.5 11.7 2.4 2.4 4.6-5"/></symbol><symbol id="i-requests" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Open requests</title><path d="M5.5 3.5h13l2 2v10l-2 2H12l-4.5 3.5v-3.5h-2l-2-2v-10z"/><path d="M7.5 8.5h9"/><path d="M7.5 12h5.5" opacity=".55"/></symbol><symbol id="i-auec" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>aUEC to pay</title><path d="M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7z"/><path d="M9.8 9.8h4.7V16H9.8v-3.5h4.7"/></symbol><symbol id="i-akp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AKP</title><path d="M12 2.5 20 7v10l-8 4.5L4 17V7z"/><path d="m12 7.5 1.4 3.1 3.1 1.4-3.1 1.4-1.4 3.1-1.4-3.1L7.5 12l3.1-1.4z" fill="currentColor" fill-opacity=".3"/></symbol><symbol id="i-inventory" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Inventory</title><path d="M3.5 5.5l2-2h13l2 2v13l-2 2h-13l-2-2z"/><path d="M9 6.5v11M15 6.5v11" opacity=".55"/><path d="M3.5 9.5h17"/></symbol><symbol id="i-items" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Item list</title><path d="M3.5 3.5H12l8.5 8.5-8.5 8.5-8.5-8.5z"/><path d="M7 7h2v2H7z" fill="currentColor" stroke="none"/><path d="m10.5 10.5 3.5 3.5" opacity=".55"/></symbol><symbol id="i-listings" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Shop listings</title><path d="M3.5 9.5 5 4h14l1.5 5.5z"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-5h4v5"/><path d="M9.5 4 9 9.5M14.5 4l.5 5.5" opacity=".55"/></symbol><symbol id="i-missions" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Missions</title><circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><path d="M10.5 10.5h3v3h-3z" fill="currentColor" stroke="none"/></symbol><symbol id="i-events" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Events</title><path d="M5.5 5h13L20 6.5V19l-1.5 1.5h-13L4 19V6.5z"/><path d="M4 10h16"/><path d="M8.5 2.5v4M15.5 2.5v4"/><path d="M7.5 13h2v2h-2zM11 13h2v2h-2zM14.5 13h2v2h-2z" fill="currentColor" stroke="none"/><path d="M7.5 16.5h2v2h-2z" fill="currentColor" stroke="none" fill-opacity=".55"/></symbol><symbol id="i-deliveries" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Deliveries</title><path d="M5.5 3.5h9l4 4v13h-13z"/><path d="M14.5 3.5v4h4"/><path d="m8.5 12.5 2 2 4-4.5"/><path d="M8.5 17.5h7" opacity=".55"/></symbol><symbol id="i-members" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Members</title><circle cx="9" cy="8" r="3"/><path d="M3.5 20v-2l2.5-3.5h6L14.5 18v2z"/><path d="M15.5 5.3a3 3 0 0 1 0 5.4" opacity=".55"/><path d="M17 14.5 20.5 18v2" opacity=".55"/></symbol><symbol id="i-logs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Party Logs</title><path d="M3.5 5.5l2-2h13l2 2v13l-2 2h-13l-2-2z"/><path d="m7 9.5 3 2.5-3 2.5"/><path d="M12.5 15h5"/><path d="M12.5 10h4" opacity=".55"/></symbol><symbol id="i-changelog" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Change log</title><path d="M4.2 8.5A8.5 8.5 0 1 1 3.6 12"/><path d="M3.8 4v4.5h4.5"/><path d="M12 7.5V12l3 2" /></symbol><symbol id="i-database" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Database</title><path d="M5.5 3.5h13l1 1v3l-1 1h-13l-1-1v-3z"/><path d="M5.5 9.5h13l1 1v3l-1 1h-13l-1-1v-3z"/><path d="M5.5 15.5h13l1 1v3l-1 1h-13l-1-1v-3z"/><path d="M7.5 5.2h1.5v1.5H7.5zM7.5 11.2h1.5v1.5H7.5zM7.5 17.2h1.5v1.5H7.5z" fill="currentColor" stroke="none"/></symbol><symbol id="i-images" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Images</title><path d="M3.5 5.5l2-2h13l2 2v13l-2 2h-13l-2-2z"/><path d="m4 17.5 5-5 3.5 3.5 2.5-2.5 5 4.5"/><path d="M14.5 7.5h2v2h-2z" fill="currentColor" stroke="none"/></symbol><symbol id="i-bell" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Notifications</title><path d="M12 3 8 4.5 6.5 8.5V13L4 17v1.5h16V17l-2.5-4V8.5L16 4.5z"/><path d="M10 21h4"/><path d="M2.5 9v2.5M21.5 9v2.5" opacity=".55"/></symbol><symbol id="i-menu" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Menu</title><path d="M4 6h16M4 12h11M4 18h16"/></symbol><symbol id="i-chevron-down" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Dropdown</title><path d="m6 9.5 6 6 6-6"/></symbol><symbol id="i-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Close</title><path d="m6 6 12 12M18 6 6 18"/></symbol><symbol id="i-external" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>External link</title><path d="M14 4h6v6"/><path d="m20 4-9 9"/><path d="M18 14v6H4V6h6"/></symbol><symbol id="i-arrow-right" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Next</title><path d="M3.5 12h15"/><path d="m14 7 5 5-5 5"/></symbol><symbol id="i-prio-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Priority (on)</title><path d="M12 2.5 21 11.5v6L12 8.5l-9 9v-6z" fill="currentColor" stroke="none"/><path d="M3 20h18v2H3z" fill="currentColor" stroke="none"/></symbol><symbol id="i-prio-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Priority (off)</title><path d="m4.5 14.5 7.5-7.5 7.5 7.5"/><path d="M4.5 20.5h15"/></symbol><symbol id="i-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Done</title><path d="m4.5 12.5 5 5L19.5 7"/></symbol><symbol id="i-waypoint" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Take mission</title><path d="M12 21.5l-6-8V7.5L12 3l6 4.5v6z"/><path d="M10.5 8.5h3v3h-3z" fill="currentColor" stroke="none"/></symbol><symbol id="i-grid" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Cards</title><path d="M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z"/></symbol><symbol id="i-list" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>List</title><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 5h2v2H4zM4 11h2v2H4zM4 17h2v2H4z" fill="currentColor" stroke="none"/></symbol><symbol id="i-cur-akp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AKP currency</title><path d="M12 2.5 20 7v10l-8 4.5L4 17V7z"/><path d="m8.5 16 3.5-8 3.5 8M9.8 13.5h4.4"/></symbol><symbol id="i-cur-auec" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>aUEC currency</title><path d="M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7z"/><path d="M9.8 9.8h4.7V16H9.8v-3.5h4.7"/><path d="M12 5.5v1.2M12 17.3v1.2" opacity=".55"/></symbol><symbol id="i-nav-account" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>My Account</title><circle cx="12" cy="8.5" r="3"/><path d="M5.5 20v-2l3-3.5h7l3 3.5v2z"/></symbol><symbol id="i-nav-vault" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AzKz Vault</title><path d="M4.5 4.5h15v15h-15z"/><circle cx="12" cy="12" r="3.5"/><path d="M12 6v2.5M12 15.5V18M6 12h2.5M15.5 12H18"/><path d="M3 8.5h1.5M3 15.5h1.5" opacity=".55"/></symbol><symbol id="i-nav-shop" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>AKP Shop</title><path d="M5 8h14l1 12.5H4z"/><path d="M9 11V7l1.5-2.5h3L15 7v4"/></symbol><symbol id="i-nav-admin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="miter" stroke-linecap="square"><title>Admin</title><path d="M4 7h16M4 12h16M4 17h16" opacity=".55"/><path d="M14 5h3v4h-3zM7 10h3v4H7zM13 15h3v4h-3z" fill="currentColor" stroke="none"/></symbol>`;

  // Admin tab (data-tab of index.html / data-go of the sidebar, part 1) -> icon
  const SIDEBAR = {
    review: 'review', admin_requests: 'requests', admin_auec: 'auec', admin_akp: 'akp',
    admin_inventory: 'inventory', admin_items: 'items', admin_images: 'images', admin_listings: 'listings',
    admin_missions: 'missions', admin_events: 'events', admin_deliveries: 'deliveries',
    admin_members: 'members', admin_logs: 'logs', admin_log: 'changelog', admin_database: 'database',
  };
  // Symbol -> icon (a symbol is replaced only at the start or the end of a button / link text)
  const LEADING = { '✕': 'close', '☰': 'menu', '▾': 'chevron-down', '▦': 'grid', '★': 'prio-on', '☆': 'prio-off', '✓': 'check', '▶': 'waypoint' };
  const TRAILING = { '↗': 'external', '→': 'arrow-right', '▾': 'chevron-down' };
  const EMOJI = /^[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F\s]+$/u;

  function install() {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.style.cssText = 'position:absolute;overflow:hidden';
    svg.innerHTML = SPRITE;
    document.body.prepend(svg);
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

  window.AzKzIcons = { names: ["review", "requests", "auec", "akp", "inventory", "items", "images", "listings", "missions", "events", "deliveries", "members", "logs", "changelog", "database", "bell", "menu", "chevron-down", "close", "external", "arrow-right", "prio-on", "prio-off", "check", "waypoint", "grid", "list", "cur-akp", "cur-auec", "nav-account", "nav-vault", "nav-shop", "nav-admin"], el, svg: html, apply: walk };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
} catch (err) { console.error('[icons]', err); }

// ===================================== 3. Admin tab headers and hideable forms =====================================
try {
// Admin tabs: one header per tab and forms that can be hidden. Styles: styles.css, section "Admin tab headers".
// Adds a header (icon, title, short description) to every Admin tab and a "Hide form / Show form" button
// to the forms of the Admin.
//
//   * Each form remembers whether it is hidden (in this browser, also after a reload). They start visible.
//   * A hidden form opens by itself while you edit something from its list ("Edit" on a row), and closes again
//     when you save or clear it. Pressing Hide / Show yourself is what is remembered.
//   * A hidden form next to its list leaves the whole width to the list.
(() => {
  'use strict';
  if (window.AzKzAdminUI) return;
  const page = document.querySelector('[data-page="shop"]');
  if (!page) return;
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const icon = (name, cls) => (window.AzKzIcons && window.AzKzIcons.names.includes(name) ? window.AzKzIcons.el(name, cls) : null);

  // ---------- 1. A header for every Admin tab ----------
  // hint: one short line under the title (only where it says what to do). actions: a button of the tab that moves
  // into the header. absorb (optional): intro elements at the top of the panel that the header replaces.
  const TABS = [
    { tab: 'review', list: 'review-list', title: 'Review sales', icon: 'review', hint: 'Deliveries, purchases and party loot to approve.' },
    { tab: 'admin_akp', title: 'AKP', icon: 'akp' },
    { tab: 'admin_requests', title: 'Open requests', icon: 'requests' },
    { tab: 'admin_auec', title: 'aUEC to pay', icon: 'auec', hint: 'Pay in game, tick the rows and press "Mark as paid".' },
    { tab: 'admin_inventory', title: 'Inventory', icon: 'inventory' },
    { tab: 'admin_items', title: 'Item list', icon: 'items' },
    { tab: 'admin_images', title: 'Images', icon: 'images' },
    { tab: 'admin_listings', title: 'Shop listings', icon: 'listings', actions: '[data-tab="publish"]' },
    { tab: 'admin_missions', title: 'Missions', icon: 'missions' },
    { tab: 'admin_events', title: 'Events', icon: 'events' },
    { tab: 'admin_deliveries', title: 'Deliveries', icon: 'deliveries' },
    { tab: 'admin_members', title: 'Members', icon: 'members' },
    { tab: 'admin_logs', title: 'Party Logs', icon: 'logs' },
    { tab: 'admin_log', title: 'Change log', icon: 'changelog' },
    { tab: 'admin_database', title: 'Database', icon: 'database' },
  ];

  // Removes the intro elements in order (only while they match) and returns the text of the paragraph.
  function absorb(host, tags) {
    let hint = '';
    for (const tag of tags || []) {
      const first = host.firstElementChild;
      if (!first || first.tagName !== tag) break;
      if (tag === 'P') hint = first.textContent.trim();
      first.remove();
    }
    return hint;
  }

  function buildHeader(cfg, hint) {
    const head = el('div', 'ap-head');
    head.dataset.apTab = cfg.tab;
    const box = el('span', 'ap-ico');
    box.setAttribute('aria-hidden', 'true');
    const svg = icon(cfg.icon);
    if (svg) box.append(svg); else box.hidden = true;
    const text = el('p', 'ap-hint', hint || '');
    text.hidden = !hint;
    const actions = el('div', 'ap-actions');
    head.append(box, el('h2', 'ap-title', cfg.title), text, actions);
    return { head, actions };
  }

  TABS.forEach(cfg => {
    if (cfg.list) {
      // Review sales has no panel: its list is the tab. The header sits before it and follows its visibility.
      const list = $(cfg.list);
      if (!list || (list.previousElementSibling && list.previousElementSibling.dataset.apTab === cfg.tab)) return;
      const { head } = buildHeader(cfg, cfg.hint);
      head.classList.add('ap-head-review');
      list.before(head);
      const sync = () => { head.hidden = list.hidden; };
      new MutationObserver(sync).observe(list, { attributes: true, attributeFilter: ['hidden'] });
      sync();
      return;
    }
    const panel = $(cfg.tab + '-panel');
    if (!panel || panel.querySelector(':scope > .ap-head')) return;
    const hint = absorb(panel, cfg.absorb) || cfg.hint || '';
    const { head, actions } = buildHeader(cfg, hint);
    if (cfg.actions) {
      const button = panel.querySelector(cfg.actions);
      if (button) {
        const holder = button.parentElement;
        actions.append(button);
        if (holder && holder !== panel && !holder.children.length && !holder.textContent.trim()) holder.remove();
      }
    }
    panel.prepend(head);
  });

  // ---------- 2. Forms that can be hidden ----------
  const FORMS = ['grant-form', 'conv-settings-form', 'inventory-form', 'catalog-form', 'event-form', 'mission-form'];
  const STORE = 'portal_admin_forms'; // { "<form id>": "closed" }; a form that is not listed is open
  const loadState = () => {
    try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
  };
  const saveState = (id, closed) => {
    const s = loadState();
    if (closed) s[id] = 'closed'; else delete s[id];
    try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (e) { /* without storage it lasts until reload */ }
  };

  function setupForm(id) {
    const form = $(id);
    if (!form || form.querySelector(':scope > .af-head')) return;
    const title = form.querySelector(':scope > h3');
    const head = el('div', 'af-head');
    const button = el('button', 'af-toggle');
    button.type = 'button';
    const chev = el('span', 'af-chev');
    chev.setAttribute('aria-hidden', 'true');
    const svg = icon('chevron-down');
    if (svg) chev.append(svg); else chev.textContent = '▾';
    chev.dataset.noicons = '';
    const label = el('span', 'af-label');
    button.append(chev, label);
    if (title) { form.insertBefore(head, title); head.append(title); } else form.prepend(head);
    head.append(button);
    // Next to its list, a hidden form folds into a thin rail on the left: "+" starts a new entry, "»" opens it.
    const RAIL = { 'inventory-form': ['Vault item form', 'inventory-new'], 'catalog-form': ['Item form', 'catalog-new'],
      'event-form': ['Event form', 'event-new'], 'mission-form': ['Mission form', 'mission-new'],
      'grant-form': ['AKP form', null], 'conv-settings-form': ['Conversion settings', null] }[id];
    const inSplit = !!(form.parentElement && form.parentElement.classList.contains('split'));
    if (RAIL && inSplit) {
      form.classList.add('af-railable');
      const rail = el('div', 'af-rail');
      const fresh = el('button', 'af-rail-btn af-rail-new');
      fresh.type = 'button';
      fresh.title = 'New: open an empty ' + RAIL[0].toLowerCase();
      fresh.setAttribute('aria-label', fresh.title);
      fresh.textContent = '+';
      const openBtn = el('button', 'af-rail-btn');
      openBtn.type = 'button';
      openBtn.title = 'Show the ' + RAIL[0].toLowerCase();
      openBtn.setAttribute('aria-label', openBtn.title);
      openBtn.textContent = '»';
      const label = el('span', 'af-rail-label', RAIL[0]);
      label.setAttribute('aria-hidden', 'true');
      // Forms without "new entry" (AKP, Conversion settings) only get "»".
      rail.append(...(RAIL[1] ? [fresh] : []), openBtn, label);
      form.prepend(rail);
      openBtn.addEventListener('click', () => { button.click(); focusFirst(); });
      fresh.addEventListener('click', () => {
        const clear = $(RAIL[1]);
        if (clear) clear.click();
        if (button.getAttribute('aria-expanded') === 'false') button.click();
        focusFirst();
      });
      // A click on the rail itself (not on a button) opens it too.
      rail.addEventListener('click', e => { if (e.target === rail || e.target === label) openBtn.click(); });
    }
    function focusFirst() {
      const field = form.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not(:disabled), select:not(:disabled), textarea:not(:disabled)');
      if (field) field.focus({ preventScroll: true });
      form.scrollIntoView({ block: 'nearest' });
    }
    let forced = false; // opened by an "Edit", not by the button
    const editing = () => !!title && /^Edit\b/i.test(title.textContent.trim());
    const name = () => (title ? title.textContent.trim() : 'form');
    const split = form.parentElement && form.parentElement.classList.contains('split') ? form.parentElement : null;
    if (split) split.classList.add('af-split');

    // --- Fold / unfold with the same feel as the Admin sidebar (0.2 s, ease) ---
    // Two shapes: next to its list (a 2-column grid) the form folds into a rail on the left and the list takes the
    // room (the grid column animates, as the sidebar does); when the form is above its list it folds into its title
    // bar (the height animates). The content fades while the box moves, so text never jumps.
    const MS = 200;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    // The same condition as the CSS: .split is a 2-column grid from 1200 px, except 1200-1399 px with the sidebar open.
    const wide = window.matchMedia('(min-width: 1200px)');
    const mid = window.matchMedia('(max-width: 1399px)');
    const gridLayout = () => wide.matches && !(mid.matches && page.classList.contains('an-mode-sidebar') && !page.classList.contains('an-side-collapsed'));
    const syncRail = () => { if (split) split.classList.toggle('af-rail-mode', gridLayout()); };
    syncRail();
    [wide, mid].forEach(q => { if (q.addEventListener) q.addEventListener('change', syncRail); });
    new MutationObserver(syncRail).observe(page, { attributes: true, attributeFilter: ['class'] });

    let isClosed = null;
    let run = null; // the animation in progress: { timers, finish }
    const setFinal = closed => {
      form.classList.toggle('af-collapsed', closed);
      if (split) split.classList.toggle('af-split-collapsed', closed);
    };
    // Settles an animation in progress at once (a new click, or a layout change).
    const settle = () => {
      if (!run) return;
      run.timers.forEach(clearTimeout);
      run.finish();
      run = null;
    };
    // Height of the form in a final state, measured without any visible change or transition.
    const heightIn = closed => {
      const saved = [form.className, split ? split.className : ''];
      form.classList.add('af-measure');
      if (split) split.classList.add('af-measure');
      setFinal(closed);
      const h = form.getBoundingClientRect().height;
      form.className = saved[0] + ' af-measure';
      if (split) split.className = saved[1] + ' af-measure';
      void form.offsetHeight; // the old state is back before transitions are allowed again
      form.classList.remove('af-measure');
      if (split) split.classList.remove('af-measure');
      return h;
    };
    const canAnimate = () => !still.matches && !!split && form.offsetParent !== null && split.offsetParent !== null;
    function animateTo(closed) {
      const h0 = form.getBoundingClientRect().height;
      const h1 = heightIn(closed);
      form.classList.add('af-animating', closed ? 'af-closing' : 'af-opening');
      form.style.height = h0 + 'px';
      if (!closed) setFinal(false); // the content is there, invisible, while the box grows
      void form.offsetHeight;
      form.style.height = h1 + 'px';
      if (closed && split) split.classList.add('af-split-collapsed'); // the column / the list start moving
      const timers = [];
      const finish = () => {
        form.classList.remove('af-animating', 'af-closing', 'af-opening');
        form.style.height = '';
        setFinal(closed);
      };
      if (!closed) timers.push(setTimeout(() => form.classList.remove('af-opening'), Math.round(MS * 0.45)));
      timers.push(setTimeout(() => { run = null; finish(); }, MS + 40));
      run = { timers, finish };
    }
    function apply(animate) {
      const closed = !forced && loadState()[id] === 'closed';
      if (closed !== isClosed) {
        settle();
        if (isClosed !== null && animate && canAnimate()) animateTo(closed); else setFinal(closed);
        isClosed = closed;
      }
      button.setAttribute('aria-expanded', String(!closed));
      label.textContent = closed ? 'Show form' : (form.classList.contains('af-railable') ? 'Hide' : 'Hide form');
      button.title = (closed ? 'Show the form: ' : 'Hide the form: ') + name();
    }
    button.addEventListener('click', () => {
      forced = false;
      saveState(id, isClosed !== true);
      apply(true);
    });
    // Some code disables every button of its form while it loads (Conversion settings): this one keeps working.
    new MutationObserver(() => { if (button.disabled) button.disabled = false; })
      .observe(button, { attributes: true, attributeFilter: ['disabled'] });
    if (title) {
      new MutationObserver(() => {
        const now = editing();
        if (now && isClosed) {
          forced = true;
          apply(true);
          // The page tried to show and focus the field while the form was hidden: do it again now.
          form.scrollIntoView({ block: 'start' });
          focusFirst();
        } else if (!now && forced) {
          forced = false;
          apply(true);
        } else {
          apply(true); // keeps the tooltip in step with the title
        }
      }).observe(title, { childList: true, characterData: true, subtree: true });
    }
    apply(false);
  }
  FORMS.forEach(setupForm);

  window.AzKzAdminUI = {
    // Opens a form (also remembered), for example from an "+ Add" button of its list.
    open(id) {
      const form = $(id);
      const b = form && form.querySelector(':scope > .af-head > .af-toggle');
      if (b && b.getAttribute('aria-expanded') === 'false') b.click();
    },
    // Hide or show every form at once (also remembered): AzKzAdminUI.setAll(true) hides them.
    setAll(closed) {
      FORMS.forEach(id => {
        const form = $(id);
        const b = form && form.querySelector(':scope > .af-head > .af-toggle');
        if (b && (b.getAttribute('aria-expanded') === 'false') !== !!closed) b.click();
      });
    },
  };
})();
} catch (err) { console.error('[admin tabs]', err); }
  // ===================================== 4. Tools menu =====================================
  try {
  // AzKz menu > Tools: a folded line that opens the list of external tools. The links are written in index.html
  // (#tools-list); the wrapper has "data-user", so only signed-in users see it. It folds again when the menu closes.
  (() => {
    const menu = document.getElementById('brand-menu');
    const toggle = document.getElementById('tools-toggle');
    const list = document.getElementById('tools-list');
    if (!menu || !toggle || !list) return;
    const open = on => {
      list.hidden = !on;
      toggle.setAttribute('aria-expanded', String(on));
    };
    // The page closes every menu on a click that is not on a page button: this one is only a switch.
    toggle.addEventListener('click', e => { e.stopPropagation(); open(list.hidden); });
    new MutationObserver(() => { if (menu.hidden) open(false); }).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
    // Arrow keys move through the visible items of the menu.
    menu.addEventListener('keydown', e => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...menu.querySelectorAll('[role="menuitem"]')].filter(n => n.offsetParent !== null);
      if (!items.length) return;
      const at = items.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at <= 0 ? items.length - 1 : at - 1);
      e.preventDefault();
      items[next].focus();
    });
  })();
  } catch (err) { console.error('[tools menu]', err); }
