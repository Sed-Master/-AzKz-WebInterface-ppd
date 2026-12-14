// AzKz portal - Admin tabs: one header per tab and forms that can be hidden.
// Load it LAST in index.html, after icons.js:   <script src="admin-ui.js?v=1"></script>
// It changes no other file: it adds a header (icon, title, short description) to every Admin tab and a
// "Hide form / Show form" button to the forms of the Admin. It loads admin-ui.css (same folder, same ?v=).
// To undo: delete that line.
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

  // ---------- stylesheet ----------
  (() => {
    const me = document.currentScript;
    const src = me && me.src ? me.src : '';
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = src ? src.replace(/admin-ui\.js.*$/, 'admin-ui.css') + (src.includes('?') ? src.slice(src.indexOf('?')) : '') : 'admin-ui.css';
    document.head.append(link);
  })();

  // ---------- 1. A header for every Admin tab ----------
  // absorb: the intro elements the tab already has at its top (their text becomes the description, so it is not twice).
  // actions: a button of the tab that moves into the header.
  const TABS = [
    { tab: 'review', list: 'review-list', title: 'Review sales', icon: 'review',
      hint: 'Add to Vault deliveries, purchase orders and party loot waiting for approval.' },
    { tab: 'admin_akp', title: 'AKP', icon: 'akp', hint: 'Give or remove AKP, wallet options for members and AKP to aUEC conversions.' },
    { tab: 'admin_requests', title: 'Open requests', icon: 'requests', hint: 'Requests sent to the Org, and the pending or accepted ones you may need to cancel.' },
    { tab: 'admin_auec', title: 'aUEC to pay', icon: 'auec', absorb: ['H2', 'P'] },
    { tab: 'admin_inventory', title: 'Inventory', icon: 'inventory', hint: 'What the vault holds, who holds it and where.' },
    { tab: 'admin_items', title: 'Item list', icon: 'items', hint: 'Items, prices, vault groups, quality, minimum stock and priority.' },
    { tab: 'admin_listings', title: 'Shop listings', icon: 'listings', absorb: ['P'], actions: '[data-tab="publish"]' },
    { tab: 'admin_missions', title: 'Missions', icon: 'missions', hint: 'Create missions, set their priority and reward, and follow their results.' },
    { tab: 'admin_events', title: 'Events', icon: 'events', hint: 'Events of the Org, for members or for everyone.' },
    { tab: 'admin_deliveries', title: 'Deliveries', icon: 'deliveries', absorb: ['H2', 'P'] },
    { tab: 'admin_members', title: 'Members', icon: 'members', absorb: ['P'] },
    { tab: 'admin_logs', title: 'Party Logs', icon: 'logs', absorb: ['P'] },
    { tab: 'admin_log', title: 'Change log', icon: 'changelog', absorb: ['P'] },
    { tab: 'admin_database', title: 'Database', icon: 'database', hint: 'Health checks, table sizes and cleanup of old data.' },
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
    let forced = false; // opened by an "Edit", not by the button
    const editing = () => !!title && /^Edit\b/i.test(title.textContent.trim());
    const name = () => (title ? title.textContent.trim() : 'form');
    function apply() {
      const closed = !forced && loadState()[id] === 'closed';
      form.classList.toggle('af-collapsed', closed);
      const split = form.parentElement;
      if (split && split.classList.contains('split')) split.classList.toggle('af-split-collapsed', closed);
      button.setAttribute('aria-expanded', String(!closed));
      label.textContent = closed ? 'Show form' : 'Hide form';
      button.title = (closed ? 'Show the form: ' : 'Hide the form: ') + name();
    }
    button.addEventListener('click', () => {
      const closed = form.classList.contains('af-collapsed');
      forced = false;
      saveState(id, !closed);
      apply();
    });
    // Some code disables every button of its form while it loads (Conversion settings): this one keeps working.
    new MutationObserver(() => { if (button.disabled) button.disabled = false; })
      .observe(button, { attributes: true, attributeFilter: ['disabled'] });
    if (title) {
      new MutationObserver(() => {
        const now = editing();
        if (now && form.classList.contains('af-collapsed')) {
          forced = true;
          apply();
          // The page tried to show and focus the field while the form was hidden: do it again now.
          form.scrollIntoView({ block: 'start' });
          const field = form.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not(:disabled), select:not(:disabled), textarea:not(:disabled)');
          if (field) field.focus({ preventScroll: true });
        } else if (!now && forced) {
          forced = false;
          apply();
        } else {
          apply(); // keeps the tooltip in step with the title
        }
      }).observe(title, { childList: true, characterData: true, subtree: true });
    }
    apply();
  }
  FORMS.forEach(setupForm);

  window.AzKzAdminUI = {
    // Hide or show every form at once (also remembered): AzKzAdminUI.setAll(true) hides them.
    setAll(closed) {
      FORMS.forEach(id => {
        const form = $(id);
        const b = form && form.querySelector(':scope > .af-head > .af-toggle');
        if (b && form.classList.contains('af-collapsed') !== !!closed) b.click();
      });
    },
  };
})();
