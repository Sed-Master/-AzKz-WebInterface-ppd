// Party loot in the website (needs 14_party_loot.sql). Load it AFTER app.js: app.js does not change.
//   * Org Trade > Review sales: Directors and Executives see the party loot waiting for review, set its
//     value, choose who is paid and approve or reject it.
//   * Org Trade > Sell to Org: members see "My party loot" (what they sent and what they were part of).
// Party loot is sent from AzKz Party Tracker (desktop app), which knows who was in the party and for how long.
(() => {
  const reviewList = document.getElementById('review-list');
  const mySales = document.getElementById('my-sales');
  const sellPanel = document.getElementById('sell-panel');
  if (!reviewList || !mySales || !sellPanel || typeof rpc !== 'function') return;

  const appState = () => (window.AzKzApp && window.AzKzApp.state) || (typeof state !== 'undefined' ? state : {});
  const ask = message => (typeof askConfirm === 'function' ? askConfirm(message) : Promise.resolve(window.confirm(message)));
  const say = text => { const s = document.getElementById('status'); if (s) s.textContent = text; };
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const num = value => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const when = value => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const MAX_VALUE = 10000000;

  const css = document.createElement('style');
  css.textContent = '.loot-box{margin-top:18px}.loot-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:8px}' +
    '.loot-head h2{margin:0;font-size:1.2rem}.loot-list{display:grid;gap:12px}' +
    '.loot-chip{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:999px;font-size:.72rem;font-weight:600;border:1px solid var(--line);color:var(--muted);vertical-align:middle}' +
    '.loot-party{display:grid;gap:4px;margin:8px 0;padding:0;list-style:none}' +
    '.loot-party li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:center;padding:6px 8px;border:1px solid var(--line);border-radius:10px}' +
    '.loot-party input{width:18px;height:18px;margin:0}.loot-name{min-width:0;overflow-wrap:anywhere}' +
    '.loot-tag{font-size:.78rem;color:var(--muted);text-align:right}.loot-tag.warn{color:#f0b323}' +
    '.loot-row{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-top:8px}.loot-row label{flex:1 1 160px;margin:0}' +
    '.loot-row input{width:100%}.loot-preview{margin:6px 0 0;font-size:.9rem}.loot-preview.bad{color:#ff8a8a}';
  document.head.append(css);

  // ---------- equal split, the same rule as the server ----------
  // Rest of the division: the organizer, or the paid member with the most time.
  function split(total, members, paid) {
    const chosen = members.filter(m => paid.has(m.handle));
    const result = new Map();
    if (!chosen.length || !Number.isInteger(total) || total < chosen.length) return result;
    const share = Math.floor(total / chosen.length);
    const rest = total - share * chosen.length;
    const restTo = chosen.slice().sort((a, b) => (b.is_organizer - a.is_organizer) ||
      (Number(b.percent) - Number(a.percent)) || a.handle.toLowerCase().localeCompare(b.handle.toLowerCase()))[0];
    chosen.forEach(m => result.set(m.handle, share + (m === restTo ? rest : 0)));
    return result;
  }

  function linesList(entry) {
    const list = make('ul');
    (entry.lines || []).forEach(l => list.append(make('li', `${l.item_name}: ${num(l.quantity)} ${l.unit || ''}` +
      (l.value === null || l.value === undefined ? ' · no price in the Item list' : ` · Item list ${num(l.value)} AKP`))));
    return list;
  }

  // ---------- review (Directors and Executives) ----------
  function reviewCard(entry) {
    const node = make('article', undefined, 'card');
    const title = make('h3', 'Party loot from ' + entry.organizer);
    title.append(make('span', entry.source === 'app' ? 'Desktop app' : 'Website', 'loot-chip'));
    node.append(title, make('p', when(entry.created_at) + ` · minimum time ${entry.min_percent} %`, 'muted'), linesList(entry));
    if (entry.notes) node.append(make('p', 'Notes: ' + entry.notes, 'description'));
    const members = entry.members || [];
    const paid = new Set(members.filter(m => m.is_member && !m.is_me && m.eligible).map(m => m.handle));
    const party = make('ul', undefined, 'loot-party');
    const value = make('input');
    Object.assign(value, { type: 'number', min: '1', max: String(MAX_VALUE), step: '1', inputMode: 'numeric' });
    if (entry.suggested_akp !== null && entry.suggested_akp !== undefined) value.value = String(entry.suggested_akp);
    const preview = make('p', '', 'loot-preview');
    preview.setAttribute('aria-live', 'polite');
    const amounts = new Map();
    const readValue = () => {
      const text = value.value.trim();
      return /^[0-9]{1,8}$/.test(text) ? Number(text) : NaN;
    };
    const showSplit = () => {
      const total = readValue();
      const count = paid.size;
      const shares = split(total, members, paid);
      amounts.forEach((cell, handle) => { cell.textContent = shares.has(handle) ? `+${num(shares.get(handle))} AKP` : ''; });
      preview.classList.remove('bad');
      if (!count) { preview.textContent = 'Tick at least one member to pay.'; preview.classList.add('bad'); return false; }
      if (!Number.isInteger(total) || total < count || total > MAX_VALUE) {
        preview.textContent = `Enter a whole value between ${count} and ${num(MAX_VALUE)} AKP.`;
        preview.classList.add('bad');
        return false;
      }
      const share = Math.floor(total / count);
      const rest = total - share * count;
      const restTo = [...shares].find(([, v]) => v === share + rest && rest > 0);
      preview.textContent = `${count} paid · ${num(share)} AKP each` + (rest && restTo ? ` · +${rest} to ${restTo[0]}` : '');
      return true;
    };
    members.forEach(m => {
      const row = make('li');
      const box = make('input');
      box.type = 'checkbox';
      const canPay = m.is_member && !m.is_me;
      box.disabled = !canPay;
      box.checked = paid.has(m.handle);
      box.setAttribute('aria-label', 'Pay ' + m.handle);
      box.addEventListener('change', () => { if (box.checked) paid.add(m.handle); else paid.delete(m.handle); showSplit(); });
      const name = make('div', undefined, 'loot-name');
      name.append(make('strong', m.handle), document.createTextNode(` · ${num(m.percent)} %`));
      const amount = make('span', '', 'akp');
      amounts.set(m.handle, amount);
      name.append(document.createTextNode(' '), amount);
      let tag = '', warn = false;
      if (!m.is_member) { tag = 'not a portal member: aUEC by the organizer'; warn = true; }
      else if (m.is_me) { tag = 'you (you cannot pay yourself)'; warn = true; }
      else if (m.is_organizer) tag = 'organizer';
      else if (!m.eligible) { tag = `under ${entry.min_percent} %`; warn = true; }
      row.append(box, name, make('span', tag, 'loot-tag' + (warn ? ' warn' : '')));
      party.append(row);
    });
    node.append(make('p', 'Party (time present). Ticked members share the value in equal parts:', 'muted'), party);
    if (entry.is_own) {
      node.append(make('p', 'You sent this. Another Director or Executive must review it.', 'muted'));
      showSplit();
      return node;
    }
    const valueLabel = make('label', 'Total value in AKP' + (entry.all_priced ? '' : ' (some items have no price)'));
    valueLabel.append(value);
    const note = make('input');
    note.maxLength = 500;
    const noteLabel = make('label', 'Note (required to reject)');
    noteLabel.append(note);
    const settings = make('div', undefined, 'loot-row');
    settings.append(valueLabel, noteLabel);
    const approve = make('button', 'Approve', 'primary');
    const reject = make('button', 'Reject');
    approve.type = reject.type = 'button';
    const actions = make('div', undefined, 'toolbar');
    actions.append(approve, reject);
    value.addEventListener('input', showSplit);
    const send = async decision => {
      const total = readValue();
      if (decision === 'reject' && !note.value.trim()) { say('Add a note explaining the rejection.'); note.focus(); return; }
      if (decision === 'approve' && !showSplit()) { value.focus(); return; }
      const shares = split(total, members, paid);
      const question = decision === 'approve'
        ? `Approve this party loot for ${num(total)} AKP? ` +
          [...shares].map(([h, v]) => `${h} +${num(v)}`).join(', ') + '. The items go to your vault stock.'
        : `Reject the party loot from ${entry.organizer}?`;
      if (!await ask(question)) return;
      approve.disabled = reject.disabled = true;
      const code = appState().code;
      try {
        await rpc(code, 'review_party_loot', {
          p_loot_id: entry.id, p_decision: decision, p_note: note.value,
          p_total_akp: decision === 'approve' ? total : null, p_paid: decision === 'approve' ? [...paid] : [],
        });
        if (code !== appState().code) return;
        say(decision === 'approve' ? 'Party loot approved.' : 'Party loot rejected.');
        if (typeof refreshUser === 'function') refreshUser();
        loadReview(true);
      } catch (err) {
        say(err.message);
        approve.disabled = reject.disabled = false;
      }
    };
    approve.addEventListener('click', () => send('approve'));
    reject.addEventListener('click', () => send('reject'));
    node.append(settings, preview, actions);
    showSplit();
    return node;
  }

  // ---------- my party loot (members) ----------
  function mineCard(entry) {
    const names = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected' };
    const node = make('article', undefined, 'card');
    node.append(make('h3', names[entry.status] || entry.status, 'status-' + entry.status),
      make('p', `${when(entry.created_at)} · organizer ${entry.organizer}`, 'muted'), linesList(entry));
    if (entry.status === 'approved') {
      node.append(make('p', `Value ${num(entry.total_akp)} AKP · your share ${num(entry.my_akp)} AKP`, 'akp'));
      const paidList = (entry.members || []).filter(m => m.included).map(m => `${m.handle} ${num(m.akp)}`);
      node.append(make('p', 'Paid: ' + (paidList.join(', ') || 'nobody'), 'muted'));
      const later = (entry.members || []).filter(m => !m.is_member).map(m => m.handle);
      if (later.length) node.append(make('p', 'aUEC by the organizer: ' + later.join(', '), 'muted'));
    }
    if (entry.reviewer) node.append(make('p', 'Reviewed by: ' + entry.reviewer, 'muted'));
    if (entry.review_note) node.append(make('p', 'Reviewer note: ' + entry.review_note));
    return node;
  }

  // ---------- the two boxes ----------
  function box(titleText, refresh) {
    const section = make('section', undefined, 'loot-box');
    section.hidden = true;
    const head = make('div', undefined, 'loot-head');
    const title = make('h2', titleText);
    const button = make('button', 'Refresh');
    button.type = 'button';
    button.addEventListener('click', () => refresh(true));
    head.append(title, button);
    const list = make('div', undefined, 'loot-list');
    list.setAttribute('aria-live', 'polite');
    section.append(head, list);
    return { section, title, list };
  }
  const review = box('Party loot', force => loadReview(force));
  const mine = box('My party loot', force => loadMine(force));
  reviewList.after(review.section);
  mySales.after(mine.section);

  let reviewLoad = 0;
  let mineLoad = 0;
  async function fillBox(target, counter, call, toCard, empty, titleText) {
    const code = appState().code;
    target.list.replaceChildren(make('p', 'Loading…', 'muted'));
    try {
      const data = await rpc(code, call);
      if (counter() || code !== appState().code) return;
      const items = Array.isArray(data) ? data : [];
      target.title.textContent = titleText + (call === 'pending_party_loot' && items.length ? ` (${items.length})` : '');
      target.list.replaceChildren(...(items.length ? items.map(toCard) : [make('p', empty, 'muted')]));
    } catch (err) {
      if (counter() || code !== appState().code) return;
      const missing = /could not find the function|not found/i.test(err.message);
      target.list.replaceChildren(make('p', missing ? 'Party loot is not set up in this portal yet (14_party_loot.sql).'
        : 'Could not load: ' + err.message, 'muted'));
    }
  }
  function loadReview() {
    const id = ++reviewLoad;
    fillBox(review, () => id !== reviewLoad, 'pending_party_loot', reviewCard, 'No party loot waiting for review.', 'Party loot');
  }
  function loadMine() {
    const id = ++mineLoad;
    fillBox(mine, () => id !== mineLoad, 'my_party_loot', mineCard,
      'Nothing yet. Party loot is sent from AzKz Party Tracker.', 'My party loot');
  }

  // Follow app.js: it shows/hides and refills these panels on every render.
  let timer = null;
  const lastShown = { review: false, mine: false };
  const lastLoad = { review: 0, mine: 0 };
  function sync() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const user = appState().user;
      const showReview = !reviewList.hidden && !!(user && user.can_review);
      const showMine = !sellPanel.hidden && !!(user && user.is_member);
      review.section.hidden = !showReview;
      mine.section.hidden = !showMine;
      // Reload when a box appears, or when app.js redraws the page a few seconds later.
      const now = Date.now();
      if (showReview && (!lastShown.review || now - lastLoad.review > 3000)) { lastLoad.review = now; loadReview(); }
      else if (!showReview && lastShown.review) { ++reviewLoad; review.list.replaceChildren(); }
      if (showMine && (!lastShown.mine || now - lastLoad.mine > 3000)) { lastLoad.mine = now; loadMine(); }
      else if (!showMine && lastShown.mine) { ++mineLoad; mine.list.replaceChildren(); }
      lastShown.review = showReview;
      lastShown.mine = showMine;
    }, 80);
  }
  new MutationObserver(sync).observe(reviewList, { attributes: true, attributeFilter: ['hidden'], childList: true });
  new MutationObserver(sync).observe(sellPanel, { attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(sync).observe(mySales, { childList: true });
  sync();
})();
