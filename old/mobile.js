// AzKz portal - phone layout, spacing and the Admin menu (sidebar).
// Load it LAST in index.html, after images.js:   <script src="mobile.js?v=4"></script>
// It changes no other file's logic: it reads the buttons app.js already draws and clicks them for you, so every page
// keeps working. It loads mobile.css (same folder, same ?v=): raise the number to refresh both.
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

  // ---------- stylesheet ----------
  (() => {
    const me = document.currentScript;
    const src = me && me.src ? me.src : '';
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = src ? src.replace(/mobile\.js.*$/, 'mobile.css') + (src.includes('?') ? src.slice(src.indexOf('?')) : '') : 'mobile.css';
    document.head.append(link);
  })();

  // ---------- Admin areas: edit here to move a tab ----------
  // "tabs" are the data-tab names of the Admin buttons of index.html. A tab that is not listed goes to "More".
  // The icon is shown in the sidebar; the hint is its tooltip.
  const ADMIN_GROUPS = [
    { id: 'process', label: 'Review & pay', tabs: ['review', 'admin_requests', 'admin_auec', 'admin_akp'] },
    { id: 'stock', label: 'Items & stock', tabs: ['admin_inventory', 'admin_items', 'admin_listings'] },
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
        const n = badge(groupCount(g));
        if (n) head.append(n);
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
