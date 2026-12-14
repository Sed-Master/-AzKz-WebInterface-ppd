// Party loot in the website (needs 14_party_loot.sql and 18_org_trade_rework.sql; 23_game_links.sql for the links).
// Load it AFTER app.js.
//   * Admin > Review sales: Directors and Executives review the party loot sent from the desktop app.
//       - The value is the sum of the Item list prices; items without a price are not paid.
//       - They enter the LOCATION of the loot and the ORGANIZER of the night (both required).
//       - They can ADD members the app did not detect, and choose who is paid (equal parts).
//       - They can review loot they sent or are part of themselves.
//   * Party loot is only for Directors and Executives (the server refuses it to anybody else). They see what
//     they sent in My Account > My movements. The desktop app sends ONE party loot per item.
//   * A player the portal did not recognize can be LINKED to a portal member with one click (it is remembered by the
//     game id of the player), and Admin > Members lists the links so a wrong one can be removed.
//   * The cards are never redrawn while a reviewer is filling one in: only when the box appears, with Refresh, or
//     after approving or rejecting.
(() => {
  const reviewList = document.getElementById('review-list');
  if (!reviewList || typeof rpc !== 'function') return;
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
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const css = document.createElement('style');
  css.textContent = '.loot-box{margin-top:18px}.loot-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:8px}' +
    '.loot-head h2{margin:0;font-size:1.2rem}.loot-list{display:grid;gap:12px}' +
    '.loot-chip{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:999px;font-size:.72rem;font-weight:600;border:1px solid var(--line);color:var(--muted);vertical-align:middle}' +
    '.loot-party{display:grid;gap:4px;margin:8px 0;padding:0;list-style:none}' +
    '.loot-party li{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:8px;align-items:center;padding:6px 8px;border:1px solid var(--line);border-radius:10px}' +
    '.loot-party input{width:18px;height:18px;margin:0}.loot-name{min-width:0;overflow-wrap:anywhere}' +
    '.loot-tag{font-size:.78rem;color:var(--muted);text-align:right}.loot-tag.warn{color:#f0b323}' +
    '.loot-x{padding:2px 8px;line-height:1}' +
    '.loot-row{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-top:8px}.loot-row label{flex:1 1 180px;margin:0}' +
    '.loot-row input,.loot-row select{width:100%}.loot-add{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:6px 0}.loot-add select{flex:1 1 200px;min-width:0}' +
    '.loot-value{margin:6px 0 0;font-weight:600}.loot-preview{margin:6px 0 0;font-size:.9rem}.loot-preview.bad{color:#ff8a8a}' +
    '.loot-link{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding-top:4px}' +
    '.loot-link select{flex:1 1 200px;min-width:0}.loot-link small{flex:1 1 100%;color:var(--muted)}' +
    '.gl-tools{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 8px}.gl-tools input{flex:1 1 200px;min-width:0}' +
    '.gl-row{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1.4fr) minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 10px;border:1px solid var(--line);border-radius:12px}' +
    '.gl-row small{display:block;color:var(--muted)}.gl-id{font-variant-numeric:tabular-nums}' +
    '@media (max-width:700px){.gl-row{grid-template-columns:minmax(0,1fr) auto}.gl-row>div:nth-child(2),.gl-row>div:nth-child(3){grid-column:1}}';
  document.head.append(css);

  // ---------- equal split, the same rule as the server ----------
  // The rest of the division goes to the organizer if he is paid, otherwise to the paid member with the most time.
  function split(total, rows, organizer) {
    const chosen = rows.filter(r => r.tick && r.is_member);
    const result = new Map();
    if (!chosen.length || !Number.isInteger(total) || total <= 0) return result;
    const share = Math.floor(total / chosen.length);
    const rest = total - share * chosen.length;
    const order = chosen.slice().sort((a, b) =>
      (Number(same(b.handle, organizer)) - Number(same(a.handle, organizer))) ||
      (Number(b.percent) - Number(a.percent)) || a.handle.toLowerCase().localeCompare(b.handle.toLowerCase()));
    chosen.forEach(r => result.set(r.handle, share + (r === order[0] ? rest : 0)));
    return result;
  }

  function linesList(entry) {
    const list = make('ul');
    (entry.lines || []).forEach(l => list.append(make('li', `${l.item_name}: ${num(l.quantity)} ${l.unit || ''}` +
      (l.value === null || l.value === undefined ? ' · no price in the Item list: not paid' : ` · ${num(l.value)} AKP`))));
    return list;
  }

  // ---------- review (Directors and Executives) ----------
  function reviewCard(entry, portalMembers) {
    const me = String((appState().user || {}).handle || '');
    const node = make('article', undefined, 'card');
    const title = make('h3', 'Party loot from ' + (entry.submitter || entry.organizer));
    title.append(make('span', entry.source === 'app' ? 'Desktop app' : 'Website', 'loot-chip'));
    node.append(title, make('p', when(entry.created_at) + ` · minimum time ${entry.min_percent} %`, 'muted'), linesList(entry));
    if (entry.notes) node.append(make('p', 'Notes: ' + entry.notes, 'description'));
    const total = Number(entry.suggested_akp || 0);
    node.append(make('p', `Value from the Item list: ${num(total)} AKP` +
      (entry.all_priced ? '' : ' · items without a price are not paid, but they enter the Vault'), 'loot-value akp'));

    // Rows of the party: the ones the app sent plus the ones added by hand here.
    const rows = (entry.members || []).map(m => ({
      handle: m.handle, percent: Number(m.percent), eligible: !!m.eligible, is_member: !!m.is_member,
      manual: false, tick: !!m.is_member && !!m.eligible, game_id: m.game_id || null, game_name: m.game_name || '',
    }));
    // The links exist only once 23_game_links.sql is installed: its answers carry the game id of each player.
    const linkReady = (entry.members || []).some(m => 'game_id' in m);
    const party = make('ul', undefined, 'loot-party');
    const amounts = new Map();
    const preview = make('p', '', 'loot-preview');
    preview.setAttribute('aria-live', 'polite');
    const organizerSelect = make('select');
    organizerSelect.setAttribute('aria-label', 'Organizer of the night');
    const addSelect = make('select');
    addSelect.setAttribute('aria-label', 'Add a member to the party');
    const place = make('input');
    Object.assign(place, { maxLength: 100, placeholder: 'For example: Port Olisar, Hangar 3' });
    const note = make('input');
    note.maxLength = 500;

    const check = () => {
      const organizer = organizerSelect.value;
      const location = place.value.trim();
      const paid = rows.filter(r => r.tick && r.is_member).length;
      if (location.length < 2) return 'Enter the location of the loot.';
      if (!organizer) return 'Choose who organized the night.';
      if (total > MAX_VALUE) return 'The value is too large: ask an owner to check the Item list prices.';
      if (total > 0 && !paid) return 'Tick at least one member to pay.';
      return '';
    };
    const showSplit = () => {
      const organizer = organizerSelect.value;
      const shares = split(total, rows, organizer);
      amounts.forEach((cell, handle) => { cell.textContent = shares.has(handle) ? `+${num(shares.get(handle))} AKP` : ''; });
      const problem = check();
      preview.classList.toggle('bad', !!problem);
      if (problem) { preview.textContent = problem; return false; }
      if (total <= 0) {
        preview.textContent = 'No payout: none of the items has a price. They still enter the Vault.';
        return true;
      }
      const paid = rows.filter(r => r.tick && r.is_member).length;
      const share = Math.floor(total / paid);
      const rest = total - share * paid;
      const restTo = rest ? [...shares].find(([, v]) => v === share + rest) : null;
      preview.textContent = `${paid} paid · ${num(share)} AKP each` + (restTo ? ` · +${rest} to ${restTo[0]}` : '');
      return true;
    };
    const fillOrganizer = () => {
      const keep = organizerSelect.value;
      const options = rows.filter(r => r.is_member);
      organizerSelect.replaceChildren(new Option('Choose the organizer', ''),
        ...options.map(r => new Option(r.handle + (same(r.handle, me) ? ' (you)' : ''), r.handle)));
      const wanted = options.find(r => same(r.handle, keep)) || options.find(r => same(r.handle, me)) ||
        options.find(r => same(r.handle, entry.submitter || ''));
      organizerSelect.value = wanted ? wanted.handle : '';
    };
    const fillAdd = () => {
      const inParty = new Set(rows.map(r => r.handle.toLowerCase()));
      const names = portalMembers.map(m => String(m.handle)).filter(h => !inParty.has(h.toLowerCase()))
        .sort((a, b) => a.localeCompare(b));
      addSelect.replaceChildren(new Option(names.length ? 'Add a member the app missed…' : 'Everybody is in the list', ''),
        ...names.map(h => new Option(h + (same(h, me) ? ' (you)' : ''), h)));
    };
    const drawParty = () => {
      party.replaceChildren();
      amounts.clear();
      rows.forEach(r => {
        const row = make('li');
        const box = make('input');
        box.type = 'checkbox';
        box.disabled = !r.is_member;
        box.checked = r.tick;
        box.setAttribute('aria-label', 'Pay ' + r.handle);
        box.addEventListener('change', () => { r.tick = box.checked; showSplit(); });
        const name = make('div', undefined, 'loot-name');
        name.append(make('strong', r.handle), document.createTextNode(r.manual ? ' · added by hand' : ` · ${num(r.percent)} %`));
        // The portal found this player by game id: say what the game calls them when it is another name.
        if (r.is_member && r.game_name && !same(r.game_name, r.handle)) {
          name.append(document.createTextNode(` · in game: ${r.game_name}`));
        }
        const amount = make('span', '', 'akp');
        amounts.set(r.handle, amount);
        name.append(document.createTextNode(' '), amount);
        let tag = '';
        let warn = false;
        if (!r.is_member) { tag = 'not a portal member: aUEC by the organizer'; warn = true; }
        else if (!r.eligible && !r.manual) { tag = `under ${entry.min_percent} %`; warn = true; }
        row.append(box, name, make('span', tag, 'loot-tag' + (warn ? ' warn' : '')));
        if (r.manual) {
          const remove = make('button', '✕', 'loot-x');
          remove.type = 'button';
          remove.setAttribute('aria-label', 'Remove ' + r.handle);
          remove.addEventListener('click', () => {
            rows.splice(rows.indexOf(r), 1);
            drawParty(); fillOrganizer(); fillAdd(); showSplit();
          });
          row.append(remove);
        } else row.append(make('span'));
        if (linkReady && !r.is_member && !r.manual) row.append(linkControl(r));
        party.append(row);
      });
    };
    // One click: this player is that portal member. With a game id it is remembered for good.
    const linkControl = r => {
      const permanent = !!r.game_id;                 // with a game id the link is remembered for good
      const wrap = make('div', undefined, 'loot-link');
      const pick = make('select');
      pick.setAttribute('aria-label', 'Portal member that is ' + r.handle);
      const inParty = new Set(rows.map(x => x.handle.toLowerCase()));
      const names = portalMembers.map(m => String(m.handle)).filter(h => !inParty.has(h.toLowerCase()))
        .sort((a, b) => a.localeCompare(b));
      pick.replaceChildren(new Option(names.length ? 'This player is…' : 'Everybody is already in the party', ''),
        ...names.map(h => new Option(h, h)));
      pick.disabled = !names.length;
      const link = make('button', 'Link');
      link.type = 'button';
      link.addEventListener('click', async () => {
        const chosen = pick.value;
        if (!chosen) { say('Choose the portal member that ' + r.handle + ' is.'); pick.focus(); return; }
        if (!await ask(`Link "${r.handle}"${permanent ? ' (game id ' + r.game_id + ')' : ''} to ${chosen}? ` +
          (permanent ? 'The portal will recognize this player by the game id from now on. ' : 'Only for this loot: the app did not send a game id. ') +
          'A wrong link pays the wrong person; it is recorded in the Change log.')) return;
        pick.disabled = link.disabled = true;
        const code = appState().code;
        try {
          const answer = await rpc(code, 'link_loot_member',
            { p_loot_id: entry.id, p_member_handle: r.handle, p_profile_handle: chosen });
          if (code !== appState().code) return;
          r.game_name = r.game_name || r.handle;
          r.handle = answer.handle;
          r.is_member = true;
          r.tick = !!r.eligible;
          say(`${r.game_name} is ${r.handle}` + (answer.saved ? ': remembered by game id.' : '.'));
          drawParty(); fillOrganizer(); fillAdd(); showSplit();
        } catch (err) {
          say(err.message);
          pick.disabled = link.disabled = false;
        }
      });
      wrap.append(pick, link);
      wrap.append(make('small', permanent
        ? 'Not a portal member yet. If you link it, the portal remembers this game id (' + r.game_id + ').'
        : 'Not a portal member. The app did not send a game id, so the link only counts for this loot.'));
      return wrap;
    };
    addSelect.addEventListener('change', () => {
      const handle = addSelect.value;
      if (!handle) return;
      rows.push({ handle, percent: 100, eligible: true, is_member: true, manual: true, tick: true });
      drawParty(); fillOrganizer(); fillAdd(); showSplit();
    });
    [place, organizerSelect].forEach(x => x.addEventListener('input', showSplit));
    organizerSelect.addEventListener('change', showSplit);

    node.append(make('p', 'Party (time present). Ticked members share the value in equal parts:', 'muted'), party);
    const add = make('div', undefined, 'loot-add');
    add.append(addSelect);
    node.append(add);
    if (entry.is_own) node.append(make('p', 'You sent this loot: you can review it yourself. It is recorded in the Change log.', 'muted'));

    const placeLabel = make('label', 'Location (required): where the loot is now');
    placeLabel.append(place);
    const orgLabel = make('label', 'Organizer of the night (required): holds the loot in the Vault');
    orgLabel.append(organizerSelect);
    const noteLabel = make('label', 'Note (required to reject)');
    noteLabel.append(note);
    const fields = make('div', undefined, 'loot-row');
    fields.append(placeLabel, orgLabel, noteLabel);
    const approve = make('button', 'Approve', 'primary');
    const reject = make('button', 'Reject');
    approve.type = reject.type = 'button';
    const actions = make('div', undefined, 'toolbar');
    actions.append(approve, reject);

    const send = async decision => {
      if (decision === 'reject' && !note.value.trim()) { say('Add a note explaining the rejection.'); note.focus(); return; }
      if (decision === 'approve' && !showSplit()) { say(check()); (place.value.trim().length < 2 ? place : organizerSelect).focus(); return; }
      const shares = split(total, rows, organizerSelect.value);
      const question = decision === 'approve'
        ? `Approve this party loot? The items go to ${organizerSelect.value}'s vault stock at "${place.value.trim()}".` +
          (shares.size ? ' ' + [...shares].map(([h, v]) => `${h} +${num(v)}`).join(', ') + '.' : ' No AKP are paid.')
        : `Reject the party loot from ${entry.submitter || entry.organizer}?`;
      if (!await ask(question)) return;
      approve.disabled = reject.disabled = true;
      const code = appState().code;
      const approving = decision === 'approve';
      try {
        await rpc(code, 'review_party_loot', {
          p_loot_id: entry.id, p_decision: decision, p_note: note.value,
          p_location: approving ? place.value.trim() : null,
          p_organizer: approving ? organizerSelect.value : null,
          p_add: approving ? rows.filter(r => r.manual).map(r => r.handle) : null,
          p_paid: approving ? rows.filter(r => r.tick && r.is_member).map(r => r.handle) : null,
        });
        if (code !== appState().code) return;
        say(approving ? 'Party loot approved.' : 'Party loot rejected.');
        if (typeof refreshUser === 'function') refreshUser();
        loadReview(true);
      } catch (err) {
        say(err.message);
        approve.disabled = reject.disabled = false;
      }
    };
    approve.addEventListener('click', () => send('approve'));
    reject.addEventListener('click', () => send('reject'));
    node.append(fields, preview, actions);
    drawParty(); fillOrganizer(); fillAdd(); showSplit();
    return node;
  }

  // ---------- the review box ----------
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
  reviewList.after(review.section);

  let reviewLoad = 0;
  const notInstalled = err => /could not find the function|not found/i.test(err.message);
  async function loadReview() {
    const id = ++reviewLoad;
    const code = appState().code;
    editing = false;
    review.list.replaceChildren(make('p', 'Loading…', 'muted'));
    try {
      // Change 2: Ores / Gems are hidden from members in the website, so a reviewer who is not an admin does not
      // get the party loot of those items (the desktop app sends one party loot per item). Admins still review it.
      const hideOres = typeof canSeeOres === 'function' && !canSeeOres();
      const [data, portalMembers] = await Promise.all([
        rpc(code, 'pending_party_loot'),
        Promise.resolve(typeof api !== 'undefined' ? api.getMembers(code) : []).catch(() => []),
        hideOres && typeof fetchVault === 'function' && typeof vaultTotals !== 'undefined' && !vaultTotals.length
          ? Promise.resolve(fetchVault(code)).catch(() => []) : null,
      ]);
      if (id !== reviewLoad || code !== appState().code) return;
      const all = Array.isArray(data) ? data : [];
      const items = !hideOres || typeof hiddenForMe !== 'function' ? all
        : all.filter(x => !(x.lines || []).length || !(x.lines || []).every(l => hiddenForMe(l.item_id)));
      review.title.textContent = 'Party loot' + (items.length ? ` (${items.length})` : '');
      review.list.replaceChildren(...(items.length ? items.map(x => reviewCard(x, Array.isArray(portalMembers) ? portalMembers : []))
        : [make('p', 'No party loot waiting for review.', 'muted')]));
    } catch (err) {
      if (id !== reviewLoad || code !== appState().code) return;
      review.list.replaceChildren(make('p', notInstalled(err)
        ? 'Party loot is not set up in this portal yet (14_party_loot.sql and 18_org_trade_rework.sql).'
        : 'Could not load: ' + err.message, 'muted'));
    }
  }
  // ---------- Admin > Members: the game links (needs 23_game_links.sql) ----------
  // Which game id belongs to which portal member. A wrong link pays the wrong person, so an admin can remove it.
  const links = box('Game links', () => loadLinks());
  const linkSearch = make('input');
  Object.assign(linkSearch, { type: 'search', placeholder: 'Search a name or a game id' });
  linkSearch.setAttribute('aria-label', 'Search the game links');
  const linkReason = make('input');
  Object.assign(linkReason, { maxLength: 300, placeholder: 'Reason for removing (optional)' });
  linkReason.setAttribute('aria-label', 'Reason for removing a link');
  const linkTools = make('div', undefined, 'gl-tools');
  linkTools.append(linkSearch, linkReason);
  links.list.before(linkTools);
  links.section.append(make('p', 'Made by themselves when a name matches a portal handle, or by a reviewer in Review sales. ' +
    'The game id of a player never changes, even if the name does.', 'muted'));
  const membersList = document.getElementById('members-list');
  if (membersList) membersList.before(links.section);
  let linkData = [];
  let linkLoad = 0;
  const shortDate = value => new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  function drawLinks() {
    const term = linkSearch.value.trim().toLowerCase();
    const shownLinks = linkData.filter(x => !term || `${x.handle} ${x.game_name} ${x.game_id}`.toLowerCase().includes(term));
    links.title.textContent = 'Game links' + (linkData.length ? ` (${linkData.length})` : '');
    links.list.replaceChildren(...(shownLinks.length ? shownLinks.map(x => {
      const row = make('div', undefined, 'gl-row');
      const who = make('div');
      who.append(make('strong', x.handle), make('small', x.source === 'review' ? 'linked by ' + (x.created_by || 'a reviewer') : 'found by name'));
      const player = make('div');
      player.append(make('span', x.game_name || '—'), make('small', 'game id ' + x.game_id, 'gl-id'));
      const whenLinked = make('div', shortDate(x.created_at), 'muted');
      const remove = make('button', 'Remove');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        if (!await ask(`Remove the link of ${x.game_name || x.game_id} (game id ${x.game_id}) with ${x.handle}? ` +
          'The next party loot will not recognize this player by the game id.')) return;
        remove.disabled = true;
        const code = appState().code;
        try {
          await rpc(code, 'remove_game_link', { p_game_id: x.game_id, p_reason: linkReason.value });
          if (code !== appState().code) return;
          say('Link removed.');
          linkReason.value = '';
          loadLinks();
        } catch (err) {
          say(err.message);
          remove.disabled = false;
        }
      });
      row.append(who, player, whenLinked, remove);
      return row;
    }) : [make('p', linkData.length ? 'No link matches the search.' : 'No game links yet. They appear when a party loot is sent from the desktop app.', 'muted')]));
  }
  linkSearch.addEventListener('input', drawLinks);
  async function loadLinks() {
    const id = ++linkLoad;
    const code = appState().code;
    links.list.replaceChildren(make('p', 'Loading…', 'muted'));
    try {
      const data = await rpc(code, 'game_links_list');
      if (id !== linkLoad || code !== appState().code) return;
      linkData = Array.isArray(data) ? data : [];
      drawLinks();
    } catch (err) {
      if (id !== linkLoad || code !== appState().code) return;
      links.list.replaceChildren(make('p', notInstalled(err)
        ? 'Game links are not set up in this portal yet (23_game_links.sql).' : 'Could not load: ' + err.message, 'muted'));
    }
  }

  // ---------- when to (re)load ----------
  // Redrawing the cards throws away what a reviewer typed or picked, so the review box reloads by itself ONLY when it
  // appears. While it is shown, app.js redrawing its own list reloads it too, but never while somebody is using it:
  // a field has the focus, or something was typed or picked since the last load (Refresh, Approve and Reject reload).
  let editing = false;
  review.section.addEventListener('input', () => { editing = true; });
  review.section.addEventListener('change', () => { editing = true; });
  const inUse = () => editing || review.section.contains(document.activeElement);
  let timer = null;
  let shown = false;
  let lastLoad = 0;
  function sync() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const user = appState().user;
      const show = !reviewList.hidden && !!(user && user.can_review);
      review.section.hidden = !show;
      const now = Date.now();
      if (show && !shown) { lastLoad = now; loadReview(); }
      else if (show && now - lastLoad > 3000 && !inUse()) { lastLoad = now; loadReview(); }
      else if (!show && shown) { ++reviewLoad; review.list.replaceChildren(); }
      shown = show;
    }, 80);
  }
  // The game links (admins, Admin > Members): shown or hidden on every click, loaded only when they appear.
  let linksShown = false;
  function syncLinks() {
    const st = appState();
    const showLinks = !!(membersList && st.user && st.user.is_admin && st.view === 'shop' && st.tab === 'admin_members');
    links.section.hidden = !showLinks;
    if (showLinks && !linksShown) loadLinks();
    else if (!showLinks && linksShown) { ++linkLoad; linkData = []; links.list.replaceChildren(); }
    linksShown = showLinks;
  }
  new MutationObserver(sync).observe(reviewList, { attributes: true, attributeFilter: ['hidden'], childList: true });
  // After app.js handled the click (it changes the page first), so the state is already the new one.
  document.addEventListener('click', () => setTimeout(syncLinks, 0));
  sync();
  syncLinks();
})();
