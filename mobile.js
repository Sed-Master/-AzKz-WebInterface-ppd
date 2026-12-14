// AzKz portal - phone layout and grouped Admin tabs.
// Load it LAST in index.html, after images.js:   <script src="mobile.js?v=1"></script>
// It changes no other file: it reads the buttons app.js already draws and clicks them for you, so every page keeps
// working as before. It also loads mobile.css (same folder, same ?v=): raise the number to refresh both.
//
//   * Admin: 14 tabs become 4 groups (see ADMIN_GROUPS). Wide screens: a row of groups and a row of the tabs of the
//     active group. Phones (up to 700 px): one dropdown with the groups as headings.
//   * Other tab rows with 3 or more options (AKP Shop, AzKz Vault groups, Add to Vault categories): a dropdown on phones.
//   * Add to Vault: the Submit button and its message stay at the bottom of the window on phones.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const tabsBox = $('tabs');
  if (!tabsBox) return;
  const appState = () => (window.AzKzApp && window.AzKzApp.state) || {};
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // ---------- stylesheet ----------
  (() => {
    const me = document.currentScript;
    const src = me && me.src ? me.src : '';
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = src ? src.replace(/mobile\.js.*$/, 'mobile.css') + (src.includes('?') ? src.slice(src.indexOf('?')) : '') : 'mobile.css';
    document.head.append(link);
  })();

  // ---------- Admin groups: edit here to move a tab ----------
  // "tabs" are the data-tab names of the Admin buttons of index.html. A tab that is not listed goes to "More".
  const ADMIN_GROUPS = [
    { id: 'process', label: 'Review & pay', tabs: ['review', 'admin_requests', 'admin_auec', 'admin_akp'] },
    { id: 'stock', label: 'Items & stock', tabs: ['admin_inventory', 'admin_items', 'admin_listings'] },
    { id: 'missions', label: 'Missions & events', tabs: ['admin_missions', 'admin_events'] },
    { id: 'records', label: 'Members & records', tabs: ['admin_deliveries', 'admin_members', 'admin_logs', 'admin_log', 'admin_database'] },
  ];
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

  // ---------- Admin: groups of tabs ----------
  const adminBox = el('div', 'an2');
  adminBox.id = 'admin-nav2';
  adminBox.hidden = true;
  const groupRow = el('div', 'pills an2-groups');
  groupRow.setAttribute('role', 'group');
  groupRow.setAttribute('aria-label', 'Admin area');
  const tabRow = el('div', 'pills an2-tabs');
  tabRow.setAttribute('role', 'group');
  tabRow.setAttribute('aria-label', 'Admin section');
  adminBox.append(groupRow, tabRow);
  tabsBox.after(adminBox);
  const adminPick = picker(tabsBox, 'Admin', 'an2-pick');
  const lastTab = {};
  let adminShape = '';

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
  const groupText = g => { const n = g.items.reduce((s, b) => s + pendingOf(b), 0); return g.label + (n ? ` (${n})` : ''); };

  function syncAdmin(groups) {
    const wanted = ALIAS[appState().tab] || appState().tab;
    const current = groups.find(g => g.items.some(b => b.dataset.tab === wanted)) || groups[0];
    const active = current.items.some(b => b.dataset.tab === wanted) ? wanted : current.items[0].dataset.tab;
    lastTab[current.id] = active;
    const click = tab => { const real = tabsBox.querySelector(`[data-tab="${tab}"]`); if (real) real.click(); };

    const shape = JSON.stringify([current.id, groups.map(g => [g.id, groupText(g), g.items.map(b => [b.dataset.tab, b.textContent.trim()])])]);
    if (shape !== adminShape) {
      adminShape = shape;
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
    }
    groupRow.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.go === current.id)));
    tabRow.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.go === active)));

    // Phones: one dropdown, the groups are its headings.
    const options = groups.flatMap(g => g.items.map(b => ({ value: b.dataset.tab, text: b.textContent.trim(), group: groups.length > 1 ? groupText(g) : undefined })));
    adminPick.show(options.length > 1);
    adminPick.set(options, active, click, groups.length > 1 ? 'Admin · ' + groupText(current) : 'Admin');
  }

  function syncTabs() {
    const groups = adminModel();
    if (groups) {
      tabsBox.classList.add('an2-hide');
      tabsBox.classList.remove('m-as-select');
      market.pick.show(false);
      adminBox.hidden = false;
      syncAdmin(groups);
    } else {
      tabsBox.classList.remove('an2-hide');
      adminBox.hidden = true;
      adminPick.show(false);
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
