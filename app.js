// =====================================================================================================================
// AzKz portal - app.js: data access and every page of the portal.
//
// LOAD ORDER (index.html):  config.js -> org.js -> app.js -> ui.js          Styles: styles.css (one file).
//   config.js  SUPABASE_URL and SUPABASE_KEY (publishable key only).
//   org.js     ORG: texts, links and media of the public pages (Landing, About us).
//   app.js     this file.  ui.js  sidebar / phone layout, icons, Admin tab headers, Tools menu (runs after app.js).
//
// SERVER: Supabase (PostgreSQL). Every read and write goes through rpc(name, args) to a SECURITY DEFINER function;
//   the server repeats every check. Base schema: azkz_install.sql. Later changes: patch_06 ... patch_15 (each one says
//   in a comment here where it is needed). A call to a function that is not installed fails softly with a message.
//
// MAP OF THIS FILE (search the section titles, they start with "// ----------"):
//   Session / Discord sign-in / Manual sign-in  keepSession, accessToken, rpc (bundles reads, patch 17), rpcDirect,
//                                                startLogin, finishLogin, manualLogin
//   Data                                         api.* : one wrapper per server function (the only place with names)
//   Admin lists as tables                        dtTable, dtRow, dtCell, fillTable + the row builders of Shop listings,
//                                                Events, Members, Open requests, Deliveries, aUEC to pay, Missions
//   Priority levels and shared helpers           prioChip, askConfirm, image, openDetail (listing window), requestCard,
//                                                receivedRow (Open requests table), showDetail (detail window), fill
//   Admin > Database                             health checks, table sizes, cleanup of old notifications
//   Wallet / Convert AKP to aUEC                 loadWallet, openWallet, send AKP, drawConversions, cancelConversion
//   Org vault (Admin > Inventory)                inventory form (editItem, resetInventoryForm), grouped list
//                                                (showVault, vaultRowNode, vaultGroup), filters, Expand / Collapse,
//                                                "1 column / 2 columns" (listColControl, drawListCols), Move (openMove)
//   Vault cleanup                                Patch cleanup box: request, review and delete vault rows
//   AKP Shop and AzKz Vault                      Buy from Org cards, member vault page (renderVault, drawVault),
//                                                change log and Latest AKP movements tables
//   Item list                                    item form (price, aUEC price, vault group, minimum stock, quality,
//                                                priority), delete an item, grouped list (showCatalog), import sheet
//   Notifications                                bell panel: loadNotifications, markRead, clearNotifications
//   Home page / Missions / My Account            missionCard, missionTile, openMissionDetail, markButtons,
//                                                My movements (openMovements, openMovement), renderHome
//   Events and missions (admins)                 event form, mission form (items, priority, type), Results window
//   AKP management (admins)                      Give or remove AKP (grant list, multi-select), conversions review
//   Party Logs                                   logs sent by the desktop app, delete my own logs
//   Add to Vault / Buy from Org                  the trade window: openTrade, drawTrade, tradeLineNode, submit
//   Review sales                                 reviewCard (approve / reject), purchase stock source (patch 13)
//   render()                                     draws the current view; every change of state ends calling it
//   Sign-in, AzKz menu, handle window            startDiscordLogin, brand menu, syncHandleDialog (first sign-in)
//   Missions: rewards                            missionRewardLine (cards), missionRewardPanel (details window)
//   Mission form type and reward                 drawMissionSettings, fillMissionSettings, readMissionSettings
//   Add to Vault extras                          delivery for an individual mission, split with other members
//   Wallet options / Deliveries / aUEC to pay    SQL-only switches shown read-only, delivery register, payouts
//   Animated background                          one image or clip per section
//   Party loot and game links                    review of party loot (Directors / Executives), player links
//   Landing and About us                         public pages built from ORG (window.renderLanding, renderAbout)
//   Image uploads                                upload boxes of Events / Item list, Admin > Images (bulk + gallery)
//
// The last three parts are each in their own try block: if one fails, the rest of the portal keeps working.
// window.AzKzApp = { state, render, ... } is read by ui.js and by the Landing part.
// =====================================================================================================================

// ---------- Data layer (Supabase): the only part that knows where the data comes from ----------

const SESSION_STORE = 'portal_sb';
const PKCE_STORE = 'portal_pkce';

function projectUrl() {
  if (!SUPABASE_URL.startsWith('https://')) throw new Error('SUPABASE_URL is not set in config.js');
  // Only a publishable key is accepted, so a secret key is never sent by mistake.
  if (!SUPABASE_KEY.startsWith('sb_publishable_')) {
    throw new Error('SUPABASE_KEY in config.js must be the publishable key (sb_publishable_...)');
  }
  return SUPABASE_URL.replace(/\/+$/, '');
}

// The publishable key goes in "apikey". "Authorization" only carries a user's token.
async function call(path, { body, token, method } = {}) {
  const url = projectUrl() + path;
  const options = { method: method || (body ? 'POST' : 'GET'), headers: { apikey: SUPABASE_KEY } };
  if (token) options.headers.Authorization = 'Bearer ' + token;
  if (body) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  // A request that never answers must not leave the page waiting forever.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  options.signal = controller.signal;
  let res, text;
  try {
    res = await fetch(url, options);
    text = await res.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError'
      ? 'The server took too long to answer. Try again'
      : 'Could not reach the server. Check your connection');
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const message = data && (data.message || data.error_description || data.msg || data.error);
    // "Sell to Org" is called "Add to Vault" in the website; the database messages keep the old name.
    const error = new Error(String(message || 'Supabase error ' + res.status).replace(/Sell to Org/g, 'Add to Vault'));
    error.status = res.status;
    throw error;
  }
  return data;
}

// ---------- Session (kept for this browser tab only; the Discord token is never stored) ----------
let session = null;
try { session = JSON.parse(sessionStorage.getItem(SESSION_STORE)); } catch (e) { /* ignore */ }

function keepSession(value) {
  session = value;
  try {
    if (value) sessionStorage.setItem(SESSION_STORE, JSON.stringify(value));
    else sessionStorage.removeItem(SESSION_STORE);
  } catch (e) { /* without storage the session lasts until reload */ }
}

const tokensFrom = (data, marker) => ({
  marker, // what app.js uses to tell one sign-in from another; it is not a secret key
  access_token: data.access_token,
  refresh_token: data.refresh_token,
  expires_at: Date.now() + data.expires_in * 1000,
});

let refreshing = null; // a single renewal at a time: each refresh token works only once

async function accessToken(marker) {
  if (!session || session.marker !== marker) throw new Error('You are signed out. Sign in again');
  if (Date.now() > session.expires_at - 60000) {
    if (!refreshing) {
      const old = session;
      refreshing = call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: old.refresh_token } })
        .then(data => { if (session === old) keepSession(tokensFrom(data, old.marker)); })
        .finally(() => { refreshing = null; });
    }
    await refreshing;
    if (!session || session.marker !== marker) throw new Error('You are signed out. Sign in again');
  }
  return session.access_token;
}

// Every request to a server function, alone. rpc() below decides whether it travels alone or with others.
const rpcDirect = async (marker, name, args) =>
  call('/rest/v1/rpc/' + name, { body: args || {}, token: await accessToken(marker) });
// ---------- Patch 17: requests asked at the same moment travel together (needs patch_17_bundle.sql) ----------
// Read requests without arguments asked within 10 ms of each other go to the server in ONE request (portal_bundle),
// which runs each function as the signed-in user and answers all of them. Every caller still gets its own answer or
// its own error, exactly as before. Without the patch in the database, or for anything else (actions, requests with
// arguments), every request goes alone, as before.
const RPC_BUNDLE_PARTS = new Set([
  'me', 'wallet', 'missions_list', 'my_sales', 'my_requests', 'my_party_loot', 'member_events', 'latest_shop',
  'my_auec_payouts', 'my_notifications', 'feature_switches', 'conversion_options', 'member_list',
  'vault_totals', 'vault_restock', 'buy_list', 'pending_sales', 'pending_party_loot', 'admin_portal_settings',
  'admin_catalog', 'item_auec_prices', 'item_vault_groups', 'restock_status', 'item_qualities', 'item_priority_levels',
  'item_image_list', 'event_image_list', 'admin_events', 'admin_posts', 'admin_missions', 'mission_stats',
  'admin_inventory', 'inventory_holders', 'inventory_holder_options', 'inventory_cleanup_list', 'admin_members',
  'game_links_list', 'admin_ledger', 'admin_conversion_settings', 'admin_conversions', 'admin_requests', 'admin_log_list',
]);
const RPC_BUNDLE_WAIT = 10; // ms: requests asked in this window travel together
let rpcBundleOn = true;     // turned off for this page load if the database does not have portal_bundle
let rpcBatch = null;
const rpc = (marker, name, args) => {
  const plain = !args || (typeof args === 'object' && !Object.keys(args).length);
  if (!rpcBundleOn || !plain || !RPC_BUNDLE_PARTS.has(name)) return rpcDirect(marker, name, args);
  if (rpcBatch && rpcBatch.marker !== marker) rpcSendBatch(); // another session: never mixed
  if (!rpcBatch) {
    rpcBatch = { marker, parts: new Map() };
    rpcBatch.timer = setTimeout(rpcSendBatch, RPC_BUNDLE_WAIT);
  }
  if (!rpcBatch.parts.has(name)) rpcBatch.parts.set(name, []);
  const waiters = rpcBatch.parts.get(name); // the same function asked twice: one answer for both
  return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
};
function rpcSendBatch() {
  const batch = rpcBatch;
  if (!batch) return;
  rpcBatch = null;
  clearTimeout(batch.timer);
  const names = [...batch.parts.keys()];
  const settle = (name, fn) => batch.parts.get(name).forEach(fn);
  const alone = name => rpcDirect(batch.marker, name)
    .then(value => settle(name, w => w.resolve(value)), err => settle(name, w => w.reject(err)));
  if (names.length === 1) { alone(names[0]); return; }
  rpcDirect(batch.marker, 'portal_bundle', { p_parts: names }).then(res => {
    const data = (res && res.data) || {};
    const errors = (res && res.errors) || {};
    names.forEach(name => {
      if (Object.prototype.hasOwnProperty.call(data, name)) settle(name, w => w.resolve(data[name]));
      else if (errors[name] && errors[name] !== 'missing' && errors[name] !== 'not allowed') {
        const message = String(errors[name]).replace(/Sell to Org/g, 'Add to Vault');
        settle(name, w => w.reject(new Error(message)));
      } else alone(name); // not in this database, or needs arguments here: asked alone, as before
    });
  }, err => {
    if (/could not find the function/i.test(err.message)) { // patch 17 is not installed
      rpcBundleOn = false;
      names.forEach(alone);
      return;
    }
    names.forEach(name => settle(name, w => w.reject(err)));
  });
}


// ---------- Discord sign-in through Supabase (PKCE) ----------
const base64Url = bytes => btoa(String.fromCharCode(...bytes))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomText = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

async function startLogin(redirectTo) {
  const base = projectUrl();
  const verifier = randomText();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(PKCE_STORE, verifier);
  location.assign(base + '/auth/v1/authorize?' + new URLSearchParams({
    provider: 'discord',
    redirect_to: redirectTo,
    scopes: 'guilds.members.read',
    code_challenge: base64Url(new Uint8Array(digest)),
    code_challenge_method: 's256',
  }));
}

// Returns the marker of the new session.
async function finishLogin(authCode) {
  let verifier = null;
  try {
    verifier = sessionStorage.getItem(PKCE_STORE);
    sessionStorage.removeItem(PKCE_STORE);
  } catch (e) { /* handled below */ }
  // Only a sign-in started in this tab can be completed.
  if (!verifier) throw new Error('Sign-in could not be verified. Please try again');
  const data = await call('/auth/v1/token?grant_type=pkce', {
    body: { auth_code: authCode, code_verifier: verifier },
  });
  try {
    if (!data.provider_token) throw new Error('Discord did not return an authorization');
    await call('/functions/v1/discord-sync', {
      body: { provider_token: data.provider_token }, token: data.access_token,
    });
  } catch (err) {
    await call('/auth/v1/logout?scope=local', { method: 'POST', token: data.access_token }).catch(() => {});
    throw err;
  }
  keepSession(tokensFrom(data, randomText()));
  return session.marker;
}

// ---------- Manual sign-in (testing only) ----------
// Works only while the database switch is on (see azkz_install.sql). The password goes to Supabase Auth
// and is never stored here. Returns the marker of the new session, like finishLogin.
async function manualLogin(email, password) {
  const data = await call('/auth/v1/token?grant_type=password', { body: { email, password } });
  try {
    await call('/rest/v1/rpc/manual_login_start', { body: {}, token: data.access_token });
  } catch (err) {
    await call('/auth/v1/logout?scope=local', { method: 'POST', token: data.access_token }).catch(() => {});
    throw err;
  }
  keepSession(tokensFrom(data, randomText()));
  return session.marker;
}

async function signOut(marker) {
  if (!session || session.marker !== marker) return;
  let token = session.access_token;
  try { token = await accessToken(marker); } catch (e) { /* try with the current one */ }
  keepSession(null); // the browser forgets the session even if the server cannot be reached
  await call('/rest/v1/rpc/sign_out', { body: {}, token }).catch(() => {});
  await call('/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => {});
}

// ---------- Data ----------
const catalogList = (table, nameColumn) =>
  call(`/rest/v1/${table}?select=id,name:${nameColumn},category,image_url&order=${nameColumn}`);

const saveArgs = d => ({
  p_item: d.item, p_item_id: d.item_id, p_version: d.version || '', p_is_new: d.is_new === true,
});

// Public events: only those that have not ended (a day of margin for time zones), so the list does not grow forever.
const publicEvents = () => {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const params = new URLSearchParams({
    select: 'id,title,description,starts_at,ends_at,location,image_url',
    or: `(ends_at.gte.${since},and(ends_at.is.null,starts_at.gte.${since}))`,
    order: 'starts_at',
    limit: '50',
  });
  return call('/rest/v1/events?' + params);
};

const api = {
  // Public (no sign-in needed)
  getItemCatalog: () => catalogList('item_catalog', 'item_name'),
  getServiceCatalog: () => catalogList('service_catalog', 'service_name'),
  getEvents: publicEvents,

  // Sign-in
  startLogin,
  finishLogin,
  loginOptions: () => call('/rest/v1/rpc/login_options', { body: {} }),
  manualLogin,
  logout: signOut,
  // Admins are reviewers by role (patch 07 does the same in the database): the website treats them as such.
  me: async marker => {
    const user = await rpc(marker, 'me');
    return user && user.is_admin && !user.can_review ? { ...user, can_review: true } : user;
  },
  setHandle: (marker, handle) => rpc(marker, 'set_handle', { new_handle: handle }),

  // Members
  getMembers: marker => rpc(marker, 'member_list'),
  getMemberEvents: marker => rpc(marker, 'member_events'),
  getInventory: marker => rpc(marker, 'vault_list'),

  // Organization shop (members buy, admins list)
  getOffers: marker => rpc(marker, 'shop_list', { p_type: 'item' }),
  getServices: marker => rpc(marker, 'shop_list', { p_type: 'service' }),
  getLatestListings: marker => rpc(marker, 'latest_shop'),
  getAdminPosts: marker => rpc(marker, 'admin_posts'),
  createPost: d => rpc(d.code, 'create_post', {
    p_type: d.type, p_catalog_id: d.catalog_id, p_description: d.description,
    p_price: String(d.price || ''), p_price_auec: String(d.price_auec || ''),
    // Patch 18: only sent when filled, so publishing still works if the patch is not installed yet.
    ...(String(d.title || '').trim() ? { p_title: String(d.title).trim() } : {}),
    ...(d.image_url ? { p_image_url: d.image_url } : {}),
  }),
  // Patch 18: change the title, description, prices and image of a service listing.
  editPost: d => rpc(d.code, 'edit_service_post', {
    p_post_id: d.id, p_title: String(d.title || '').trim(), p_description: String(d.description || '').trim(),
    p_price: String(d.price || ''), p_price_auec: String(d.price_auec || ''), p_image_url: d.image_url || '',
  }),
  deactivatePost: (marker, type, id) => rpc(marker, 'deactivate_post', { p_type: type, p_post_id: id }),

  // Requests, custom services and quotes
  getMyRequests: marker => rpc(marker, 'my_requests'),
  createRequest: d => rpc(d.code, 'create_request', {
    p_post_type: d.post_type, p_post_id: d.post_id, p_expected_amount: Number(d.expected_amount),p_currency: d.currency || 'AKP',
  }),
  createCustomRequest: d => rpc(d.code, 'create_custom_request', {
    p_client_id: d.client_id, p_title: d.title, p_details: d.details,
  }),
  quoteRequest: (marker, id, price, note) =>
    rpc(marker, 'quote_request', { p_request_id: id, p_price: String(price), p_note: note || '' }),
  acceptQuote: (marker, id, expectedAmount) =>
    rpc(marker, 'accept_quote', { p_request_id: id, p_expected_amount: Number(expectedAmount) }),
  updateRequest: (marker, id, decision) =>
    rpc(marker, 'update_request', { p_request_id: id, p_decision: decision }),

  // Wallet and AKP
  getWallet: marker => rpc(marker, 'wallet'),
  createTransfer: d => rpc(d.code, 'create_transfer', {
    p_client_id: d.client_id, p_recipient: d.recipient, p_amount: String(d.amount), p_reason: d.reason,
  }),
  getAdminMembers: marker => rpc(marker, 'admin_members'),
  getAdminLedger: marker => rpc(marker, 'admin_ledger'),
  grantAkp: d => rpc(d.code, 'grant_akp', {
    p_client_id: d.client_id, p_member_ids: d.member_ids, p_amount: String(d.amount), p_reason: d.reason,
  }),

  // Add to Vault (server names keep "sale": create_sale, my_sales, review_sale...)
  getBuyList: marker => rpc(marker, 'buy_list'),
  getMySales: marker => rpc(marker, 'my_sales'),
  getPendingSales: marker => rpc(marker, 'pending_sales'),
  createSale: (marker, lines, notes, expectedTotal) =>
    rpc(marker, 'create_sale', { p_lines: lines, p_notes: notes, p_expected_total: Number(expectedTotal) }),
  reviewSale: d => rpc(d.code, 'review_sale', {
    p_sale_id: d.sale_id, p_decision: d.decision, p_note: d.note || '',
  }),

  // Missions
  // Restock missions live in the AzKz Vault now (patch_09_restock_in_vault.sql): this list leaves them out.
  // The category of each mission (Gather / Crafting, patch 24) is asked at the same time as the list.
  getMissions: async marker => {
    const [list, cats] = await Promise.all([rpc(marker, 'missions_list'), fetchMissionCats(marker)]);
    return withMissionCats((list || []).filter(m => m.kind !== 'restock'), cats);
  },
  saveMissionCategory: (marker, missionId, category) =>
    rpc(marker, 'save_mission_category', { p_mission_id: missionId, p_category: category }),
  setMissionMark: (marker, id, favorite, inProgress) =>
    rpc(marker, 'set_mission_mark', { p_mission_id: id, p_favorite: favorite, p_in_progress: inProgress }),
  // The mission a member keeps in the big panel of My Account (patch_25_home_pin.sql). Text id, null = none.
  getHomePin: marker => rpcDirect(marker, 'home_pin_get'),
  setHomePin: (marker, id) => rpcDirect(marker, 'home_pin_set', { p_mission_id: id == null ? null : String(id) }),
  getAdminMissions: marker => rpc(marker, 'admin_missions'),
  saveMission: d => rpc(d.code, 'save_mission', saveArgs(d)),
  // Patch 20: what deleting a mission would remove (read only), and the delete itself (admins).
  missionDeleteImpact: (marker, id) => rpc(marker, 'mission_delete_impact', { p_mission_id: id }),
  deleteMission: (marker, id, version) => rpc(marker, 'delete_mission', { p_mission_id: id, p_version: version || null }),
  // Patch 06: type, reward and options of a mission (admin)
  saveMissionSettings: (marker, missionId, settings) =>
    rpc(marker, 'save_mission_settings', { p_mission_id: missionId, p_settings: settings }),
  // Patches 22 and 23: limit of active missions, cooldown, rotation sets.
  missionRules: marker => rpc(marker, 'mission_rules'),
  saveMissionRules: (marker, max) => rpc(marker, 'save_mission_rules', { p_max_active: max }),
  saveMissionRotation: (marker, d) => rpc(marker, 'save_mission_rotation',
    { p_period_days: d.period, p_start: d.start, p_order: d.order }),
  saveMissionCooldown: (marker, missionId, hours) =>
    rpc(marker, 'save_mission_cooldown', { p_mission_id: missionId, p_hours: hours }),
  saveMissionSet: (marker, missionId, set) =>
    rpc(marker, 'save_mission_set', { p_mission_id: missionId, p_set: set || '' }),

  // Patch 06: Add to Vault with participants / for an individual mission. The new parameters are only sent
  // when they are used, so the call is the same as before for a normal order.
  createTrade: (marker, d) => rpc(marker, 'create_trade', Object.assign(
    { p_kind: d.kind, p_lines: d.lines, p_notes: d.notes, p_expected_total: d.total },
    d.participants && d.participants.length ? { p_participants: d.participants } : {},
    d.take_id ? { p_take_id: d.take_id } : {})),

  // Patch 06: switches, delivery register and aUEC payouts
  getFeatureSwitches: marker => rpc(marker, 'feature_switches'),
  setTransfers: (marker, enabled) => rpc(marker, 'admin_set_transfers', { p_enabled: !!enabled }),
  getDeliveryLog: (marker, days) => rpc(marker, 'admin_delivery_log', { p_days: Number(days) || 30 }),
  getAuecPayouts: (marker, status) => rpc(marker, 'admin_auec_payouts', { p_status: status || 'pending' }),
  markAuecPaid: (marker, ids, note) => rpc(marker, 'mark_auec_paid', { p_ids: ids, p_note: note || '' }),
  getMyAuecPayouts: marker => rpc(marker, 'my_auec_payouts'),

  // Events (admin)
  getEventImages: marker => rpc(marker, 'event_image_list'),
  getAdminEvents: marker => rpc(marker, 'admin_events'),
  saveEvent: d => rpc(d.code, 'save_event', saveArgs(d)),

  // Item list and vault (admin)
  getAdminCatalog: marker => rpc(marker, 'admin_catalog'),
  saveCatalogItem: d => rpc(d.code, 'save_catalog_item', saveArgs(d)),
  setPriority: (marker, id, priority) => rpc(marker, 'set_priority', { p_item_id: id, p_priority: priority }),
  // Patch 08: priority level of an item, 1 (urgent) to 3 (normal)
  setPriorityLevel: (marker, id, level) => rpc(marker, 'set_priority_level', { p_item_id: id, p_level: Number(level) }),
  getAdminInventory: async marker => (await rpc(marker, 'admin_inventory'))
    .map(x => ({ ...x, unit_cost_points: x.unit_cost_points ?? '' })),
  saveInventory: d => rpc(d.code, 'save_inventory', saveArgs(d)),

  // Notifications and admin
  getNotifications: marker => rpc(marker, 'my_notifications'),
  markRead: (marker, ids) => rpc(marker, 'mark_read', { p_ids: ids.map(String) }),
  getAdminRequests: marker => rpc(marker, 'admin_requests'),
  adminCancel: d => rpc(d.code, 'admin_cancel', {
    p_request_id: d.request_id, p_status: d.status, p_buyer_ok: d.buyer_ok,
    p_seller_ok: d.seller_ok, p_reason: d.reason,
  }),
  getAdminLog: marker => rpc(marker, 'admin_log_list'),
};
;

// Set by the background code at the end of this file (one background per section).
let setBackground = () => {};
const $ = id => document.getElementById(id);
let manualEnabled = false; // set from the database switch (manual sign-in for testing)
const state = { code: null, user: null, view: 'home', tab: 'wikelo', list: false };
// Every view or session change invalidates earlier loads,
// so a slow response cannot overwrite the current screen.
let renderId = 0;
// User text is always inserted as text, never as HTML.
// Set further down (section "Page changes"): the fade between pages and Admin tabs.
var PAGE_MOTION = null;
// The placeholder of a list while its data loads. When the data replaces it, the list fades in (section "Page changes").
const loadingNode = () => el('p', 'Loading…', 'muted loading-line');
// Runs fn once the calls stop for ms (search boxes: the list is drawn once the typing pauses, not on every key).
const debounce = (fn, ms) => { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); }; };
// Draws a list again, but never under the user's cursor: while they type or choose inside it (or its priority menu
// is open), it waits until they leave it.
function whenFree(box, stillCurrent, draw) {
  const busy = () => {
    const a = document.activeElement;
    return !!(a && box.contains(a) && a.matches('input, select, textarea')) || !!(typeof prioMenuEl !== 'undefined' && prioMenuEl);
  };
  if (!busy()) { draw(); return; }
  const later = () => setTimeout(() => {
    if (!stillCurrent()) { box.removeEventListener('focusout', later); return; }
    if (busy()) return;
    box.removeEventListener('focusout', later);
    draw();
  }, 0);
  box.addEventListener('focusout', later);
}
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

// ---------- Admin lists as tables: one row per entry, the same look in every Admin tab ----------
// dtTable(columns, rows): columns are { label, cls }; a row is a <tr> or an array of <tr> (a row and its sub-row).
function dtCell(content, cls, title) {
  const td = el('td', undefined, cls);
  if (content !== null && content !== undefined) {
    if (content instanceof Node) td.append(content); else td.textContent = String(content);
  }
  if (title) td.title = title;
  return td;
}
function dtRow(cells, cls) {
  const tr = el('tr', undefined, cls);
  cells.forEach(c => tr.append(c instanceof HTMLTableCellElement ? c : dtCell(c)));
  return tr;
}
function dtTable(cols, rows, cls) {
  const wrap = el('div', undefined, 'dt-wrap' + (cls ? ' ' + cls : ''));
  const table = el('table', undefined, 'dt');
  const head = el('tr');
  cols.forEach(c => {
    const th = el('th', c.label || '', c.cls);
    th.scope = 'col';
    if (!c.label && c.sr) th.append(el('span', c.sr, 'dt-sr'));
    head.append(th);
  });
  const thead = el('thead');
  thead.append(head);
  const body = el('tbody');
  rows.forEach(r => body.append(...(Array.isArray(r) ? r : [r])));
  table.append(thead, body);
  wrap.append(table);
  return wrap;
}
const dtChip = (text, cls) => el('span', text, 'dt-chip' + (cls ? ' ' + cls : ''));
function dtTwo(main, sub, mainCls) {
  const box = el('div', undefined, 'dt-two');
  box.append(main instanceof Node ? main : el('strong', main, mainCls));
  if (sub) box.append(el('small', sub));
  return box;
}
function dtButtons(...buttons) {
  const box = el('div', undefined, 'dt-actions');
  buttons.filter(Boolean).forEach(b => { if (!b.type || b.type === 'submit') b.type = 'button'; box.append(b); });
  return box;
}
const dtDate = value => (value ? new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
// The same as fill(), with a table instead of cards.
async function fillTable(containerId, load, cols, toRow, empty, cls) {
  const id = ++renderId;
  const box = $(containerId);
  box.replaceChildren(loadingNode());
  try {
    const data = await load();
    if (id !== renderId) return;
    box.replaceChildren(data.length ? dtTable(cols, data.map(toRow), cls) : el('p', empty || 'Nothing here yet', 'muted'));
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}

// ----- Shop listings -----
const LISTING_COLS = [{ label: 'Listing' }, { label: 'Type' }, { label: 'Price' }, { sr: 'Actions', cls: 'dt-end' }];
// ----- Shop listings: edit a service (its own title, description, prices and image) -----
// The images a listing can use: the ones uploaded in Admin > Images (kind "item").
let listingImages = [];
let listingImagesAt = 0;
let listingImagesLoading = null;
async function loadListingImages(force) {
  const code = state.code;
  if (!force && listingImages.length && Date.now() - listingImagesAt < 60000) return listingImages;
  if (!listingImagesLoading) listingImagesLoading = rpc(code, 'item_image_list').finally(() => { listingImagesLoading = null; });
  const list = await listingImagesLoading;
  if (code !== state.code) return listingImages;
  listingImages = Array.isArray(list) ? list : [];
  listingImagesAt = Date.now();
  return listingImages;
}
// A selector of uploaded images with a preview, and the upload box of Admin > Images (window.AzKzUploadBox).
//   start: the custom image now (empty = the one of the service)   fallback: the image of the service
//   always: show the preview also when the listing uses the image of the service (the editor does; the publish form no)
//   lazy: do not ask for the images now; the owner calls refresh() when the picker is shown. The publish form is built
//         when the page loads, before there is a session, so it must be lazy.
// Returns { node, value, set(value, fallback), refresh() }; node dispatches "change" when the choice changes.
function listingImagePicker({ start = '', fallback = '', always = false, lazy = false } = {}) {
  let value = start || '';
  let base = fallback || '';
  const node = el('div', undefined, 'lip');
  const pick = el('select');
  pick.setAttribute('aria-label', 'Image of the listing');
  pick.setAttribute('form', 'image-upload-none'); // never sent with a form
  const preview = el('div', undefined, 'lip-preview');
  const note = el('small', undefined, 'muted');
  const draw = () => {
    const known = listingImages.some(i => i.image_url === value);
    pick.replaceChildren(new Option(base ? 'Same as the service' : 'No image (the service has none)', ''),
      ...listingImages.map(i => new Option(i.label, i.image_url)));
    if (value && !known) pick.append(new Option('Current image', value));
    pick.value = value;
    const shown = value || (always ? base : '');
    const failed = () => preview.replaceChildren(el('p', 'The image could not be loaded', 'muted'));
    const img = shown && image(shown, 'Image of the listing', 'lip-img', failed);
    preview.hidden = !img;
    preview.replaceChildren(...(img ? [img] : []));
    note.textContent = value ? 'Own image. Choose "Same as the service" to go back to the service image.'
      : (base ? 'Using the image of the service.' : 'The service has no image: choose one or upload it.');
  };
  pick.onchange = () => { value = pick.value; draw(); node.dispatchEvent(new Event('change')); };
  node.append(pick, preview, note);
  // The upload box (Admin > Images) is defined at the end of this file, so it does not exist yet when the publish form
  // is built: it is created the first time the picker is shown and the box is there.
  let uploadReady = false;
  const ensureUpload = () => {
    if (uploadReady || !window.AzKzUploadBox) return;
    uploadReady = true;
    const upload = window.AzKzUploadBox('item', async url => {
      await loadListingImages(true).catch(() => null);
      value = url;
      draw();
      node.dispatchEvent(new Event('change'));
    });
    // Folded: most of the time the image is chosen from the list, so the upload form does not take room.
    const more = el('details', undefined, 'lip-up');
    more.append(el('summary', 'Upload a new image'), upload.box);
    node.append(more);
  };
  // Asks for the uploaded images (always fresh: an image uploaded a moment ago must be there) and draws them.
  const refresh = () => {
    ensureUpload();
    return loadListingImages(true).then(draw, () => { note.textContent = 'Could not load the uploaded images.'; });
  };
  draw();
  if (!lazy) refresh();
  return {
    node,
    refresh,
    get value() { return value; },
    set(v, fb) { value = v || ''; if (fb !== undefined) base = fb || ''; draw(); },
  };
}
// The editor of a listing: opens under its row, like "Change handle" in Members.
function postEditor(x, close) {
  const box = el('div', undefined, 'pe');
  const fields = el('div', undefined, 'pe-fields');
  const field = (label, input) => { const l = el('label', label + ' '); l.append(input); return l; };
  const title = el('input');
  Object.assign(title, { maxLength: 60, value: x.custom_title || '', placeholder: x.catalog_title || 'Title', autocomplete: 'off' });
  const description = el('textarea');
  Object.assign(description, { maxLength: 500, rows: 3, value: x.description || '' });
  const akp = el('input');
  Object.assign(akp, { type: 'number', min: 1, step: 1, value: x.price_points === null || x.price_points === undefined ? '' : x.price_points });
  const auec = el('input');
  Object.assign(auec, { type: 'number', min: 1, step: 1, value: x.price_auec === null || x.price_auec === undefined ? '' : x.price_auec });
  const prices = el('div', undefined, 'pe-two');
  prices.append(field('Price in AKP', akp), field('Price in aUEC', auec));
  const hint = el('small', `Leave the title empty to use the service name (${x.catalog_title}). Fill one price or both; aUEC are paid in game.`, 'muted');
  fields.append(field('Title', title), field('Description', description), prices, hint);
  const picker = listingImagePicker({ start: x.custom_image || '', fallback: x.catalog_image || '', always: true });
  const side = el('div', undefined, 'pe-side');
  side.append(el('strong', 'Image'), picker.node);
  box.append(fields, side);
  const msg = el('p', '', 'muted pe-msg');
  msg.setAttribute('role', 'status');
  const save = el('button', 'Save changes', 'primary');
  const cancel = el('button', 'Cancel');
  const actions = el('div', undefined, 'pe-actions');
  actions.append(msg, dtButtons(save, cancel));
  cancel.onclick = close;
  save.onclick = async () => {
    const say = text => { msg.textContent = text; };
    const text = description.value.trim();
    const p1 = akp.value.trim();
    const p2 = auec.value.trim();
    if (!text) { say('Write a description.'); description.focus(); return; }
    if (!p1 && !p2) { say('Enter an AKP price, an aUEC price or both.'); akp.focus(); return; }
    for (const [value, input, name] of [[p1, akp, 'AKP'], [p2, auec, 'aUEC']]) {
      if (value && !/^[1-9][0-9]{0,11}$/.test(value)) { say(`The ${name} price must be a whole number greater than 0, or empty.`); input.focus(); return; }
    }
    save.disabled = true;
    say('Saving…');
    const code = state.code;
    try {
      const result = await api.editPost({ code, id: x.id, title: title.value, description: text, price: p1, price_auec: p2, image_url: picker.value });
      if (code !== state.code) return;
      $('status').textContent = result && result.changed === false ? 'Listing: nothing had changed.' : 'Listing saved.';
      render();
    } catch (err) {
      if (code !== state.code) return;
      say(missingFn(err) ? 'Run patch_18_listing_edit.sql in Supabase first.' : 'Not saved: ' + err.message);
      save.disabled = false;
    }
  };
  box.append(actions);
  return { box, focus: () => title.focus() };
}
function adminPostRow(x) {
  const view = el('button', 'View');
  view.onclick = () => openDetail(x);
  const remove = el('button', 'Remove');
  remove.onclick = async () => {
    if (!await askConfirm('Remove "' + x.title + '" from the shop?')) return;
    remove.disabled = true;
    const code = state.code;
    try {
      await api.deactivatePost(code, x.type, x.id);
      if (code !== state.code) return;
      $('status').textContent = 'Listing removed.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      remove.disabled = false;
    }
  };
  // Only services are edited, and only when patch 18 is installed (admin_posts then says the catalog name).
  const canEdit = x.type === 'service' && x.catalog_title !== undefined;
  const edit = canEdit ? el('button', 'Edit') : null;
  const who = el('div', undefined, 'dt-media');
  const thumb = image(x.image_url, '', 'dt-thumb');
  if (thumb) who.append(thumb);
  who.append(dtTwo(x.title, x.description || ''));
  const cost = price(x);
  cost.classList.add('dt-price');
  const row = dtRow([dtCell(who, 'dt-main', x.description || x.title), dtCell(dtChip(x.type === 'item' ? 'Item' : 'Service')),
    dtCell(cost), dtCell(dtButtons(edit, view, remove), 'dt-end')]);
  if (!canEdit) return row;
  const sub = el('tr', undefined, 'dt-sub');
  sub.hidden = true;
  const td = el('td');
  td.colSpan = LISTING_COLS.length;
  sub.append(td);
  let editor = null;
  const close = () => { sub.hidden = true; edit.setAttribute('aria-expanded', 'false'); edit.focus(); };
  edit.setAttribute('aria-expanded', 'false');
  edit.onclick = () => {
    if (!editor) { editor = postEditor(x, close); td.append(editor.box); } // built the first time it opens
    sub.hidden = !sub.hidden;
    edit.setAttribute('aria-expanded', String(!sub.hidden));
    if (!sub.hidden) editor.focus();
  };
  return [row, sub];
}
// ----- Events -----
const EVENT_COLS = [{ label: 'Date' }, { label: 'Event' }, { label: 'Visible to' }, { label: 'Status' }, { sr: 'Actions', cls: 'dt-end' }];
function adminEventRow(x) {
  const edit = el('button', 'Edit');
  edit.onclick = () => editEventEntry(x);
  const past = new Date(x.ends_at || x.starts_at) < new Date();
  const status = x.status === 'cancelled' ? dtChip('Cancelled', 'bad') : past ? dtChip('Past') : dtChip('Visible', 'ok');
  return dtRow([dtCell(dtDate(x.starts_at), 'dt-nowrap'), dtCell(dtTwo(x.title, x.location || ''), 'dt-main', x.description || x.title),
    dtCell(dtChip(x.visibility === 'public' ? 'Everyone' : 'Members only', x.visibility === 'public' ? 'info' : '')),
    dtCell(status), dtCell(dtButtons(edit), 'dt-end')], past || x.status === 'cancelled' ? 'dt-dim' : '');
}

// ----- Members -----
const MEMBER_COLS = [{ label: 'Member' }, { label: 'Rank' }, { label: 'Division' }, { sr: 'RSI profile', cls: 'dt-end' },
  { sr: 'Actions', cls: 'dt-end' }];
// Admin > Members: one row per member. "Change handle" opens a line under the row (needs patch 12).
function memberRow(m) {
  const link = rsiLink(m.handle);
  if (link) { link.textContent = 'RSI profile ↗'; link.className = 'dt-link'; }
  const name = el('div', undefined, 'dt-title');
  name.append(el('strong', m.handle));
  if (m.is_me) name.append(dtChip('You', 'info'));
  const open = el('button', 'Change handle');
  open.setAttribute('aria-expanded', 'false');
  const row = dtRow([dtCell(name, 'dt-main'), dtCell(m.rank || '—'), dtCell(m.division || '—'), dtCell(link, 'dt-end'),
    dtCell(m.id ? dtButtons(open) : null, 'dt-end')]);
  if (!m.id) return row;
  const sub = el('tr', undefined, 'dt-sub');
  sub.hidden = true;
  const td = el('td');
  td.colSpan = MEMBER_COLS.length;
  const handle = el('input');
  Object.assign(handle, { maxLength: 30, value: m.handle, autocomplete: 'off', spellcheck: false });
  handle.setAttribute('aria-label', 'New handle for ' + m.handle);
  const reason = el('input');
  Object.assign(reason, { maxLength: 300, placeholder: 'Reason (optional)' });
  reason.setAttribute('aria-label', 'Reason for the change');
  const save = el('button', 'Save handle', 'primary');
  const close = el('button', 'Cancel');
  const line = el('div', undefined, 'dt-subline');
  line.append(handle, reason, dtButtons(save, close));
  td.append(line, el('small', '3 to 30 letters, numbers, - or _. It must not be used by another member. Saved in the Change log.', 'muted'));
  sub.append(td);
  open.onclick = () => {
    sub.hidden = !sub.hidden;
    open.setAttribute('aria-expanded', String(!sub.hidden));
    if (!sub.hidden) { handle.focus(); handle.select(); }
  };
  close.onclick = () => { sub.hidden = true; open.setAttribute('aria-expanded', 'false'); open.focus(); };
  save.onclick = async () => {
    const value = handle.value.trim();
    if (!/^[A-Za-z0-9_][A-Za-z0-9_-]{2,29}$/.test(value)) {
      $('status').textContent = 'The handle must have 3 to 30 letters, numbers, - or _.'; handle.focus(); return;
    }
    if (value === m.handle) { $('status').textContent = 'That is already the handle.'; return; }
    if (!await askConfirm(`Change the handle of ${m.handle} to ${value}? Check it on the RSI site first. It is recorded in the Change log.`)) return;
    save.disabled = true;
    const code = state.code;
    try {
      await rpc(code, 'admin_set_handle', { p_profile_id: m.id, p_handle: value, p_reason: reason.value });
      if (code !== state.code) return;
      $('status').textContent = `Handle changed: ${m.handle} is now ${value}.`;
      holderOptionsAt = 0; // the holders list shows handles
      if (m.is_me) refreshUser();
      render();
    } catch (err) {
      $('status').textContent = missingFn(err) ? PATCH12 : 'Not changed: ' + err.message;
      save.disabled = false;
    }
  };
  return [row, sub];
}
// ----- Open requests (admin cancel): "Cancel…" opens a line under the row for the reason -----
const REQUEST_COLS = [{ label: 'Request' }, { label: 'Status' }, { label: 'Amount' }, { label: 'Buyer' }, { label: 'Seller' },
  { label: 'Confirmed' }, { label: 'Created' }, { sr: 'Actions', cls: 'dt-end' }];
function adminRequestRow(r) {
  const okText = `Buyer ${r.buyer_ok ? '✓' : '✗'} · Seller ${r.seller_ok ? '✓' : '✗'}`;
  const cells = [dtCell(el('strong', r.title), 'dt-main'), dtCell(el('span', STATUS_NAMES[r.status] || r.status, 'status-' + r.status)),
    dtCell(r.amount === null ? 'No price yet' : formatNumber(r.amount) + ' ' + currencyName(r.currency), 'dt-nowrap'),
    dtCell(r.buyer), dtCell(r.seller), dtCell(okText, 'dt-nowrap' + (r.buyer_ok || r.seller_ok ? ' dt-warn' : '')),
    dtCell(dtDate(r.created_at), 'dt-nowrap')];
  if (r.is_own) {
    cells.push(dtCell(el('small', 'Yours: another admin resolves it', 'muted'), 'dt-end'));
    return dtRow(cells);
  }
  const open = el('button', 'Cancel…');
  open.setAttribute('aria-expanded', 'false');
  cells.push(dtCell(dtButtons(open), 'dt-end'));
  const row = dtRow(cells);
  const sub = el('tr', undefined, 'dt-sub');
  sub.hidden = true;
  const td = el('td');
  td.colSpan = REQUEST_COLS.length;
  const reason = el('input');
  reason.maxLength = 300;
  reason.placeholder = 'Reason for cancelling (required)';
  reason.setAttribute('aria-label', 'Reason for cancelling ' + r.title);
  const send = el('button', 'Cancel request', 'danger');
  const close = el('button', 'Keep it');
  const line = el('div', undefined, 'dt-subline');
  line.append(reason, dtButtons(send, close));
  td.append(line);
  sub.append(td);
  open.onclick = () => {
    sub.hidden = !sub.hidden;
    open.setAttribute('aria-expanded', String(!sub.hidden));
    if (!sub.hidden) reason.focus();
  };
  close.onclick = () => { sub.hidden = true; open.setAttribute('aria-expanded', 'false'); open.focus(); };
  send.onclick = async () => {
    if (!reason.value.trim()) { $('status').textContent = 'Enter a reason.'; reason.focus(); return; }
    const warning = r.buyer_ok || r.seller_ok ? 'WARNING: one party already confirmed. Delivery or payment may have happened. ' : '';
    const release = r.status === 'accepted' && r.currency === 'AKP' ? ' The reserved AKP will be released.' : '';
    if (!await askConfirm(`${warning}Cancel the request for "${r.title}"?${release} This cannot be undone.`)) return;
    send.disabled = true;
    const code = state.code;
    try {
      await api.adminCancel({ code, request_id: r.id, reason: reason.value, status: r.status, buyer_ok: r.buyer_ok, seller_ok: r.seller_ok });
      if (code !== state.code) return;
      $('status').textContent = 'Request cancelled.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      send.disabled = false;
    }
  };
  return [row, sub];
}

// ----- Deliveries -----
const DELIVERY_COLS = [{ label: 'Approved' }, { label: 'Delivered by' }, { label: 'Source' }, { label: 'Items' }, { label: 'Total' },
  { label: 'Paid to' }, { label: 'Mission' }, { label: 'Location' }];
function deliveryRow(x) {
  const items = dtTwo(el('span', dlLines(x), 'dt-clamp'), x.notes ? 'Notes: ' + x.notes : '');
  const total = [formatNumber(x.total_akp || 0) + ' AKP', Number(x.total_auec) ? auecText(x.total_auec) : ''].filter(Boolean).join(' + ');
  const people = dlPeople(x);
  return dtRow([dtCell(dtDate(x.approved_at), 'dt-nowrap', 'Sent ' + reportDate(x.sent_at)), dtCell(el('strong', x.deliverer)),
    dtCell(dtChip(SOURCE_NAMES[x.source] || x.source, x.source === 'party_loot' ? 'info' : '')),
    dtCell(items, 'dt-main', dlLines(x)), dtCell(total, 'akp dt-nowrap dt-num'),
    dtCell(people ? el('span', people, 'dt-clamp') : '—', '', people), dtCell(x.mission || '—'),
    dtCell(dtTwo(el('span', x.location || 'not set'), x.reviewer ? 'approved by ' + x.reviewer : ''))]);
}

// ----- aUEC to pay -----
const AUEC_COLS = [{ sr: 'Select', cls: 'dt-pick' }, { label: 'Member' }, { label: 'Source' }, { label: 'Details' }, { label: 'Created' },
  { label: 'Status' }, { label: 'Amount', cls: 'dt-num' }];
function auecRow(x) {
  const pick = el('input');
  pick.type = 'checkbox';
  pick.disabled = x.status !== 'pending';
  pick.checked = auecSelected.has(x.id);
  pick.setAttribute('aria-label', `Select ${auecText(x.amount)} for ${x.member}`);
  pick.onchange = () => {
    if (pick.checked) auecSelected.add(x.id); else auecSelected.delete(x.id);
    pick.closest('tr').classList.toggle('dt-selected', pick.checked);
    drawAuecSelection();
  };
  const status = x.status === 'paid'
    ? dtTwo(dtChip('Paid', 'ok'), `${reportDate(x.paid_at)}${x.paid_by ? ' by ' + x.paid_by : ''}${x.paid_note ? ' · ' + x.paid_note : ''}`)
    : dtChip(x.status === 'pending' ? 'Pending' : x.status, x.status === 'pending' ? 'warn' : '');
  return dtRow([dtCell(pick, 'dt-pick'), dtCell(el('strong', x.member)), dtCell(AUEC_SOURCES[x.source] || x.source),
    dtCell(x.details ? el('span', x.details, 'dt-clamp') : '—', 'dt-main', x.details || ''), dtCell(dtDate(x.created_at), 'dt-nowrap'),
    dtCell(status), dtCell(auecText(x.amount), 'akp dt-nowrap dt-num')],
  (x.status === 'paid' ? 'dt-dim' : '') + (auecSelected.has(x.id) ? ' dt-selected' : ''));
}

// ----- Missions: toolbar (search, phase, priority) and one row per mission -----
var adminMissionData = null; // null until the tab is opened once
var adminMissionLoad = 0;
var missionPhase = 'running'; // running | upcoming | ended | all
var missionPrioOn = new Set(); // empty = every priority
var missionTerm = '';
var missionToolsBox = null;
const MISSION_COLS = [{ label: 'Pri.' }, { label: 'Mission' }, { label: 'Type' }, { label: 'Reward' }, { label: 'Progress' },
  { label: 'Ends' }, { label: 'Followers' }, { label: 'Contrib.' }, { sr: 'Actions', cls: 'dt-end' }];
const missionPhaseOf = m => (m.phase === 'closed' || m.phase === 'ended' ? 'ended' : m.phase === 'upcoming' ? 'upcoming' : 'running');
function missionProgress(m) {
  if (isIndividual(m)) return null; // every member has their own progress
  const items = m.items || [];
  if (!items.length) return null;
  const sum = items.reduce((s, i) => s + Math.min(1, Number(i.delivered || 0) / (Number(i.target) || 1)), 0);
  return Math.round(sum / items.length * 100);
}
function missionRewardShort(m) {
  if (isRestock(m)) return 'Item price';
  const akp = Number(m.reward_akp || 0);
  const auec = Number(m.reward_auec || 0);
  const text = [akp ? formatNumber(akp) + ' AKP' : '', auec ? formatNumber(auec) + ' aUEC' : ''].filter(Boolean).join(' + ');
  if (!text) return '—';
  return !isIndividual(m) && m.reward_mode === 'proportional' ? text + ' pool' : text;
}
// ---------- Mission rules (patches 22 and 23) and "No deadline" ----------
// A mission without a deadline ends on 31 Dec 2099: the server refuses 1 Jan 2100 or later.
const NO_DEADLINE_ISO = '2099-12-31T23:59:00.000Z';
const hasNoDeadline = m => !!(m && m.ends_at) && new Date(m.ends_at).getUTCFullYear() >= 2099;
// What mission_rules() says: { max_active, active_count, rotation: { current, next, days_left, period_days, order, start } }.
// null: patch 22 is not installed (the limit, cooldowns and sets are then not shown, and everything else works as before).
let missionRulesInfo = null;
const PATCH22 = 'Run patch_22_mission_cap_cooldown.sql in Supabase first.';
const PATCH23 = 'Run patch_23_mission_sets.sql in Supabase first.';
const cooldownLeft = m => (m && m.cooldown_until ? new Date(m.cooldown_until) - Date.now() : 0);
// "2d 05:12:59", "05:12:59"
function cooldownText(ms) {
  let s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  s %= 86400;
  const p = n => String(n).padStart(2, '0');
  return (d ? d + 'd ' : '') + p(Math.floor(s / 3600)) + ':' + p(Math.floor(s % 3600 / 60)) + ':' + p(s % 60);
}
// 72 -> "3 days", 5 -> "5 hours"
const cooldownLabel = hours => (hours % 24 === 0 && hours >= 24
  ? `${hours / 24} ${hours === 24 ? 'day' : 'days'}` : `${hours} ${hours === 1 ? 'hour' : 'hours'}`);
function missionEnds(m) {
  if (isRestock(m)) return [m.priority ? 'Out of stock' : 'Until restocked', 'muted'];
  if (m.phase === 'closed') return ['Closed', 'muted'];
  if (m.phase === 'ended') return ['Ended ' + dtDate(m.ends_at), 'muted'];
  if (m.phase === 'upcoming') return ['Starts in ' + timeLeft(m.starts_at), 'muted'];
  if (hasNoDeadline(m)) return ['No deadline', 'muted'];
  return [timeLeft(m.ends_at), 'akp dt-strong'];
}
function buildMissionTools() {
  const box = $('admin-missions-tools');
  if (!box || missionToolsBox) return;
  missionToolsBox = box;
  const head = el('div', undefined, 'dt-head');
  const title = el('h2', 'All missions');
  title.append(el('span', '', 'dt-count'));
  const add = el('button', '+ Add mission', 'primary dt-add');
  add.type = 'button';
  add.onclick = () => {
    resetMissionForm();
    if (window.AzKzAdminUI) window.AzKzAdminUI.open('mission-form');
    $('mission-form').scrollIntoView({ block: 'start' });
    $('mission-form').elements.title.focus({ preventScroll: true });
  };
  head.append(title, add);
  const bar = el('div', undefined, 'dt-tools');
  const search = el('input');
  Object.assign(search, { type: 'search', placeholder: 'Search missions' });
  search.setAttribute('aria-label', 'Search missions by title, description or item');
  search.oninput = () => { missionTerm = search.value.trim().toLowerCase(); drawAdminMissions(); };
  const phases = el('div', undefined, 'dt-seg');
  phases.setAttribute('role', 'group');
  phases.setAttribute('aria-label', 'Show missions');
  [['running', 'Running'], ['upcoming', 'Upcoming'], ['ended', 'Ended'], ['all', 'All']].forEach(([key, label]) => {
    const b = el('button', undefined, 'dt-seg-btn');
    b.type = 'button';
    b.dataset.phase = key;
    b.append(el('span', label), el('small', '', 'dt-n'));
    b.onclick = () => { missionPhase = key; drawAdminMissions(); };
    phases.append(b);
  });
  const prios = el('div', undefined, 'dt-seg dt-prio');
  prios.setAttribute('role', 'group');
  prios.setAttribute('aria-label', 'Filter by priority (none selected = all)');
  [1, 2, 3].forEach(n => {
    const b = el('button', undefined, 'dt-seg-btn');
    b.type = 'button';
    b.dataset.prio = String(n);
    b.title = `Only P${n} (${PRIO_NAMES[n]}). Click again to show all.`;
    b.append(prioStar(n, 15), el('small', '', 'dt-n'));
    b.onclick = () => { if (missionPrioOn.has(n)) missionPrioOn.delete(n); else missionPrioOn.add(n); drawAdminMissions(); };
    prios.append(b);
  });
  const cats = el('div', undefined, 'dt-seg dt-cat');
  cats.setAttribute('role', 'group');
  cats.setAttribute('aria-label', 'Filter by type (none selected = all)');
  cats.hidden = true;
  Object.entries(MISSION_CATS).forEach(([key, label]) => {
    const b = el('button', undefined, 'dt-seg-btn');
    b.type = 'button';
    b.dataset.cat = key;
    b.title = `Only ${label} missions. Click again to show all.`;
    b.append(el('span', label), el('small', '', 'dt-n'));
    b.onclick = () => { missionCatOn = missionCatOn === key ? '' : key; drawAdminMissions(); };
    cats.append(b);
  });
  bar.append(search, phases, prios, cats);
  box.append(head, bar);
}
let missionCatOn = ''; // Admin > All missions: '' (all), 'gather' or 'crafting'
async function renderAdminMissions(code) {
  buildMissionTools();
  loadMissionRules(code);
  const id = ++adminMissionLoad;
  $('admin-missions-list').replaceChildren(loadingNode());
  try {
    const data = await loadAdminMissions(code);
    if (id !== adminMissionLoad || code !== state.code) return;
    adminMissionData = Array.isArray(data) ? data : [];
    drawAdminMissions();
  } catch (err) {
    if (id === adminMissionLoad) $('admin-missions-list').replaceChildren(el('p', 'Could not load: ' + err.message, 'muted'));
  }
}
// ----- Delete a mission (patch 20) -----
// The server says what deleting it would remove and what it keeps (and refuses it while a delivery waits for review);
// the admin reads that before confirming. What was already paid or approved is never touched.
const PATCH20 = 'Run patch_20_delete_missions.sql in Supabase first.';
function missionDeleteText(m, u) {
  const items = (m.items || []).length;
  const removes = [`the mission and its ${countText(items, 'item', 'items')}`];
  if (Number(u.takes_in_progress)) removes.push(`the progress of ${countText(u.takes_in_progress, 'member who is working on it', 'members who are working on it')} (they are told)`);
  if (Number(u.takes_completed)) removes.push(`${countText(u.takes_completed, 'completed take', 'completed takes')} of members`);
  if (Number(u.followers)) removes.push(`${countText(u.followers, 'follow / favorite mark', 'follow / favorite marks')}`);
  const keeps = ['the AKP and aUEC already paid', 'the vault stock'];
  if (Number(u.approved_deliveries)) keeps.unshift(countText(u.approved_deliveries, 'approved delivery', 'approved deliveries'));
  if (Number(u.payouts_kept)) keeps.unshift(countText(u.payouts_kept, 'reward paid in the history', 'rewards paid in the history'));
  return `Delete the mission "${m.title}"? It removes: ${removes.join('; ')}. It keeps: ${keeps.join('; ')}. This cannot be undone.`;
}
function missionDeleteButton(m) {
  if (isRestock(m)) return null; // restock missions come from the minimum stock of an item, not from a saved mission
  const button = el('button', 'Delete', 'danger');
  button.type = 'button';
  button.title = 'Delete this mission';
  button.setAttribute('aria-label', 'Delete the mission ' + m.title);
  button.onclick = async () => {
    const code = state.code;
    button.disabled = true;
    try {
      // First look at what it would remove, with the server's own rules (it also says why it would refuse).
      const u = await api.missionDeleteImpact(code, m.id);
      if (code !== state.code) return;
      if (u && u.can_delete === false) { $('status').textContent = 'Cannot delete "' + m.title + '": ' + (u.blocked || 'not allowed') + '.'; return; }
      if (!await askConfirm(missionDeleteText(m, u || {}))) return;
      const done = await api.deleteMission(code, m.id, m.version);
      if (code !== state.code) return;
      if (editingMission && String(editingMission.id) === String(m.id)) resetMissionForm();
      const told = done && Number(done.notified) ? ` (${countText(done.notified, 'member told', 'members told')})` : '';
      $('status').textContent = `Mission deleted: ${m.title}${told}.`;
      renderAdminMissions(code);
    } catch (err) {
      if (code === state.code) $('status').textContent = missingFn(err) ? PATCH20 : 'Not deleted: ' + err.message;
    } finally {
      button.disabled = false;
    }
  };
  return button;
}
// ----- Renew (general missions): the same mission again, with new dates -----
// Opens the form as a NEW mission with the data of this one. The new one starts when this one ends (or now) and lasts as long;
// the admin looks at it and presses "Save mission". This mission stays as it is (Ended, kept for the admins).
function renewMission(m) {
  resetMissionForm();
  if (window.AzKzAdminUI) window.AzKzAdminUI.open('mission-form');
  const f = $('mission-form').elements;
  f.title.value = m.title;
  f.description.value = m.description || '';
  f.status.value = 'active';
  const noEnd = hasNoDeadline(m);
  const oldStart = new Date(m.starts_at).getTime();
  const oldEnd = new Date(m.ends_at).getTime();
  const length = noEnd ? 7 * 86400000 : Math.max(86400000, oldEnd - oldStart);
  const start = Math.max(Date.now(), noEnd ? 0 : oldEnd);
  f.starts_at.value = toInput(new Date(start));
  f.no_deadline.checked = noEnd;
  f.ends_at.value = noEnd ? '' : toInput(new Date(start + length));
  drawDeadline();
  $('mission-lines').replaceChildren();
  (m.items || []).forEach(addMissionLine);
  fillMissionSettings({ ...m, completed_at: null }); // a paid mission is locked: its copy is not
  $('mission-form-title').textContent = 'Renew mission: ' + m.title;
  $('mission-form').scrollIntoView({ block: 'start' });
  f.title.focus();
  $('status').textContent = `Renewing "${m.title}": check the dates and press Save mission. The original stays as it is.`;
}
function missionRenewButton(m) {
  if (isRestock(m) || isIndividual(m)) return null; // an individual mission repeats with its cooldown or its rotation set
  const button = el('button', 'Renew');
  button.type = 'button';
  button.title = 'Copy this mission with new dates';
  button.onclick = () => renewMission(m);
  return button;
}
function drawAdminMissions() {
  if (!adminMissionData || !missionToolsBox) return;
  const all = adminMissionData;
  const matches = m => !missionTerm || [m.title, m.description, ...(m.items || []).map(i => i.name)].join(' ').toLowerCase().includes(missionTerm);
  const searched = all.filter(matches);
  const inPhase = searched.filter(m => missionPhase === 'all' || missionPhaseOf(m) === missionPhase);
  const catOk = m => !missionCatOn || !missionCatsReady || m.category === missionCatOn;
  const shown = inPhase.filter(m => (!missionPrioOn.size || missionPrioOn.has(missionLevel(m))) && catOk(m))
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (missionLevel(a.m) - missionLevel(b.m)) ||
      (new Date(a.m.ends_at || 0) - new Date(b.m.ends_at || 0)) || (a.i - b.i)).map(x => x.m);
  missionToolsBox.querySelector('.dt-count').textContent = ' · ' + countText(all.length, 'mission', 'missions') + ' in total';
  missionToolsBox.querySelectorAll('[data-phase]').forEach(b => {
    const key = b.dataset.phase;
    b.setAttribute('aria-pressed', String(key === missionPhase));
    b.querySelector('.dt-n').textContent = formatNumber(key === 'all' ? searched.length : searched.filter(m => missionPhaseOf(m) === key).length);
  });
  const catBox = missionToolsBox.querySelector('.dt-cat');
  if (catBox) catBox.hidden = !missionCatsReady;
  missionToolsBox.querySelectorAll('[data-cat]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.cat === missionCatOn));
    b.querySelector('.dt-n').textContent = formatNumber(inPhase.filter(m => m.category === b.dataset.cat).length);
  });
  missionToolsBox.querySelectorAll('[data-prio]').forEach(b => {
    const n = Number(b.dataset.prio);
    b.setAttribute('aria-pressed', String(missionPrioOn.has(n)));
    b.querySelector('.dt-n').textContent = formatNumber(inPhase.filter(m => missionLevel(m) === n).length);
  });
  const editingId = editingMission && editingMission.id;
  const rows = shown.map(m => {
    const level = missionLevel(m);
    const name = el('div', undefined, 'dt-title');
    name.append(el('strong', m.title));
    if (editingId && String(editingId) === String(m.id)) name.append(dtChip('Editing', 'edit'));
    if (m.completed_at) name.append(dtChip('✓ Paid', 'ok'));
    if (m.rotation_set) name.append(dtChip('Set ' + m.rotation_set, 'info'));
    if (missionCatsReady && MISSION_CATS[m.category] && !isRestock(m)) name.append(dtChip(MISSION_CATS[m.category], 'cat-' + m.category));
    const items = (m.items || []).map(i => `${i.name} ${amount(i.target)} ${i.unit}`).join(', ');
    const kind = isRestock(m) ? dtChip('Restock', 'info') : isIndividual(m) ? dtChip('Individual', 'gold') : dtChip('General');
    const pct = missionProgress(m);
    let progress;
    if (pct === null) progress = el('span', isIndividual(m) ? 'per member' : '—', 'muted');
    else {
      progress = el('div', undefined, 'dt-bar');
      const bar = el('progress');
      bar.max = 100;
      bar.value = pct;
      bar.setAttribute('aria-label', `${m.title}: ${pct}%`);
      progress.append(bar, el('span', pct + '%'));
    }
    const [ends, endsCls] = missionEnds(m);
    const t = m.stats;
    const follow = el('div', undefined, 'dt-pair');
    if (t) {
      const fav = dtChip('★ ' + formatNumber(t.fav_count));
      fav.title = countText(t.fav_count, 'member has it as favorite', 'members have it as favorite');
      const work = dtChip('▶ ' + formatNumber(t.progress_count));
      work.title = countText(t.progress_count, 'member is working on it', 'members are working on it');
      follow.append(fav, work);
    } else follow.append(el('span', '—', 'muted'));
    const contrib = t ? dtChip(formatNumber(t.contributor_count), Number(t.contributor_count) > 0 ? 'count on' : 'count') : el('span', '—', 'muted');
    if (t) contrib.title = countText(t.contributor_count, 'contributor', 'contributors') + ' · ' + countText(t.sale_count, 'sale', 'sales');
    const edit = el('button', 'Edit');
    edit.onclick = () => editMissionEntry(m);
    let results = null;
    if (missionStatsReady) {
      results = el('button', 'Results');
      results.title = missionDone(m) ? 'Results' : 'Results so far';
      results.onclick = () => openMissionReport(m);
    }
    const rewardLine = missionRewardLine(m);
    return dtRow([dtCell(prioChip(level)), dtCell(name, 'dt-main', [m.description, items].filter(Boolean).join('\n')),
      dtCell(kind), dtCell(missionRewardShort(m), 'dt-nowrap', rewardLine ? rewardLine.textContent : ''),
      dtCell(progress), dtCell(el('span', ends, endsCls), 'dt-nowrap', m.ends_at && !hasNoDeadline(m) ? dateText(m.ends_at) : ''),
      dtCell(follow), dtCell(contrib), dtCell(dtButtons(results, missionRenewButton(m), edit, missionDeleteButton(m)), 'dt-end')],
    `prio-${level}` + (editingId && String(editingId) === String(m.id) ? ' dt-editing' : '') + (missionPhaseOf(m) === 'ended' ? ' dt-dim' : ''));
  });
  let empty = 'No missions yet. Use "+ Add mission".';
  if (all.length && !shown.length) empty = missionTerm || missionPrioOn.size || missionCatOn ? 'No mission matches the search or the filters.'
    : `No ${missionPhase} missions.`;
  $('admin-missions-list').replaceChildren(rows.length ? dtTable(MISSION_COLS, rows, 'dt-missions prio-stripes dt-scroll') : el('p', empty, 'muted'));
}

// ---------- Priority levels: P1 (urgent, gold star), P2 (important, silver star), P3 (normal, cyan star) ----------
// Missions and items go from 1 (the most urgent) to 3 (normal). Needs patch_08_priority_levels.sql. Without it every mission
// and item counts as P3, except what was already a priority before (an item with the old star, a restock with nothing
// in the vault): that one is P1.
// Patch 12: switches that are changed only in the SQL Editor (the page only reads them) and the org account.
let portalSettings = { admin_self_review: false, admin_self_grant: false, admin_self_conversion: false, org_id: null, org_handle: '' };
let portalSettingsReady = false;
// They change only from the SQL Editor: asked at most every 5 minutes, and once for everybody who asks at the same time.
let portalSettingsAt = 0;
let portalSettingsLoading = null;
async function loadPortalSettings(code) {
  if (!code || !(state.user && state.user.is_admin)) return portalSettings;
  if (portalSettingsReady && Date.now() - portalSettingsAt < 300000) return portalSettings;
  if (!portalSettingsLoading) portalSettingsLoading = rpc(code, 'admin_portal_settings').finally(() => { portalSettingsLoading = null; });
  try {
    const s = await portalSettingsLoading;
    if (code === state.code && s) { portalSettings = { ...portalSettings, ...s }; portalSettingsReady = true; portalSettingsAt = Date.now(); }
  } catch (err) { /* before patch 12: everything stays as before */ }
  return portalSettings;
}
const orgName = () => portalSettings.org_handle || 'AzKz';
const PATCH12 = 'Run patch_12_org_account_and_admin_tools.sql in Supabase first.';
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
  const success = /^(Published|Sale (submitted|approved|rejected)|Request updated|Handle saved|Sent |This transfer had|Item saved|Item deleted|Vault row deleted|Items imported|Event saved|Mission saved|Priority |Request cancelled|Listing |AKP updated|AKP were already|Cleanup (done|sent|rejected|cancelled)|Purchase (order sent|approved|rejected)|Order (approved|rejected)|Party loot (approved|rejected)|Conversion (requested|cancelled|approved|rejected|settings saved)|Logs? deleted|Stock moved|Handle changed|Add to Vault delivery sent|Mission (taken|left|deleted|limit saved)|Rotation saved|aUEC marked|AKP transfers (on|off))/.test(text);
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
  // Lazy: an image far below the screen is only downloaded when the page scrolls near it, so the lists and the data
  // of the page are not slowed down by pictures nobody sees yet. It fades in once it has arrived.
  img.loading = 'lazy';
  img.decoding = 'async';
  img.classList.add('img-fade');
  img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
  img.onerror = () => { img.remove(); if (onError) onError(); };
  img.src = src;
  if (img.complete && img.naturalWidth) img.classList.add('loaded'); // already in the browser cache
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
  showDetail();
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
          message.textContent = 'Request sent. Follow it in My movements.';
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
// The floating detail window (listings, missions, movements, results): its accessible name is its first heading.
function showDetail() {
  const heading = $('detail-body').querySelector('h2, h3');
  $('detail').setAttribute('aria-label', heading ? heading.textContent.trim().slice(0, 120) : 'Details');
  $('detail').showModal();
}
// A request opened from My movements shows its buttons inside the floating detail window.
let detailRequest = false;
// Admin > Open requests: the requests the Org has to answer (needs the right to answer them).
async function renderReceived(code) {
  const id = renderId;
  const box = $('received-list');
  box.replaceChildren(loadingNode());
  try {
    const data = await api.getMyRequests(code);
    if (id !== renderId || code !== state.code) return;
    const list = data.received || [];
    box.replaceChildren(list.length ? dtTable(RECEIVED_COLS, list.map(receivedRow)) : el('p', 'Nothing waiting for an answer.', 'muted'));
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
// Admin > Open requests > Waiting for an answer: one row per request; "Open" shows the full card (price, buttons)
// in the floating detail window, which closes by itself when the request changes.
const RECEIVED_COLS = [{ label: 'Request' }, { label: 'Status' }, { label: 'Price' }, { label: 'Buyer' }, { label: 'Created' },
  { sr: 'Actions', cls: 'dt-end' }];
function receivedRow(r) {
  const kinds = { item: 'Shop item', service: 'Shop service', custom: 'Custom service' };
  const price = r.amount === null ? 'No price yet' : formatNumber(r.amount) + ' ' + currencyName(r.currency);
  const open = el('button', r.actions && r.actions.length ? 'Open' : 'View', r.actions && r.actions.includes('quote') && r.status === 'quote' ? 'primary' : '');
  open.onclick = () => openMovement(requestCard(r), true);
  return dtRow([dtCell(dtTwo(r.title, kinds[r.post_type] || ''), 'dt-main', r.details || r.title),
    dtCell(el('span', STATUS_NAMES[r.status] || r.status, 'status-' + r.status)), dtCell(price, 'dt-nowrap'),
    dtCell(r.counterpart || '—'), dtCell(dtDate(r.created_at), 'dt-nowrap'), dtCell(dtButtons(open), 'dt-end')]);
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
  box.replaceChildren(loadingNode());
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
  admin_missions: 'admin', admin_images: 'admin', admin_inventory: 'admin', admin_items: 'admin', admin_requests: 'admin', admin_log: 'admin', admin_database: 'admin',
  admin_members: 'admin', admin_logs: 'admin', admin_deliveries: 'admin', admin_auec: 'admin',
};
const TITLES = { market: 'AKP Shop', admin: 'Admin' };
const ADMIN_TABS = ['admin_akp', 'admin_listings', 'admin_events', 'admin_missions', 'admin_images',
  'admin_inventory', 'admin_items', 'admin_requests', 'admin_log', 'admin_database', 'admin_members', 'admin_logs',
  'admin_deliveries', 'admin_auec'];
// Tabs of older versions (and of notifications) now live somewhere else.
const LEGACY_TABS = { offers: 'wikelo', inventory: 'wikelo', sell: 'wikelo', wallet: 'wikelo', requests: 'wikelo', logs: 'admin_logs' };
// "Custom service" stays switched off until further notice (its code is kept).
const CUSTOM_SERVICE_ENABLED = false;
// The order of this list is the order of the AzKz Vault tabs (Ores / Gems last, admins only) and of the Item list selector.
const GROUP_NAMES = { wikelo: 'Wikelo Items', crafted: 'Crafted Items', operation: 'Operation Assets', ores_gems: 'Ores / Gems' };
// ---------- Admin > Database ----------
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
const bytes = n => { n=Number(n||0); const u=['B','KB','MB','GB']; let i=0; while(n>=1024&&i<u.length-1){n/=1024;i++;} return n.toLocaleString('en-US',{maximumFractionDigits:i?1:0})+' '+u[i]; };
const issueDefs = [
  ['negative_akp','Negative AKP','negative_akp'],['wallet_mismatches','Wallet mismatches','wallet_mismatches'],
  ['vault_attention','Vault to check','vault_attention'],['disabled_with_stock','Disabled with stock','disabled_with_stock'],
  ['items_without_price','Items without price','items_without_price'],['old_party_loot','Party loot > 7 days','old_party_loot'],
  ['pending_cleanups','Pending cleanups','pending_cleanups']];
function dbMetric(label,value,detail,level,key){ const n=el(key?'button':'div',undefined,'db-metric db-'+level); if(key)n.type='button'; n.append(el('span',label,'muted'),el('strong',String(value)),el('span',detail||'', 'muted')); if(key)n.onclick=()=>loadMaintenanceIssue(key,label); return n; }
function issueText(x){ return Object.entries(x).filter(([,v])=>v!==null&&v!==undefined).map(([k,v])=>`${k.replaceAll('_',' ')}: ${Array.isArray(v)?v.join(', '):v}`).join(' · '); }
function drawMaintenance(){
  if(!maintenanceHealth){ dbList.replaceChildren(loadingNode()); return; }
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
async function runMaintenance(){ const code=state.code; dbList.replaceChildren(el('p','Running checks…','muted')); try{ const [h,t,p]=await Promise.all([rpc(code,'admin_database_health'),rpc(code,'admin_database_tables'),rpc(code,'admin_old_notifications_preview')]); if(code!==state.code)return; maintenanceHealth=h;maintenanceTables=Array.isArray(t)?t:[];notificationPreview=p;maintenanceIssue=null;drawMaintenance(); }catch(err){ if(code===state.code)dbList.replaceChildren(el('p',/could not find the function|not found/i.test(err.message)?'Run azkz_install.sql in Supabase first.':'Could not load: '+err.message)); } }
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
    refreshUserSoon();
    // The vault totals carry the quality each item asks for, so a reviewer can check it on every line.
    renderReviewTable();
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
  if (!list.children.length) list.replaceChildren(loadingNode());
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
// ---------- Convert AKP to aUEC, in the wallet ----------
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
// ---------- Org vault: one total per item, with who holds it and where ----------
// rpc() is the Supabase helper defined in the Session section at the top of this file.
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
  const options = holderOptions.map(o => new Option(o.handle + (o.id === portalSettings.org_id ? ' (Org account)' : o.is_me ? ' (you)' : ''), o.id));
  if (selected && !holderOptions.some(o => o.id === selected)) {
    const name = keptHolder && keptHolder.id === selected ? keptHolder.name : 'Current holder';
    options.push(new Option(name + ' (no longer an admin)', selected));
  }
  holderSelect.replaceChildren(new Option(holderOptions.length ? 'Choose who holds it' : 'Loading…', ''), ...options);
  holderSelect.value = selected || '';
}
const defaultHolder = () => (holderOptions.find(o => o.is_me) || {}).id || '';
let holderOptionsAt = 0; // when holderOptions was loaded (they change only when an admin joins, leaves or changes handle)
async function loadHolderOptions(code) {
  try {
    const list = await rpc(code, 'inventory_holder_options');
    if (code !== state.code) return;
    holderOptions = list;
    holderOptionsAt = Date.now();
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
const catalogOpen = new Set(); // categories opened in Admin > Item list (they start closed)
const catalogShut = new Set(); // categories closed by hand while a search or a filter is active (they start open)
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
const vaultCollapse = el('button', 'Collapse all');
vaultExpand.type = vaultCollapse.type = 'button';
const vaultSummary = el('p', '', 'vault-sum');
// "1 column / 2 columns" for the grouped admin lists (Inventory and Item list), remembered in this browser.
// Two columns put two groups side by side; a group that is alone on its row always takes the whole width.
let listCols = 1;
try { if (localStorage.getItem('portal_list_cols') === '2') listCols = 2; } catch (e) { /* ignore */ }
const LIST_COL_BOXES = ['admin-inventory-list', 'admin-catalog-list'];
const listColControls = [];
function drawListCols() {
  LIST_COL_BOXES.forEach(id => { const box = $(id); if (box) box.classList.toggle('cols-2', listCols === 2); });
  listColControls.forEach(seg => seg.querySelectorAll('button').forEach(b =>
    b.setAttribute('aria-pressed', String(Number(b.dataset.cols) === listCols))));
}
function listColControl() {
  const seg = el('div', undefined, 'col-seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Columns');
  [[1, '1 column'], [2, '2 columns']].forEach(([n, text]) => {
    const b = el('button', text);
    b.type = 'button';
    b.dataset.cols = String(n);
    b.onclick = () => {
      listCols = n;
      try { localStorage.setItem('portal_list_cols', String(n)); } catch (e) { /* ignore */ }
      drawListCols();
    };
    seg.append(b);
  });
  listColControls.push(seg);
  return seg;
}
(() => {
  // A filter that looks like the other buttons; it is still a real checkbox (keyboard and screen readers).
  const check = el('label', undefined, 'check vatt');
  check.append(vaultAttention, el('span', 'Needs attention'));
  const bar = el('div', undefined, 'vault-tools');
  bar.append(vaultSearch, vaultHolderFilter, vaultPlaceFilter, check, vaultExpand, vaultCollapse, listColControl());
  $('admin-inventory-list').before(vaultSummary, bar);
  drawListCols();
})();
const showVaultSoon = debounce(() => { vaultClosed.clear(); showVault(); }, 150);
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
  holder.append(el('span', vaultHolderText(r), !r.holder_id || !r.holder_ok ? 'vwarn' : 'vhold'));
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
  const move = el('button', 'Move…');
  move.type = 'button';
  move.setAttribute('aria-label', `Move ${r.item_name} from ${vaultHolderText(r)}, ${placeText}`);
  move.disabled = !(Number(r.stock) > 0);
  move.onclick = () => openMove(r);
  const acts = el('div', undefined, 'vrow-acts');
  acts.append(move, edit);
  row.append(holder, place, stock, cost, notes, acts);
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
    // The rows of a closed group are only built when it is opened (a big vault draws much faster).
    const fillRows = () => {
      if (list.childElementCount) return;
      list.append(listHeader(['Held by', 'Location', 'Stock', 'Unit cost', 'Notes', ''], [2, 3]),
        ...rows.slice().sort((a, b) => Number(b.stock) - Number(a.stock)).map(vaultRowNode));
    };
    if (isOpen) fillRows();
    const group = vaultGroup(first.item_name,
      `${first.category || ''} · ${plural(new Set(all.map(r => r.holder_id || '')).size, 'holder', 'holders')} · ` +
      plural(new Set(all.map(vaultPlace)).size, 'location', 'locations'),
      amount(total) + (first.unit ? ' ' + first.unit : ''),
      filtering && rows.length !== all.length ? `${rows.length} of ${all.length} rows` : '',
      warn ? warn + ' to check' : '', isOpen, () => {
        // Only this group opens or closes (it animates); the rest of the list is not drawn again.
        const filteringNow = vaultFiltering();
        const set = filteringNow ? vaultClosed : vaultOpen;
        if (set.has(key)) set.delete(key); else set.add(key);
        const nowOpen = filteringNow ? !vaultClosed.has(key) : vaultOpen.has(key);
        if (nowOpen) fillRows();
        toggleGroup(group, nowOpen);
        drawVaultFold();
      }, list);
    groups.push(group);
  });
  box.replaceChildren(...(groups.length ? groups
    : [el('p', vaultRows.length ? 'No rows match the search or filters.' : 'Nothing here yet', 'muted')]));
  const holderCount = new Set(vaultRows.map(r => r.holder_id || '')).size;
  vaultSummary.textContent = filtering
    ? `${groups.length} of ${plural(items.size, 'item', 'items')}`
    : `${plural(items.size, 'item', 'items')} · ${plural(holderCount, 'holder', 'holders')}`;
  const keys = [...items.keys()];
  const openCount = filtering ? keys.filter(k => !vaultClosed.has(k)).length : keys.filter(k => vaultOpen.has(k)).length;
  vaultExpand.disabled = !keys.length || openCount === keys.length;
  vaultCollapse.disabled = !keys.length || openCount === 0;
  void shown;
}
async function renderVaultAdmin(code) {
  const id = ++renderId;
  const box = $('admin-inventory-list');
  if (!vaultRows.length) box.replaceChildren(loadingNode());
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
  input.addEventListener('input', () => { if (input === vaultSearch) showVaultSoon(); else { vaultClosed.clear(); showVault(); } });
  input.addEventListener('change', () => { vaultClosed.clear(); showVault(); });
});
// Expand all / Collapse all: each is off when it has nothing to do (counted on the groups on screen).
function drawVaultFold() {
  const all = $('admin-inventory-list').querySelectorAll(':scope > .vgrp').length;
  const open = $('admin-inventory-list').querySelectorAll(':scope > .vgrp.open').length;
  vaultExpand.disabled = !all || open === all;
  vaultCollapse.disabled = !all || open === 0;
}
const vaultKeys = () => [...new Set(vaultRows.map(r => String(r.catalog_item_id || r.item_name)))];
vaultExpand.onclick = () => {
  if (vaultFiltering()) vaultClosed.clear(); else vaultKeys().forEach(k => vaultOpen.add(k));
  showVault();
};
vaultCollapse.onclick = () => {
  if (vaultFiltering()) vaultKeys().forEach(k => vaultClosed.add(k)); else vaultOpen.clear();
  showVault();
};
// ---------- Move part of a vault row to another holder / location (needs patch 12) ----------
const moveDialog = el('dialog');
moveDialog.id = 'move-dialog';
moveDialog.setAttribute('aria-labelledby', 'move-title');
moveDialog.innerHTML = '<div class="dlg-head"><h3 id="move-title">Move stock</h3><button type="button" id="move-close" aria-label="Close">✕</button></div>' +
  '<p id="move-from" class="muted"></p>' +
  '<form id="move-form"><div class="field-row">' +
  '<label>To <select name="to" required></select></label>' +
  '<label>Location <input name="location" maxlength="100" placeholder="Same location"></label></div>' +
  '<div class="move-qty"><label>Quantity <input name="quantity" type="number" min="0.01" step="0.01" inputmode="decimal" required></label>' +
  '<button type="button" id="move-all">All</button></div>' +
  '<p id="move-left" class="muted" aria-live="polite"></p>' +
  '<label>Note (optional) <input name="note" maxlength="300" placeholder="For example: for the Idris build"></label>' +
  '<p id="move-msg" class="muted" role="status" aria-live="polite"></p>' +
  '<div class="dialog-actions"><button type="button" id="move-cancel">Cancel</button><button type="submit" class="primary">Move</button></div></form>';
document.body.append(moveDialog);
let moveRow = null;
let moveRef = null; // reused while the same move is retried, so it is never applied twice
const moveForm = () => $('move-form');
const moveQty = text => (/^[0-9]{1,9}(\.[0-9]{1,2})?$/.test(String(text).trim()) ? Number(text) : null);
function drawMoveLeft() {
  if (!moveRow) return;
  const q = moveQty(moveForm().elements.quantity.value);
  const have = Number(moveRow.stock);
  $('move-left').textContent = q === null || q <= 0 ? 'Enter a quantity greater than 0, with up to 2 decimals.'
    : q > have ? `This row holds only ${amount(have)} ${moveRow.unit || ''}.`
      : `Leaves ${amount(have - q)} ${moveRow.unit || ''} in this row` + (q === have ? ' (the row is removed).' : '.');
  $('move-left').className = q === null || q <= 0 || q > have ? 'vwarn' : 'muted';
}
async function openMove(r) {
  moveRow = r;
  moveRef = null;
  const f = moveForm();
  f.reset();
  $('move-msg').textContent = '';
  $('move-title').textContent = 'Move ' + r.item_name;
  $('move-from').textContent = `From ${vaultHolderText(r)} · ${vaultPlace(r)} · ${amount(r.stock)} ${r.unit || ''} in this row`;
  $('move-all').textContent = `All (${amount(r.stock)})`;
  const code = state.code;
  await Promise.all([holderOptions.length ? null : loadHolderOptions(code), loadPortalSettings(code)]);
  if (code !== state.code) return;
  const to = f.elements.to;
  to.replaceChildren(...holderOptions.map(o => new Option(o.handle +
    (o.id === portalSettings.org_id ? ' (Org account)' : o.is_me ? ' (you)' : ''), o.id)));
  // AzKz first, unless the stock is already there.
  to.value = portalSettings.org_id && portalSettings.org_id !== r.holder_id && holderOptions.some(o => o.id === portalSettings.org_id)
    ? portalSettings.org_id : (holderOptions.find(o => o.id !== r.holder_id) || holderOptions[0] || {}).id || '';
  f.elements.location.placeholder = 'Same location: ' + vaultPlace(r);
  drawMoveLeft();
  moveDialog.showModal();
  f.elements.quantity.focus();
}
moveDialog.addEventListener('click', e => {
  if (e.target.id === 'move-close' || e.target.closest('#move-close') || e.target.id === 'move-cancel') moveDialog.close();
  if (e.target.id === 'move-all' && moveRow) { moveForm().elements.quantity.value = String(Number(moveRow.stock)); drawMoveLeft(); }
});
moveDialog.addEventListener('input', drawMoveLeft);
moveDialog.addEventListener('submit', async e => {
  e.preventDefault();
  if (!moveRow) return;
  const f = moveForm().elements;
  const q = moveQty(f.quantity.value);
  const say = text => { $('move-msg').textContent = text; };
  if (q === null || q <= 0) { say('Enter a quantity greater than 0, with up to 2 decimals.'); f.quantity.focus(); return; }
  if (q > Number(moveRow.stock)) { say(`This row holds only ${amount(moveRow.stock)}.`); return; }
  if (!f.to.value) { say('Choose who receives it.'); return; }
  const place = f.location.value.trim();
  if (f.to.value === moveRow.holder_id && (!place || place.toLowerCase() === String(moveRow.location || '').trim().toLowerCase())) {
    say('Choose another holder or another location.'); return;
  }
  const toName = (holderOptions.find(o => o.id === f.to.value) || {}).handle || 'the new holder';
  const key = JSON.stringify([moveRow.id, f.to.value, place, f.quantity.value.trim(), f.note.value.trim()]);
  if (!moveRef || moveRef.key !== key) moveRef = { key, id: crypto.randomUUID() };
  const button = moveDialog.querySelector('[type=submit]');
  button.disabled = true;
  say('Moving…');
  const code = state.code;
  try {
    const result = await rpc(code, 'move_inventory', { p_client_id: moveRef.id, p_row_id: moveRow.id, p_to_holder: f.to.value,
      p_location: place, p_quantity: f.quantity.value.trim(), p_note: f.note.value });
    if (code !== state.code) return;
    moveRef = null;
    moveDialog.close();
    vaultOpen.add(String(moveRow.catalog_item_id || moveRow.item_name));
    $('status').textContent = result && result.repeated ? 'Stock moved already: it was not moved twice.'
      : `Stock moved: ${amount(q)} ${moveRow.unit || ''} of ${moveRow.item_name} to ${toName}.`;
    render();
  } catch (err) {
    if (code === state.code) say(missingFn(err) ? PATCH12 : 'Not moved: ' + err.message);
  } finally {
    button.disabled = false;
  }
});
// ---------- Vault cleanup ----------
// Delete one row from the edit form, or clean up several items after a game patch.
// Small cleanups (1 item, up to 5 vault rows) run at once; bigger ones wait for a second admin.
const CLEANUP_SMALL_ROWS = 5;
let cleanupList = null; // null: not loaded or not installed
let cleanupError = '';
const cleanupSelected = new Set();
let cleanupReference = null; // reused while the same cleanup is retried, so it is not sent twice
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
      ? 'Run azkz_install.sql in Supabase to use the cleanup.' : 'Could not load: ' + err.message;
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
    catalogLoadedAt = 0;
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
    $('status').textContent = 'Vault row deleted.';
    render();
  } catch (err) {
    if (code === state.code) $('status').textContent = /could not find the function/i.test(err.message)
      ? 'Run azkz_install.sql in Supabase to delete rows.' : 'Not deleted: ' + err.message;
  } finally {
    deleteRowButton.disabled = false;
  }
};
// ---------- AKP Shop: Buy from Org cards, and the AzKz Vault page ----------
let vaultTotals = []; // totals of the vault with image and group, as members see them (no holder, no location)
const groupsMissing = list => list.length > 0 && list.every(x => x.vault_group === undefined);
const STEP19 = 'AzKz Vault needs azkz_install.sql in Supabase.';
async function fetchVault(code) {
  const [list, offer] = await Promise.all([rpc(code, 'vault_totals'), fetchVaultOffer(code)]);
  if (code !== state.code) return [];
  if (groupsMissing(list)) throw new Error(STEP19);
  // An item the Org is not buying can only be added while it is part of a mission running now (a restock alone is not
  // enough). Without patch 24 nothing changes.
  if (offer) list.forEach(x => {
    const o = offer.get(String(x.id));
    if (x.sellable && o && !o.buying && !o.in_mission) x.sellable = false;
  });
  vaultTotals = list;
  return list;
}
// What the Org takes (patch 24): id -> { buying, in_mission }. null when the patch is not installed. Kept for 30 seconds.
let vaultOffer = { code: null, at: 0, map: null, missing: false };
async function fetchVaultOffer(code) {
  if (vaultOffer.missing && vaultOffer.code === code) return null;
  if (vaultOffer.code === code && vaultOffer.map && Date.now() - vaultOffer.at < 30000) return vaultOffer.map;
  try {
    const rows = await rpc(code, 'vault_offer');
    const map = new Map((Array.isArray(rows) ? rows : []).map(r => [String(r.id), { buying: !!r.buying, in_mission: !!r.in_mission }]));
    vaultOffer = { code, at: Date.now(), map, missing: false };
    return map;
  } catch (err) {
    vaultOffer = { code, at: Date.now(), map: null, missing: missingFn(err) };
    return null;
  }
}
// Restock missions of the AzKz Vault (needs patch_09_restock_in_vault.sql): an item with a minimum stock. They never
// disappear: when the minimum is reached the priority drops to P3 and the counter keeps going up.
let vaultRestock = new Map(); // item id -> { min_stock, stock, price, priority_level, state: out | low | met }
let restockInVault = false; // false when the patch is not installed: the Vault then shows plain rows, as before
async function fetchVaultRestock(code) {
  try {
    const list = await rpc(code, 'vault_restock');
    if (code !== state.code) return;
    vaultRestock = new Map((Array.isArray(list) ? list : []).map(x => [String(x.id), x]));
    restockInVault = true;
  } catch (err) {
    vaultRestock = new Map();
    restockInVault = false;
  }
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
  // buy-card: in the card view only the name and "Buy from Org" show; the rest opens on hover / focus (styles.css).
  node.classList.add('listing', 'clickable', 'buy-card');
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
const vaultView = { group: 'wikelo', filters: {} };
const vaultFilter = group => (vaultView.filters[group] = vaultView.filters[group] || { q: '', type: '', buying: false, sort: 'priority' });
async function renderVault() {
  const code = state.code;
  const id = ++renderId;
  $('vault-items').replaceChildren(loadingNode());
  try {
    await Promise.all([fetchVault(code), fetchVaultRestock(code)]);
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
  $('vault-sort').value = f.sort === 'az' ? 'az' : 'priority';
  const forSale = group !== 'ores_gems';
  $('vault-buying-label').hidden = !forSale;
  const term = f.q.trim().toLowerCase();
  const shown = rows.filter(x => (!f.type || x.category === f.type) && (!f.buying || x.sellable) &&
    (!term || `${x.item_name} ${x.category}`.toLowerCase().includes(term)));
  $('vault-count').textContent = shown.length === rows.length ? plural(rows.length, 'item', 'items')
    : `${shown.length} of ${plural(rows.length, 'item', 'items')}`;
  // The order never depends on the stock, so a card does not jump when you add to the vault or reach the minimum.
  //   "By priority": the items with a minimum stock (restock missions) first, by the priority they have in Item list
  //   (P1 first), then A-Z. patch_10 sends that priority (item_level); without it the level shown on the badge is used.
  //   "A-Z": every item by name.
  // Without patch 09 the Vault keeps its plain rows, in the order the server sends them.
  const restockOf = x => (restockInVault && x.vault_group !== 'ores_gems' ? vaultRestock.get(String(x.id)) : null) || null;
  const byName = (a, b) => a.item_name.localeCompare(b.item_name);
  const az = f.sort === 'az';
  const ordered = !restockInVault ? (az ? [...shown].sort(byName) : shown) : shown.map(x => ({ x, r: restockOf(x) }))
    .sort(az ? (a, b) => byName(a.x, b.x)
      : (a, b) => (!!b.r - !!a.r) || (a.r && b.r ? restockLevel(a.r) - restockLevel(b.r) : 0) || byName(a.x, b.x));
  $('vault-items').replaceChildren(...(ordered.length
    ? ordered.map(o => (restockInVault ? vaultCard(o.x, o.r) : vaultItemRow(o)))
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
    el('small', vaultPriceText(x), 'muted'));
  const side = el('div', undefined, 'vitem-side');
  const stock = Number(x.stock);
  side.append(el('strong', stock > 0 ? qtyText(stock, x.unit) : 'None in the vault', stock > 0 ? 'akp' : 'muted'));
  row.append(thumb(x), info, side);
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
// The "Add to Vault" button of a card (on its right). The whole card opens it too, as before.
function vaultAddButton(row, x) {
  if (!(x.sellable && x.vault_group !== 'ores_gems')) return null;
  const open = () => openTrade('sell', x.id);
  const button = el('button', 'Add to Vault', 'primary vadd');
  button.type = 'button';
  button.setAttribute('aria-label', `Add ${x.item_name} to the vault`);
  button.onclick = e => { e.stopPropagation(); open(); };
  row.classList.add('vitem-pick');
  row.addEventListener('click', e => { if (!e.target.closest('button')) open(); });
  return button;
}
// A card of the AzKz Vault: item, priority (P1 gold .. P3 cyan), the counter and the Add to Vault button on the right.
//   with a minimum stock (r): "stock / minimum"; below the minimum the bar fills up, once it is reached it stays full
//   and the counter keeps going up. Without a minimum: "stock / 0" and a full bar.
// Priority of a restock item: the one set by hand in Item list. Nothing raises or lowers it by itself.
const restockLevel = r => prioNumber(r.item_level != null ? r.item_level : r.priority_level);
function vaultCard(x, r) {
  const stock = Number(r ? r.stock : x.stock);
  const min = r ? Number(r.min_stock) : 0;
  const level = r ? restockLevel(r) : 0;
  const met = !r || stock >= min;
  const row = el('article', undefined, 'vitem vcard' + (r ? ` prio-${level}` : ' nomin') + (r && met ? ' met' : ''));
  const head = el('div', undefined, 'vr-head');
  const name = el('strong', x.item_name);
  name.title = x.item_name;
  head.append(name);
  if (r) head.append(prioChip(level));
  const quality = qualityText(x.quality_min);
  if (quality) head.append(el('span', quality, 'qchip'));
  const counter = `${amount(stock)} / ${amount(min)} ${x.unit}`;
  // The counter is drawn twice: a block right before the Add to Vault button (default) and a line next to the bar.
  // The CSS shows one of them (<body class="vq-inline"> switches to the line next to the bar).
  const qty = el('div', undefined, 'vqty');
  qty.append(el('strong', amount(stock)), el('small', `/ ${amount(min)} ${x.unit}`));
  const goal = el('div', undefined, 'goal' + (r && met ? ' done' : ''));
  const bar = el('progress');
  bar.max = r ? min : 1;
  bar.value = r ? Math.min(stock, min) : (stock > 0 ? 1 : 0);
  bar.setAttribute('aria-label', `${x.item_name}: ${counter}`);
  goal.append(el('span', counter, 'vcount'), bar);
  const info = el('div', undefined, 'vitem-info');
  const price = el('span', vaultPriceText(x), 'vprice');
  info.append(head, price, goal);
  if (r) {
    const note = stock <= 0 ? 'The vault is out of stock' : met ? 'Minimum met' : `Missing ${amount(min - stock)} ${x.unit}`;
    info.append(el('small', note, stock <= 0 ? 'vwarn' : 'muted'));
  }
  // Order: picture, details, quantity, Add to Vault (the quantity sits right next to the button).
  row.append(thumb(x), info, qty);
  const add = vaultAddButton(row, x);
  if (add) row.append(add); else row.classList.add('noadd');
  return row;
}
const drawVaultSoon = debounce(() => { drawVault(); $('vault-q').focus(); }, 150);
$('vault-q').addEventListener('input', () => { vaultFilter(vaultView.group).q = $('vault-q').value; drawVaultSoon(); });
$('vault-type').addEventListener('change', () => { vaultFilter(vaultView.group).type = $('vault-type').value; drawVault(); });
$('vault-sort').addEventListener('change', () => { vaultFilter(vaultView.group).sort = $('vault-sort').value; drawVault(); });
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
  inventory_delete: 'Vault row deleted', inventory_move: 'Vault: stock moved', member_handle: 'Member handle changed', inventory_cleanup: 'Vault cleanup done',
  inventory_cleanup_request: 'Vault cleanup requested', inventory_cleanup_reject: 'Vault cleanup rejected',
  inventory_cleanup_cancel: 'Vault cleanup cancelled', maintenance_notifications: 'Old notifications cleaned',
  catalog_group: 'Item list: vault group changed', catalog_min_stock: 'Item list: minimum stock changed',
    catalog_quality: 'Item list: quality changed', catalog_import: 'Item list: imported from a spreadsheet',
  trade_review: 'Add to Vault / Buy order reviewed', party_loot_approve: 'Party loot approved', party_loot_reject: 'Party loot rejected',
  catalog_add: 'Item list: item added', catalog_edit: 'Item list: item edited',
  request_cancel: 'Request cancelled', catalog_priority: 'Item list: priority changed',
  event_add: 'Event added', event_edit: 'Event edited',
  mission_add: 'Mission added', mission_edit: 'Mission edited', mission_delete: 'Mission deleted',
  mission_cooldown: 'Mission cooldown changed', mission_set: 'Mission rotation set changed',
  mission_rules: 'Mission limit changed', mission_rotation: 'Mission rotation changed',
  akp_grant: 'AKP given or removed', listing_add: 'Shop Service added', listing_remove: 'Shop Service removed', listing_edit: 'Shop Service edited',
  image_add: 'Image uploaded', manual_login: 'Manual sign-in used',
  conversion_settings: 'AKP to aUEC: settings changed', conversion_approve: 'AKP to aUEC: conversion approved',
  conversion_reject: 'AKP to aUEC: conversion rejected',
  mission_settings: 'Mission: type / reward changed', mission_completed: 'Mission completed and paid',
  auec_paid: 'aUEC marked as paid', feature_switch: 'Wallet option changed',
  catalog_delete: 'Item list: item deleted', game_link: 'Game link added', game_unlink: 'Game link removed',
  purchase_source: 'Purchase: stock source chosen',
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
  box.replaceChildren(loadingNode());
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
  box.replaceChildren(loadingNode());
  try {
    const entries = await api.getAdminLog(code);
    if (id !== renderId) return;
    box.replaceChildren(logTable(entries));
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
// ----- Item list -----
// aUEC price of each item. Kept apart from the item, which still saves as before.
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
// Vault group of each item: where it shows in AzKz Vault and the Add to Vault window.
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
// Minimum stock of each item. Below it a "Restock" mission exists by itself.
const catalogMin = new Map(); // item id -> { min_stock, stock, state }
let minReady = false;
const minInput = el('input');
Object.assign(minInput, { name: 'min_stock', type: 'number', min: '0.01', max: '1000000', step: '0.01', placeholder: 'Optional' });
const minHint = el('small', '', 'muted');
(() => {
  const label = el('label', 'Minimum stock in the vault ');
  label.append(minInput, minHint);
  groupSelect.closest('label').after(label,
    el('p', 'Shows the item as a Restock mission in the AzKz Vault. Needs a price.', 'muted'));
})();
function showMinHint(id) {
  const m = id && catalogMin.get(String(id));
  minHint.textContent = m ? `In the vault now: ${amount(m.stock)}` + (m.state === 'ok' ? ' (the minimum is met)' : m.state === 'paused' ? ' (paused: disabled or no price)' : '') : '';
}
// Quality of each item: the minimum; the maximum is always 1000.
const catalogQuality = new Map(); // item id -> minimum quality
let qualityReady = false;
const qualityInput = el('input');
Object.assign(qualityInput, { name: 'quality_min', type: 'number', min: '1', max: String(QUALITY_MAX), step: '1', placeholder: 'Optional' });
(() => {
  const label = el('label', 'Quality (minimum) ');
  label.append(qualityInput);
  minInput.closest('label').after(label,
    el('p', `Members see it as 700-${QUALITY_MAX}Q. Leave empty if it has none.`, 'muted'));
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
// "Delete this item" in the Item list form, shown while an existing item is being edited.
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
    deleteItemUses.textContent = missing ? 'Run azkz_install.sql in Supabase to delete items.' : 'Could not check what uses this item: ' + err.message;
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
    const gone = [r.shop_listings && countText(r.shop_listings, 'shop service', 'shop service'),
      r.mission_lines && countText(r.mission_lines, 'mission line', 'mission lines'),
      r.missions_deleted && countText(r.missions_deleted, 'empty mission', 'empty missions'),
      r.vault_rows && countText(r.vault_rows, 'vault row', 'vault rows')].filter(Boolean);
    $('status').textContent = `Item deleted: ${name}` + (gone.length ? ` (and ${gone.join(', ')}).` : '.');
    renderAdmin();
  } catch (err) {
    if (code === state.code) {
      $('status').textContent = /could not find the function/i.test(err.message)
        ? 'Run azkz_install.sql in Supabase to delete items.' : 'Not deleted: ' + err.message;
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
    await refreshCatalogRows(code);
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
    catalogLevels.set(String(entry.id), Number(level));
    await refreshCatalogRows(code);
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
    await refreshCatalogRows(code);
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
    const key = 'cat:' + category;
    // The rows of a closed category are only built when it is opened.
    const fillRows = () => {
      if (!list.childElementCount) list.append(listHeader(['Item', 'Price', 'Status', ''], [1]), ...items.map(catalogRow));
    };
    const isOpen = filtering ? !catalogShut.has(key) : catalogOpen.has(key);
    if (isOpen) fillRows();
    const group = vaultGroup(category, `${plural(all.length, 'item', 'items')} · ${buying} buying`, '',
      filtering && items.length !== all.length ? `${items.length} of ${all.length} shown` : '',
      noPrice ? noPrice + ' without price' : '', isOpen, () => {
        const set = filtering ? catalogShut : catalogOpen;
        if (set.has(key)) set.delete(key); else set.add(key);
        const nowOpen = filtering ? !catalogShut.has(key) : catalogOpen.has(key);
        if (nowOpen) fillRows();
        toggleGroup(group, nowOpen);
        drawCatalogFold();
      }, list);
    return group;
  }));
  drawCatalogFold();
}
// ---------- Import items from a spreadsheet ----------
// The rules of the import, folded under "How it works".
function importHelp() {
  const more = el('details', undefined, 'import-help');
  more.append(el('summary', 'How it works'),
    el('p', 'Columns: Name, Category, Unit, AKP price, Quality, Group. Only Name is required; a new item also needs a Category. ' +
      'Items are matched by name: new names are added, existing ones updated. Empty cells change nothing and nothing is deleted.', 'muted'),
    el('p', `Quality: 700-${QUALITY_MAX}Q or 700. Group: Operation Assets, Wikelo Items, Crafted Items or Ores / Gems ` +
      `(without one: Crafted Items if it has a quality, otherwise Wikelo Items). Up to ${IMPORT_MAX_ROWS} items at a time.`, 'muted'));
  return more;
}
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
      else fail(`the group "${group}" is not one of Operation Assets, Wikelo Items, Crafted Items or Ores / Gems.`);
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
    el('p', 'Paste the cells from Excel or Google Sheets (with the header row), or choose a .csv file.', 'muted'),
    importHelp());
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
      ? 'Run azkz_install.sql in Supabase to import items.' : (apply ? 'Not imported: ' : 'Could not check: ') + err.message, 'vwarn'));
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
// Loads the item list for both the inventory selector and the Item list tab.
// The item list in memory is shared by Item list, Inventory (form and Patch cleanup), the mission form and Images.
// Asked again when it is older than a minute (force: always), and once for everybody who asks at the same time.
let catalogLoadedAt = 0;
let catalogLoading = null;
const CATALOG_FRESH = 60000;
async function loadAdminCatalog(code, force) {
  if (!force && adminCatalog.length && Date.now() - catalogLoadedAt < CATALOG_FRESH) return adminCatalog;
  if (!catalogLoading) catalogLoading = api.getAdminCatalog(code).finally(() => { catalogLoading = null; });
  const entries = await catalogLoading;
  if (code !== state.code) return null;
  catalogLoadedAt = Date.now();
  adminCatalog = entries;
  $('category-options').replaceChildren(
    ...[...new Set(entries.map(c => c.category))].sort().map(name => new Option(name)));
  fillInventorySelect($('inventory-form').elements.catalog_item_id.value);
  return entries;
}
// What the Item list shows next to each item (aUEC price, group, minimum stock, quality, priority).
let catalogAuxReady = false;
const catalogSig = () => JSON.stringify([adminCatalog, [...catalogAuec], [...catalogGroups], [...catalogMin], [...catalogQuality],
  [...catalogLevels], prioReady]);
// The list is drawn at once from memory (from the second visit), and asked again in the background: it is drawn
// again only if something changed, and never while the admin is using it.
async function renderCatalog(code) {
  const box = $('admin-catalog-list');
  const had = adminCatalog.length && catalogAuxReady;
  if (had) showCatalog(); else if (!box.children.length) box.replaceChildren(loadingNode());
  const before = had ? catalogSig() : null;
  try {
    const prices = Promise.all([loadAuecPrices(code), loadVaultGroups(code), loadRestock(code), loadQualities(code), loadPriorityLevels(code)]);
    if (!await loadAdminCatalog(code, true)) return;
    await prices;
    if (code !== state.code) return;
    catalogAuxReady = true;
    if (!adminCatalog.length) { box.replaceChildren(el('p', 'Nothing here yet', 'muted')); return; }
    if (before && before === catalogSig()) return;
    whenFree(box, () => code === state.code && state.tab === 'admin_items', showCatalog);
  } catch (err) {
    if (code !== state.code) return;
    if (had) $('status').textContent = 'Could not refresh the Item list: ' + err.message;
    else box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
// After Start / Stop buying or a priority change: only the item list is asked again (1 request), not everything.
async function refreshCatalogRows(code) {
  try {
    await loadAdminCatalog(code, true);
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
    return;
  }
  if (code === state.code && state.tab === 'admin_items') showCatalog();
}
const catalogFiltering = () => !!$('catalog-search').value.trim() || $('catalog-filter').value !== 'all';
const catalogKeys = () => [...new Set(adminCatalog.map(c => 'cat:' + (c.category || 'Other')))];
const catalogExpand = el('button', 'Expand all');
const catalogCollapse = el('button', 'Collapse all');
catalogExpand.type = catalogCollapse.type = 'button';
$('catalog-filter').after(catalogExpand, catalogCollapse, listColControl());
drawListCols();
// Opened / closed groups, so the two buttons show only what they can do.
function drawCatalogFold() {
  const keys = catalogKeys();
  const open = catalogFiltering() ? keys.filter(k => !catalogShut.has(k)).length : keys.filter(k => catalogOpen.has(k)).length;
  catalogExpand.disabled = open === keys.length;
  catalogCollapse.disabled = open === 0;
}
catalogExpand.onclick = () => {
  if (catalogFiltering()) catalogShut.clear(); else catalogKeys().forEach(k => catalogOpen.add(k));
  showCatalog();
};
catalogCollapse.onclick = () => {
  if (catalogFiltering()) catalogKeys().forEach(k => catalogShut.add(k)); else catalogOpen.clear();
  showCatalog();
};
$('catalog-search').oninput = debounce(() => { catalogShut.clear(); showCatalog(); }, 150);
$('catalog-filter').onchange = () => { catalogShut.clear(); showCatalog(); };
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
        note = ' The aUEC price was not saved: run azkz_install.sql in Supabase.';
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
        note += ' The vault group was not saved: run azkz_install.sql in Supabase.';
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
        note += ' The minimum stock was not saved: run azkz_install.sql in Supabase.';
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
        note += ' The quality was not saved: run azkz_install.sql in Supabase.';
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
    loadPortalSettings(code).then(() => { if (code === state.code && holderOptions.length) fillHolderSelect(holderSelect.value); });
    renderVaultAdmin(code);
    if (!holderOptions.length || Date.now() - holderOptionsAt > 120000) loadHolderOptions(code);
    loadCleanups(code);
    loadAdminCatalog(code).then(() => showCleanup()).catch(err => {
      if (code === state.code) $('status').textContent = err.message;
    });
  }
  if (state.tab === 'admin_items') renderCatalog(code);
  if (state.tab === 'admin_akp') { renderGrant(code); renderConversionsAdmin(code); }
  if (state.tab === 'admin_listings') fillTable('admin-listings-list', () => api.getAdminPosts(code), LISTING_COLS, adminPostRow, 'No listings in the shop.', 'dt-listings');
  if (state.tab === 'admin_events') {
    fillTable('admin-events-list', () => api.getAdminEvents(code), EVENT_COLS, adminEventRow, 'No events yet.');
    loadEventImages(code);
  }
  if (state.tab === 'admin_missions') {
    renderAdminMissions(code);
    loadMissionItems(code);
    renderRestockBox(code);
  }
  if (state.tab === 'admin_requests') {
    fillTable('admin-requests-list', () => api.getAdminRequests(code), REQUEST_COLS, adminRequestRow, 'No pending or accepted requests.');
    renderReceived(code);
  }
  if (state.tab === 'admin_members') {
    fillTable('members-list', () => api.getAdminMembers(code), MEMBER_COLS, memberRow, 'No members yet.');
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
  box.replaceChildren(loadingNode());
  $('notification-read').hidden = true;
  drawNotificationClear([]);
  try {
    const list = await api.getNotifications(code);
    if (id !== notificationLoad || code !== state.code) return;
    shownNotifications = list;
    box.replaceChildren(...(list.length ? list.map(notificationItem) : [el('p', 'No notifications yet', 'muted')]));
    $('notification-read').hidden = !list.some(n => !n.is_read);
    drawNotificationClear(list);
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
// ----- Clear notifications (needs patch_15_clear_notifications.sql) -----
// It deletes only what is on screen, so a notification that arrived while the panel was open is kept.
function drawNotificationClear(list) {
  const read = list.filter(n => n.is_read).length;
  $('notification-clear-read').hidden = !read;
  $('notification-clear-read').textContent = `Clear read (${read})`;
  // "Clear all" only when there is something unread too: otherwise "Clear read" already does it.
  $('notification-clear-all').hidden = !(list.length && list.length > read);
  $('notification-clear-all').textContent = `Clear all (${list.length})`;
  $('notification-msg').hidden = true;
}
async function clearNotifications(onlyRead) {
  const list = shownNotifications.filter(n => !onlyRead || n.is_read);
  if (!list.length) return;
  const unread = list.filter(n => !n.is_read).length;
  const question = onlyRead
    ? `Clear ${plural(list.length, 'read notification', 'read notifications')}? They are deleted for good.`
    : `Clear ${plural(list.length, 'notification', 'notifications')}` +
      (unread ? `, including ${unread} you have not read` : '') + '? They are deleted for good.';
  if (!await askConfirm(question)) return;
  const buttons = [$('notification-read'), $('notification-clear-read'), $('notification-clear-all')];
  buttons.forEach(b => { b.disabled = true; });
  const code = state.code;
  try {
    const result = await rpc(code, 'clear_notifications', { p_ids: list.map(n => String(n.id)), p_only_read: !!onlyRead });
    if (code !== state.code) return;
    const done = result && result.deleted !== undefined ? Number(result.deleted) : list.length;
    $('status').textContent = `${plural(done, 'notification', 'notifications')} cleared.`;
    await refreshUser();
    await loadNotifications();
  } catch (err) {
    if (code !== state.code) return;
    $('notification-msg').hidden = false;
    $('notification-msg').textContent = /could not find the function/i.test(err.message)
      ? 'Ask an admin to run patch_15_clear_notifications.sql in Supabase.' : 'Not cleared: ' + err.message;
  } finally {
    buttons.forEach(b => { b.disabled = false; });
  }
}
$('notification-clear-read').onclick = () => clearNotifications(true);
$('notification-clear-all').onclick = () => clearNotifications(false);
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
  const make = (key, on, off, onClass) => {
    const button = el('button', m[key] ? on : off, m[key] ? (onClass || 'mark-on') : '');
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
        if (key === 'in_progress') $('status').textContent = next.in_progress ? `Mission taken: ${m.title}.` : `Mission left: ${m.title}.`;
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
      const take = make('in_progress', '✕ Leave mission', '▶ Take mission', 'mark-on leave');
      // In cooldown or at the limit of active missions: the button says why and cannot be used (the server checks it too).
      const lock = missionTakeLock(m);
      if (lock) { take.disabled = true; take.textContent = lock.text; take.title = lock.title; take.classList.add('mq-locked'); }
      bar.append(take);
    }
    bar.append(make('favorite', '★ Favorite', '☆ Add to favorites'));
    return bar;
  }
  bar.append(make('in_progress', '✕ Leave mission', '▶ Take mission', 'mark-on leave'),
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
      running: hasNoDeadline(m) ? 'No deadline' : 'Ends in ' + timeLeft(m.ends_at) + ' · ' + dateText(m.ends_at),
      upcoming: 'Starts ' + dateText(m.starts_at),
      ended: 'Ended ' + dateText(m.ends_at),
      closed: 'Closed',
    }[m.phase];
}
const missionNoteClass = m => (m.priority ? 'status-pending' : m.phase === 'running' && !hasNoDeadline(m) ? 'akp' : 'muted');
// Why a mission is where it is on the page: the same words as the buttons.
const missionTagText = m => [m.in_progress ? '▶ Following' : '',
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
    row.append(el('small', itemPriceText(i) + ` · You delivered ${amount(i.mine)} ${i.unit}`, 'muted'));
  }
  return row;
}
// The buttons of a mission. A restock mission cannot be marked: it offers Add to Vault instead.
function missionAction(m, forMember) {
  if (isRestock(m) && state.user && state.user.is_member) {
    const known = vaultTotals.find(x => String(x.id) === String(m.item_id));
    if (known && !known.sellable) return null; // the Org is not buying it (patch 24)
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
  const catChip = missionCatChip(m);
  if (catChip) head.append(' ', catChip);
  if (m.in_progress) head.append(' ', el('span', '▶ You are following this mission', 'mission-mark'));
  const node = card(...[
    head,
    el('p', missionNote(m), missionNoteClass(m)),
    m.description && !restock ? el('p', m.description, 'description') : null,
    forMember === true ? missionRewardPanel(m) : missionRewardLine(m),
    ...(forMember === true && !restock ? [missionDeliverBlock(m)] : m.items.map(i => goalRow(m, i, forMember))),
    forMember === true ? missionCooldownBlock(m) : null,
    missionAction(m, forMember),
  ].filter(Boolean));
  if (m.in_progress) node.classList.add('tracked');
  if (restock) node.classList.add('restock');
  node.classList.add('prio-' + missionLevel(m));
  if (forMember === true) node.classList.add('mc3-detail', 'cat-' + missionCatKey(m));
  return node;
}
// ---------- Missions: cards of the same size, or one row per mission ----------
// A card shows the title, when it ends, 2 lines of the description and up to 2 items; everything else is in the
// details window. The grid gives every card the height of the tallest one, so they all have the same size.
const MISSION_TILE_ITEMS = 2;
let missionView = 'cards'; // 'cards' | 'list', remembered in this browser
try { if (localStorage.getItem('portal_mission_view') === 'list') missionView = 'list'; } catch (e) { /* ignore */ }
// The full mission in the floating window. Marking it there refreshes the page, which closes the window.
// "Deliver" of a general mission: opens Add to Vault with the items of the mission already chosen. Every approved delivery
// between the start and the end counts for it; there is nothing to take first.
function generalDeliverButton(m) {
  if (!(state.user && state.user.is_member) || isRestock(m) || isIndividual(m) || m.phase !== 'running') return null;
  const ids = (m.items || []).map(i => i.item_id).filter(Boolean);
  if (!ids.length) return null;
  const button = el('button', 'Deliver', 'primary');
  button.type = 'button';
  button.title = 'Add the items of this mission to the vault';
  button.onclick = () => openTrade('sell', null, { itemIds: ids });
  return button;
}
function openMissionDetail(m) {
  const node = missionCard(m, true);
  node.classList.add('mission-detail');
  const deliver = generalDeliverButton(m);
  if (deliver) {
    const bar = node.querySelector('.marks');
    if (bar) bar.prepend(deliver); else node.append(deliver);
  }
  $('detail-body').replaceChildren(node);
  // The first thing focused is the main button of the mission (Deliver / Take mission), not the X.
  const firstAction = node.querySelector('button:not([disabled])');
  if (firstAction) firstAction.autofocus = true;
  detailRequest = true;
  showDetail();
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
// ---------- Missions window: every card has the same blocks, always in the same place ----------
//   1. title, priority, Following / Favorite and when it ends   2. rewards: Items (AKP) and Bonus, two fixed boxes
//   3. the items with their progress   4. the rules as short tags   5. the comment of the admins   6. the buttons
// The list view is a table with the same blocks in a detail row (missionTable).
function missionChips(m) {
  const chips = [];
  if (m.in_progress) chips.push(el('span', '▶ Following', 'mission-mark'));
  if (m.favorite) chips.push(el('span', '★ Favorite', 'mission-mark fav'));
  if (m.rotation_set) chips.push(el('span', 'Set ' + m.rotation_set, 'mission-mark mq-set'));
  const cat = missionCatChip(m);
  if (cat) chips.push(cat);
  return chips;
}
// ---------- Gather / Crafting (patch 24) ----------
// false while the patch is not installed: then no chip, no filter and no field in the form are shown.
let missionCatsReady = false;
const MISSION_CATS = { gather: 'Gather', crafting: 'Crafting' };
async function fetchMissionCats(code) {
  try {
    const rows = await rpc(code, 'mission_categories');
    missionCatsReady = true;
    return new Map((Array.isArray(rows) ? rows : []).map(r => [String(r.id), r.category]));
  } catch (err) {
    missionCatsReady = false;
    return null;
  }
}
// Every mission without a category is Gather.
const withMissionCats = (list, cats) => (cats ? list.map(m => ({ ...m, category: cats.get(String(m.id)) || 'gather' })) : list);
function missionCatChip(m) {
  if (!m || !missionCatsReady || !MISSION_CATS[m.category] || isRestock(m)) return null;
  return el('span', MISSION_CATS[m.category], 'mission-mark mk-cat mk-' + m.category);
}
let missionKind = ''; // the filter of the Missions window: '' (all), 'gather' or 'crafting'
// The secondary text of a mission card lives behind an (i): a tooltip with the mouse, and a tap opens it under the
// item (phones have no mouse). Returns [button, detail line]; the detail line starts hidden.
let missionInfoId = 0;
function missionInfo(label, text) {
  const id = 'mi-det-' + (++missionInfoId);
  const button = el('button', 'i', 'mi-inf');
  button.type = 'button';
  button.title = text;
  button.dataset.noicons = '';
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  const detail = el('p', text, 'mi-det');
  detail.id = id;
  detail.hidden = true;
  button.onclick = e => {
    e.stopPropagation(); // the card itself opens the mission window
    detail.hidden = !detail.hidden;
    button.setAttribute('aria-expanded', String(!detail.hidden));
  };
  return [button, detail];
}
// The two reward boxes. Null when the mission pays nothing that can be shown.
function missionRewardTiles(m) {
  const items = missionItemsAkp(m);
  const itemsAuec = missionItemsAuec(m);
  const akp = Number(m.reward_akp || 0);
  const auec = Number(m.reward_auec || 0);
  if (!items && !itemsAuec && !akp && !auec) return null;
  const individual = isIndividual(m);
  const tile = (label, value, cls, sub) => {
    const t = el('div', undefined, 'mrw-tile');
    const head = el('div', undefined, 'mrw-head');
    head.append(el('small', label));
    const v = el('strong', value, cls);
    t.append(head, v);
    if (sub) {
      const [button, detail] = missionInfo(`${label}: ${value}`, sub);
      head.append(button);
      t.append(detail);
    }
    return t;
  };
  const box = el('div', undefined, 'mrw');
  // The items: their AKP and, for the items that only have an aUEC price, that aUEC as an extra ("300 AKP + 12,000 aUEC").
  if (items || itemsAuec) {
    const text = [items ? formatNumber(items.total) + ' AKP' : '', itemsAuec ? auecText(itemsAuec.total) : ''].filter(Boolean).join(' + ');
    const unpriced = (m.items || []).some(i => !hasPrice(i.price) && !isAuecOnly(i));
    box.append(tile('Items', text, items ? 'akp' : 'gold',
      (individual ? 'Per member' : 'Up to, for every delivery') + (itemsAuec ? ' · the aUEC of the aUEC-only items are paid in game' : '') +
      (unpriced ? ' · items without a price are not counted' : '')));
  } else box.append(tile('Items', '—', 'muted', 'No item has a price'));
  const money = [akp ? formatNumber(akp) + ' AKP' : '', auec ? auecText(auec) : ''].filter(Boolean).join(' + ');
  const when = individual ? (m.repeatable ? 'Each completion' : 'Once, on completion')
    : m.completed_at ? '✓ Paid'
      : m.reward_mode === 'proportional' ? 'A pool, split by the AKP delivered' : 'Each contributor, when every target is reached';
  box.append(money ? tile('Bonus', money, 'gold', when + (auec ? ' · aUEC paid in game' : '')) : tile('Bonus', 'No bonus', 'muted', ''));
  return box;
}
// One item: name, "delivered / target" and its bar. Individual missions show the member's own progress.
// The picture of an item: from the vault totals when they are loaded (they carry the image), else its initials.
function missionItemThumb(i) {
  const v = (typeof vaultTotals !== 'undefined' ? vaultTotals : []).find(x => String(x.id) === String(i.item_id));
  return thumb({ item_name: i.name, image_url: (v && v.image_url) || i.image_url || '' }, 'thumb mi-thumb');
}
// One item to deliver: picture, name, how many (big), what it pays, and the progress once there is some.
function missionItemLine(m, i) {
  const individual = isIndividual(m);
  const row = el('div', undefined, 'mi-row');
  const main = el('div', undefined, 'mi-main');
  const qty = el('span', qtyText(i.target, i.unit), 'mi-qty');
  qty.title = individual ? 'To deliver, per member' : 'To deliver, between everybody';
  main.append(el('strong', i.name, 'mi-name'), qty);
  // Progress: the member's own (individual, once taken) or the whole Org's (general).
  const taken = !(individual && !m.take);
  const progress = taken && individual ? ((m.take.progress || []).find(p => p.item_id === i.item_id) || null) : null;
  const delivered = taken ? Number(individual ? (progress ? progress.delivered : i.mine || 0) : i.delivered || 0) : 0;
  const pending = progress ? Number(progress.pending || 0) : 0;
  const target = Number(i.target) || 1;
  const done = taken && delivered >= target;
  const tip = [hasPrice(i.price) ? `${amount(i.price)} AKP per ${perUnit(i.unit)} · ${formatNumber(lineValue(i.target, i.price))} AKP total`
    : isAuecOnly(i) ? `${formatNumber(i.price_auec)} aUEC per ${perUnit(i.unit)} · ${formatNumber(lineAuec(i.target, i.price_auec))} aUEC total · paid in game, no AKP`
      : 'No price set: nobody can deliver it',
  !taken ? 'Take the mission to start' : `${amount(delivered)} / ${amount(i.target)} delivered`,
  pending ? `${qtyText(pending, i.unit)} waiting for an admin` : ''].filter(Boolean).join(' · ');
  const [info, detail] = missionInfo('Details of ' + i.name, tip);
  if (!hasPrice(i.price) && !isAuecOnly(i)) info.classList.add('warn'); // only an item with no price at all is a warning
  row.append(missionItemThumb(i), main, info);
  if (taken) {
    if (done) row.classList.add('done');
    const bar = el('progress');
    bar.max = target;
    bar.value = Math.min(delivered, target);
    bar.title = `${amount(delivered)} / ${amount(i.target)}`;
    bar.setAttribute('aria-label', `${i.name}: ${amount(delivered)} of ${amount(i.target)} ${i.unit}`);
    row.append(bar);
  }
  row.append(detail);
  return row;
}
function missionItemsBlock(m, limit) {
  const items = m.items || [];
  const box = el('div', undefined, 'mc-items');
  items.slice(0, limit || items.length).forEach(i => box.append(missionItemLine(m, i)));
  if (limit && items.length > limit) box.append(el('p', '+ ' + countText(items.length - limit, 'more item', 'more items'), 'm-more'));
  return box;
}
function missionRuleTags(m) {
  const wrap = el('div', undefined, 'mc-rules');
  const box = el('div', undefined, 'mc-tags');
  const individual = isIndividual(m);
  box.append(el('span', individual ? 'Individual' : 'General', 'mtag kind' + (individual ? ' ind' : '')));
  const rules = [];
  if (individual) {
    rules.push(m.repeatable ? 'Repeatable' : 'Once per member', m.partial ? 'Partial deliveries OK' : 'Deliver everything at once');
    if (m.counts_for_general === false) rules.push('Not counted for general missions');
  }
  if (Number(m.completed_times) > 0) box.append(el('span', `Done ${formatNumber(m.completed_times)}×`, 'mtag done'));
  wrap.append(box);
  if (rules.length) {
    const id = 'mi-det-' + (++missionInfoId);
    const more = el('button', `+${rules.length} rules`, 'mtag more');
    more.type = 'button';
    more.title = rules.join(' · ');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', id);
    const detail = el('p', rules.join(' · '), 'mi-det');
    detail.id = id;
    detail.hidden = true;
    more.onclick = e => {
      e.stopPropagation();
      detail.hidden = !detail.hidden;
      more.setAttribute('aria-expanded', String(!detail.hidden));
    };
    box.append(more);
    wrap.append(detail);
  }
  return wrap;
}
// The briefing of the admins: what is asked, quality, where to deliver. Readable, right under the title.
function missionNoteNode(m) {
  if (!m.description) return null;
  const box = el('p', undefined, 'mc-brief');
  box.title = m.description;
  box.append(el('span', m.description, 'mc-brief-text'));
  return box;
}
function missionActionsBlock(m) {
  const action = missionAction(m, true);
  if (!action) return null;
  const box = el('div', undefined, 'm-actions mc-acts');
  box.append(action);
  box.querySelectorAll('button').forEach(b => { b.title = b.textContent; });
  return box;
}
// opts.forMember: the Missions window. opts.compact (My Account): see missionTileCompact.
function missionTile(m, opts = {}) {
  if (opts.compact) return missionTileCompact(m, opts);
  if (opts.forMember) return missionTile3(m);
  const head = el('div', undefined, 'mc-head');
  const bar = el('div', undefined, 'm-titlebar');
  bar.append(missionTitle(m), prioChip(missionLevel(m)), ...missionChips(m));
  // Only "Ends in 27 days" on the card; the exact date is the tooltip.
  const note = missionNote(m) || '';
  const short = m.phase === 'running' && m.ends_at && !hasNoDeadline(m) ? 'Ends in ' + timeLeft(m.ends_at) : note;
  const when = el('p', short, 'm-when ' + missionNoteClass(m));
  if (short !== note) when.title = note;
  head.append(bar, when);
  // Order: what the mission is (briefing), what to deliver, what it pays, its rules, the buttons.
  const cooldown = opts.forMember ? missionCooldownBlock(m) : null;
  const node = card(head, missionNoteNode(m), missionItemsBlock(m, 3), missionRewardTiles(m), missionRuleTags(m), cooldown,
    opts.forMember ? missionActionsBlock(m) : null);
  node.classList.add('mission-tile', 'mission-card2');
  if (cooldown) node.classList.add('mq-cooling');
  missionMarks(node, m);
  return node;
}
function missionTileCompact(m, opts) {
  const bar = el('div', undefined, 'm-titlebar');
  bar.append(missionTitle(m), prioChip(missionLevel(m)));
  const tag = opts.tag ? missionTagText(m) : (m.in_progress ? '▶ Following' : '');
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
// ---------- Missions window v161: cards (colour strip + priority glow + reward box) and list (one row, opens below) ----------
// The category gives the colour of the strip (Gather green, Crafting violet, Restock amber); the priority gives the glow
// at the top of the card (P1 gold, P2 cyan, P3 none). The reward box is the same one of the details window, smaller.
const missionCatKey = m => (isRestock(m) ? 'restock' : missionCatsReady && MISSION_CATS[m.category] ? m.category : 'none');
const missionUrgent = m => m.phase === 'running' && !!m.ends_at && !hasNoDeadline(m) && !isRestock(m) &&
  new Date(m.ends_at) - Date.now() < 3 * 86400000;
// "★ P2 · ▶ Following · Set A · Crafting · Individual · Ends in 24 days" in one quiet line.
function missionMetaLine(m) {
  const level = missionLevel(m);
  const box = el('div', undefined, 'mm-meta');
  const parts = [];
  const prio = el('span', undefined, 'mm-prio p' + level);
  prio.title = `Priority P${level}: ${PRIO_NAMES[level]}`;
  prio.append(prioStar(level, 12), document.createTextNode('P' + level));
  parts.push(prio);
  if (m.in_progress) parts.push(el('span', '▶ Following', 'mm-on'));
  if (m.rotation_set) parts.push(el('span', 'Set ' + m.rotation_set));
  if (missionCatKey(m) === 'gather' || missionCatKey(m) === 'crafting') parts.push(el('span', MISSION_CATS[m.category], 'mm-cat ' + m.category));
  parts.push(el('span', isRestock(m) ? 'Restock' : isIndividual(m) ? 'Individual' : 'General'));
  const note = missionNote(m) || '';
  const short = m.phase === 'running' && m.ends_at && !hasNoDeadline(m) && !isRestock(m) ? 'Ends in ' + timeLeft(m.ends_at) : note;
  const when = el('span', short, missionUrgent(m) ? 'mm-urgent' : '');
  if (short !== note) when.title = note;
  parts.push(when);
  parts.forEach((p, i) => { if (i) box.append(el('i', '·', 'mm-dot')); box.append(p); });
  return box;
}
// What completing the mission pays, with the same rules as the details window: { label, akp, auec, extra } or null.
function missionPayTotals(m) {
  const items = m.items || [];
  const itemsAkp = items.filter(i => hasPrice(i.price) && Number(i.target) > 0).reduce((s, i) => s + lineValue(i.target, i.price), 0);
  const itemsAuec = items.filter(i => isAuecOnly(i) && Number(i.target) > 0).reduce((s, i) => s + lineAuec(i.target, i.price_auec), 0);
  const akpBonus = Number(m.reward_akp || 0);
  const auecBonus = Number(m.reward_auec || 0);
  if (isRestock(m)) return itemsAkp ? { label: 'The Org pays, up to', akp: itemsAkp, auec: 0, extra: '' } : null;
  if (isIndividual(m)) {
    const akp = itemsAkp + akpBonus;
    const auec = itemsAuec + auecBonus;
    return akp || auec ? { label: m.repeatable ? 'Completing it pays, each time' : 'Completing it pays', akp, auec, extra: '' } : null;
  }
  if (itemsAkp || itemsAuec) {
    const bonus = [akpBonus ? formatNumber(akpBonus) + ' AKP' : '', auecBonus ? auecText(auecBonus) : ''].filter(Boolean).join(' + ');
    return { label: 'Every approved delivery pays, up to', akp: itemsAkp, auec: itemsAuec, extra: bonus ? '+ bonus ' + bonus : '' };
  }
  return akpBonus || auecBonus ? { label: 'Completing the mission pays', akp: akpBonus, auec: auecBonus, extra: '' } : null;
}
function missionPayBox(m) {
  const t = missionPayTotals(m);
  if (!t) return null;
  const box = el('div', undefined, 'mpay');
  const num = el('div', undefined, 'mpay-v');
  if (t.akp) num.append(el('span', formatNumber(t.akp) + ' AKP', 'akp'));
  if (t.akp && t.auec) num.append(el('span', '+', 'mpay-plus'));
  if (t.auec) num.append(el('span', auecText(t.auec), 'gold'));
  box.append(el('small', t.label), num);
  if (t.extra) box.append(el('small', t.extra, 'mpay-extra'));
  return box;
}
// The progress of one item for this member (individual) or for the Org (general).
function missionItemState(m, i) {
  const individual = isIndividual(m);
  const taken = !(individual && !m.take) && !isRestock(m);
  const progress = taken && individual ? ((m.take.progress || []).find(p => p.item_id === i.item_id) || null) : null;
  const delivered = taken ? Number(individual ? (progress ? progress.delivered : i.mine || 0) : i.delivered || 0) : 0;
  const pending = progress ? Number(progress.pending || 0) : 0;
  const target = Number(i.target) || 1;
  return { taken, delivered, pending, target, done: taken && delivered >= target };
}
// Card: picture, name and quantity; a thin bar once there is progress.
function missionItemMini(m, i) {
  const s = missionItemState(m, i);
  const row = el('div', undefined, 'mm-item' + (s.done ? ' done' : ''));
  const thumbNode = missionItemThumb(i);
  thumbNode.className = 'thumb mm-thumb';
  row.append(thumbNode, el('span', i.name, 'mm-name'), el('b', qtyText(i.target, i.unit), 'mm-qty'));
  row.title = `${i.name} · ${qtyText(i.target, i.unit)} · ${itemPriceText(i)}`;
  if (s.taken && s.delivered > 0) {
    const bar = el('progress');
    bar.max = s.target;
    bar.value = Math.min(s.delivered, s.target);
    bar.setAttribute('aria-label', `${i.name}: ${amount(s.delivered)} of ${amount(i.target)} ${i.unit}`);
    row.append(bar);
  }
  return row;
}
// Details (window and open list row): every item with its price, total and progress written out, no (i) to open.
function missionDeliverRow(m, i) {
  const s = missionItemState(m, i);
  const row = el('div', undefined, 'md-row' + (s.done ? ' done' : ''));
  const info = el('div', undefined, 'md-info');
  const price = hasPrice(i.price) ? `${amount(i.price)} AKP per ${perUnit(i.unit)} · ${formatNumber(lineValue(i.target, i.price))} AKP total`
    : isAuecOnly(i) ? `${formatNumber(i.price_auec)} aUEC per ${perUnit(i.unit)} · ${formatNumber(lineAuec(i.target, i.price_auec))} aUEC total, paid in game`
      : 'No price set: nobody can deliver it';
  const state2 = isRestock(m) ? '' : !s.taken ? 'Take the mission to start' : `${amount(s.delivered)} / ${amount(i.target)} delivered`;
  info.append(el('strong', i.name), el('small', [price, state2, s.pending ? `${qtyText(s.pending, i.unit)} waiting for an admin` : ''].filter(Boolean).join(' · ')));
  const thumbNode = missionItemThumb(i);
  thumbNode.className = 'thumb md-thumb';
  row.append(thumbNode, info, el('b', qtyText(i.target, i.unit), 'md-qty'));
  if (s.taken) {
    const bar = el('progress');
    bar.max = s.target;
    bar.value = Math.min(s.delivered, s.target);
    bar.setAttribute('aria-label', `${i.name}: ${amount(s.delivered)} of ${amount(i.target)} ${i.unit}`);
    row.append(bar);
  }
  return row;
}
function missionDeliverBlock(m) {
  const box = el('div', undefined, 'md-list');
  box.append(el('p', isIndividual(m) ? 'Deliver (each member)' : 'Deliver', 'md-label'));
  (m.items || []).forEach(i => box.append(missionDeliverRow(m, i)));
  return box;
}
// "Add to favorites" of the mark buttons, as a ☆ / ★ icon (same action, same request).
function missionStarFrom(bar, m) {
  if (!bar) return null;
  const fav = [...bar.querySelectorAll('button')].find(b => /favorite/i.test(b.textContent));
  if (!fav) return null;
  fav.remove();
  fav.textContent = m.favorite ? '★' : '☆';
  fav.className = 'mm-star' + (m.favorite ? ' on' : '');
  fav.title = m.favorite ? 'Remove from favorites' : 'Add to favorites';
  fav.setAttribute('aria-label', fav.title + ': ' + m.title);
  return fav;
}
function missionTile3(m) {
  const node = el('article', undefined, `card mission-tile mc3 cat-${missionCatKey(m)}`);
  const head = el('div', undefined, 'mc3-head');
  head.append(missionTitle(m));
  const action = missionAction(m, true);
  const star = action && action.classList.contains('marks') ? missionStarFrom(action, m) : null;
  if (star) head.append(star);
  const items = el('div', undefined, 'mm-items');
  const list = m.items || [];
  list.slice(0, MISSION_TILE_ITEMS).forEach(i => items.append(missionItemMini(m, i)));
  if (list.length > MISSION_TILE_ITEMS) items.append(el('p', '+ ' + countText(list.length - MISSION_TILE_ITEMS, 'more item', 'more items'), 'mm-more'));
  const cooldown = missionCooldownBlock(m);
  let acts = null;
  if (action) {
    acts = el('div', undefined, 'm-actions mc3-acts');
    acts.append(action);
    acts.querySelectorAll('button').forEach(b => { if (!b.title) b.title = b.textContent; });
  }
  node.append(...[head, missionMetaLine(m), missionPayBox(m), items, cooldown, acts].filter(Boolean));
  if (cooldown) node.classList.add('mq-cooling');
  missionMarks(node, m);
  return node;
}
// List view: one row per mission in fixed columns (the items column never moves with the length of the title).
// A click opens the row below it (one at a time) with the items, the reward box and the buttons.
function missionRow3(m) {
  const key = String(m.id);
  const row = el('div', undefined, `ml3 prio-${missionLevel(m)} cat-${missionCatKey(m)}`);
  if (m.in_progress) row.classList.add('tracked');
  const head = el('div', undefined, 'ml3-head');
  head.tabIndex = 0;
  head.setAttribute('role', 'button');
  const main = el('div', undefined, 'ml3-main');
  const title = el('strong', m.title, 'ml3-title');
  title.title = m.title;
  main.append(title, missionMetaLine(m));
  const items = el('div', undefined, 'ml3-items');
  const list = m.items || [];
  list.slice(0, 2).forEach(i => {
    const line = el('div', undefined, 'ml3-item');
    const thumbNode = missionItemThumb(i);
    thumbNode.className = 'thumb ml3-thumb';
    const name = el('span', i.name, 'ml3-iname');
    name.title = i.name;
    line.append(thumbNode, name, el('b', '×' + amount(i.target), 'ml3-iqty'));
    items.append(line);
  });
  if (list.length > 2) items.append(el('span', '+ ' + countText(list.length - 2, 'more item', 'more items'), 'ml3-more'));
  const pay = el('div', undefined, 'ml3-pay');
  const t = missionPayTotals(m);
  if (t) {
    if (t.akp) pay.append(el('strong', formatNumber(t.akp) + ' AKP', 'akp'));
    if (t.auec) pay.append(el('strong', auecText(t.auec), 'gold'));
  } else pay.append(el('span', '—', 'muted'));
  const starBar = isRestock(m) ? null : markButtons(m);
  const star = missionStarFrom(starBar, m) || el('span');
  const caret = el('span', '▸', 'ml3-caret');
  caret.setAttribute('aria-hidden', 'true');
  head.append(el('span', undefined, 'ml3-bar'), main, items, pay, star, caret);
  const body = el('div', undefined, 'ml3-body');
  const inner = el('div', undefined, 'ml3-inner');
  body.append(inner);
  let built = false;
  const build = () => {
    if (built) return;
    built = true;
    const left = el('div', undefined, 'ml3-left');
    if (m.description && !isRestock(m)) left.append(el('p', m.description, 'ml3-desc'));
    left.append(missionDeliverBlock(m));
    const right = el('div', undefined, 'ml3-right');
    const panel = missionRewardPanel(m) || missionPayBox(m);
    const acts = missionActionsBlock(m);
    const deliver = generalDeliverButton(m);
    if (deliver && acts) { const bar = acts.querySelector('.marks'); if (bar) bar.prepend(deliver); else acts.prepend(deliver); }
    right.append(...[panel, missionCooldownBlock(m), acts || (deliver ? (() => { const a = el('div', undefined, 'm-actions mc-acts'); a.append(deliver); return a; })() : null)].filter(Boolean));
    inner.append(el('div', undefined, 'ml3-grid'));
    inner.firstChild.append(left, right);
  };
  const setOpen = open => {
    if (open) {
      build();
      document.querySelectorAll('#missions-list .ml3.open').forEach(r => { if (r !== row) r.dispatchEvent(new CustomEvent('ml3close')); });
      missionOpenRows.clear();
      missionOpenRows.add(key);
    } else missionOpenRows.delete(key);
    row.classList.toggle('open', open);
    head.setAttribute('aria-expanded', String(open));
    caret.textContent = open ? '▾' : '▸';
  };
  row.addEventListener('ml3close', () => setOpen(false));
  head.addEventListener('click', e => { if (!e.target.closest('button, a')) setOpen(!row.classList.contains('open')); });
  head.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === head) { e.preventDefault(); setOpen(!row.classList.contains('open')); }
  });
  row.append(head, body);
  setOpen(missionOpenRows.has(key));
  return row;
}
function missionList3(list) {
  const box = el('div', undefined, 'ml3-list');
  box.append(...list.map(missionRow3));
  return box;
}
// ---------- Missions window, list view: one row per mission; "Details" opens the same blocks as the card ----------
const MISSION_LIST_COLS = [{ label: 'Mission' }, { label: 'Ends' }, { label: 'Progress' }, { label: 'Reward', cls: 'dt-num' },
  { sr: 'Details', cls: 'dt-end' }];
const missionOpenRows = new Set(); // missions whose details are open (kept when the list is drawn again)
// Progress of the member (individual) or of the whole Org (general), in %. Null when there is nothing to measure.
function memberMissionProgress(m) {
  if (!isIndividual(m)) return missionProgress(m);
  if (!m.take) return null;
  const items = m.items || [];
  if (!items.length) return null;
  const sum = items.reduce((s, i) => {
    const p = (m.take.progress || []).find(x => x.item_id === i.item_id);
    return s + Math.min(1, Number(p ? p.delivered : i.mine || 0) / (Number(i.target) || 1));
  }, 0);
  return Math.round(sum / items.length * 100);
}
function missionListRow(m) {
  const level = missionLevel(m);
  const key = String(m.id);
  const name = el('div', undefined, 'dt-title');
  name.append(el('strong', m.title), prioChip(level), ...missionChips(m));
  const items = m.items || [];
  const who = el('div', undefined, 'mlist-who');
  const deliver = el('div', undefined, 'mlist-deliver');
  deliver.append(el('span', isIndividual(m) ? 'Deliver (each)' : 'Deliver', 'mlist-lbl'));
  items.slice(0, 2).forEach(i => {
    const chip = el('span', undefined, 'mlist-item');
    chip.append(el('b', qtyText(i.target, i.unit)), document.createTextNode(' ' + i.name));
    deliver.append(chip);
  });
  if (items.length > 2) deliver.append(el('span', '+' + (items.length - 2) + ' more', 'muted'));
  who.append(name, deliver);
  if (m.description) {
    const brief = el('p', m.description, 'mlist-brief');
    brief.title = m.description;
    who.append(brief);
  }
  const [ends, endsCls] = missionEnds(m);
  const pct = memberMissionProgress(m);
  let progress;
  if (pct === null) progress = missionIdleProgress(m);
  else {
    progress = el('div', undefined, 'dt-bar');
    const bar = el('progress');
    bar.max = 100;
    bar.value = pct;
    bar.setAttribute('aria-label', `${m.title}: ${pct}%`);
    progress.append(bar, el('span', pct + '%'));
  }
  const itemsAkp = missionItemsAkp(m);
  const itemsAuec = missionItemsAuec(m);
  const akp = Number(m.reward_akp || 0);
  const auec = Number(m.reward_auec || 0);
  const bonus = [akp ? formatNumber(akp) + ' AKP' : '', auec ? auecText(auec) : ''].filter(Boolean).join(' + ');
  // AKP of the items first; their aUEC (aUEC-only items) go under it, or alone when there is no AKP at all.
  const rewardMain = itemsAkp ? formatNumber(itemsAkp.total) + ' AKP' : itemsAuec ? auecText(itemsAuec.total) : '—';
  const rewardSub = [itemsAkp && itemsAuec ? '+ ' + auecText(itemsAuec.total) + ' items' : '', bonus ? '+ ' + bonus + ' bonus' : ''].filter(Boolean).join(' ');
  const reward = dtTwo(el('strong', rewardMain, itemsAkp ? 'akp' : itemsAuec ? 'gold' : 'muted'), rewardSub);
  const open = el('button', 'Details');
  open.setAttribute('aria-expanded', 'false');
  const row = dtRow([dtCell(who, 'dt-main'), dtCell(el('span', ends, endsCls), 'dt-nowrap', m.ends_at && !hasNoDeadline(m) ? dateText(m.ends_at) : ''),
    dtCell(progress), dtCell(reward, 'dt-num'), dtCell(dtButtons(open), 'dt-end')], `prio-${level} mlist-row`);
  const sub = el('tr', undefined, 'dt-sub mlist-sub');
  const td = el('td');
  td.colSpan = MISSION_LIST_COLS.length;
  sub.append(td);
  let built = false;
  const build = () => {
    if (built) return;
    built = true;
    const side = el('div', undefined, 'mlist-side');
    side.append(...[missionRewardTiles(m), missionRuleTags(m), missionCooldownBlock(m)].filter(Boolean));
    const main = el('div', undefined, 'mlist-main');
    main.append(...[missionNoteNode(m), missionItemsBlock(m)].filter(Boolean));
    const grid = el('div', undefined, 'mlist-detail');
    grid.append(main, side);
    const acts = missionActionsBlock(m);
    td.append(grid, ...(acts ? [acts] : []));
  };
  const setOpen = isOpen => {
    if (isOpen) build();
    sub.hidden = !isOpen;
    row.classList.toggle('dt-editing', isOpen);
    open.setAttribute('aria-expanded', String(isOpen));
    open.textContent = isOpen ? 'Hide' : 'Details';
    if (isOpen) missionOpenRows.add(key); else missionOpenRows.delete(key);
  };
  setOpen(missionOpenRows.has(key)); // drawn again after a change: it stays as it was, without moving
  open.onclick = () => setOpen(sub.hidden);
  row.addEventListener('click', e => { if (!e.target.closest('button, a, input, select, textarea')) open.click(); });
  return [row, sub];
}
let missionFilter = 'all';
let missionsData = null; // the missions of the open window, as last loaded (cleared when it closes)
// Draws the list from missionsData. The layout (cards or table) changes in the same moment as the content, so the
// rows of one view never sit, for a moment, inside the columns of the other (that was the deformation).
// ---------- Missions window: limit per member, rotation set, cooldowns (patches 22 and 23) ----------
const missionSlots = el('div', undefined, 'mq-bar');
missionSlots.hidden = true;
(() => {
  const bar = document.querySelector('#missions-dialog .mission-bar');
  if (bar) bar.after(missionSlots);
})();
// The individual missions the member has in progress (the list only has missions they can still deliver).
const missionActive = () => (missionsData || []).filter(m => isIndividual(m) ? !!m.take : !!m.in_progress).length;
const missionAtCap = () => !!missionRulesInfo && Number(missionRulesInfo.max_active) > 0 && missionActive() >= Number(missionRulesInfo.max_active);
// Why a mission cannot be taken now: { text, title } or null.
function missionTakeLock(m) {
  if (!isIndividual(m) || m.in_progress) return null;
  const left = cooldownLeft(m);
  if (left > 0) return { text: 'In cooldown', title: 'You can take it again in ' + cooldownText(left) };
  if (missionAtCap()) {
    return { text: `Limit reached (${missionActive()}/${missionRulesInfo.max_active})`, title: 'Finish or leave one of your active missions first' };
  }
  return null;
}
// The block that replaces the buttons while a repeatable mission is in cooldown; its time counts down by itself.
function missionCooldownBlock(m) {
  const left = cooldownLeft(m);
  if (!isIndividual(m) || m.in_progress || left <= 0) return null;
  const box = el('div', undefined, 'mq-cd');
  box.append(el('span', `Completed ${countText(Number(m.completed_times) || 0, 'time', 'times')} · cooldown ${cooldownLabel(Number(m.cooldown_hours) || 0)}`, 'muted'));
  const when = el('strong', 'Available in ' + cooldownText(left));
  when.dataset.cdUntil = m.cooldown_until;
  box.append(when);
  setTimeout(startMissionCountdowns, 0); // once it is on the page (it is also used by the details window)
  return box;
}
// "Not taken" / "In cooldown": the progress cell of an individual mission nobody is working on.
function missionIdleProgress(m) {
  const left = cooldownLeft(m);
  if (isIndividual(m) && !m.in_progress && left > 0) {
    const cell = el('span', 'Cooldown ' + cooldownText(left), 'muted');
    cell.dataset.cdUntil = m.cooldown_until;
    cell.dataset.cdPrefix = 'Cooldown ';
    return cell;
  }
  return el('span', isIndividual(m) ? 'Not taken' : '—', 'muted');
}
let missionCdTimer = null;
function tickMissionCountdowns() {
  const nodes = [...document.querySelectorAll('[data-cd-until]')];
  if (!nodes.length) { clearInterval(missionCdTimer); missionCdTimer = null; return; }
  let over = false;
  nodes.forEach(n => {
    const dialog = n.closest('dialog');
    if (dialog && !dialog.open) return; // a window that is closed does not need to move
    const left = new Date(n.dataset.cdUntil) - Date.now();
    if (left <= 0) { over = true; n.textContent = 'Available now'; delete n.dataset.cdUntil; }
    else n.textContent = (n.dataset.cdPrefix === undefined ? 'Available in ' : n.dataset.cdPrefix) + cooldownText(left);
  });
  if (over && $('missions-dialog').open && missionsData) drawMissionsList(); // a cooldown ended: the mission can be taken again
}
function startMissionCountdowns() {
  if (!missionCdTimer && document.querySelector('[data-cd-until]')) missionCdTimer = setInterval(tickMissionCountdowns, 1000);
}
// "Active missions 1 / 3 ▬▭▭" and "Set B now · next: Set C in 7 days"
function drawMissionSlots() {
  const r = missionRulesInfo;
  missionSlots.replaceChildren();
  const cap = r ? Number(r.max_active) : 0;
  const rot = r && r.rotation;
  if (!r || (!cap && !rot)) { missionSlots.hidden = true; return; }
  missionSlots.hidden = false;
  if (cap) {
    const used = missionActive();
    const box = el('div', undefined, 'mq-slots');
    const count = el('b', `${used} / ${cap}`, used >= cap ? 'full' : '');
    box.append(el('span', 'Active missions', 'muted'), count);
    if (cap <= 10) {
      const dots = el('span', undefined, 'mq-dots');
      for (let i = 0; i < cap; i++) dots.append(el('i', null, i < used ? 'on' : ''));
      box.append(dots);
    }
    box.title = 'Individual missions taken and general missions marked Following. Closed missions do not use a slot.';
    missionSlots.append(box);
  }
  if (rot) {
    const box = el('div', undefined, 'mq-slots');
    box.append(el('span', 'Now', 'muted'), el('span', 'Set ' + rot.current, 'mq-set'),
      el('span', `· next: Set ${rot.next} in ${rot.days_left} ${Number(rot.days_left) === 1 ? 'day' : 'days'}`, 'muted'));
    missionSlots.append(box);
  }
}
let missionRulesLoad = 0;
// Asks the server for the rules (members and admins). It is not an error when patch 22 is not installed.
async function loadMissionRules(code) {
  const id = ++missionRulesLoad;
  let info = null;
  try {
    const answer = await api.missionRules(code);
    info = answer && typeof answer === 'object' ? answer : null;
  } catch (err) { /* patch 22 is not installed, or the request failed: nothing about the rules is shown */ }
  if (id !== missionRulesLoad || code !== state.code) return;
  missionRulesInfo = info;
  drawMissionSlots();
  if ($('missions-dialog').open && missionsData) drawMissionsList(); // the buttons say "Limit reached" when it is so
  drawMissionExtras();
  drawMissionRulesBox();
}
function drawMissionsList() {
  const box = $('missions-list');
  document.querySelectorAll('#mission-filter button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.filter === missionFilter));
  });
  document.querySelectorAll('#mission-view button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.mode === missionView));
  });
  drawMissionSlots();
  const kinds = $('mission-kind');
  if (kinds) {
    kinds.hidden = !missionCatsReady;
    kinds.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === missionKind)));
  }
  if (!missionsData) return;
  const shown = orderMissions(missionsData.filter(m => (missionFilter === 'all' || m[missionFilter]) &&
    (!missionKind || !missionCatsReady || m.category === missionKind)));
  box.classList.toggle('mission-rows', missionView === 'list');
  if (!shown.length) { box.replaceChildren(el('p', 'Nothing here yet', 'muted')); return; }
  if (missionView === 'list') box.replaceChildren(missionList3(shown));
  else box.replaceChildren(...shown.map(m => missionTile(m, { forMember: true })));
  startMissionCountdowns();
}
// Cards / List and the filter: no request, only a short fade.
function swapMissionsList() {
  drawMissionsList();
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduced) $('missions-list').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
}
function renderMissions() {
  const code = state.code;
  // Its own counter: the window can be open over another page, and its reload must not cancel that page's lists.
  const id = ++missionsLoad;
  const box = $('missions-list');
  if (missionsData) drawMissionsList();
  else {
    drawMissionsList();
    box.classList.toggle('mission-rows', missionView === 'list');
    box.replaceChildren(loadingNode());
  }
  loadMissionRules(code);
  const pictures = vaultTotals.length ? null : Promise.resolve(fetchVault(code)).catch(() => null);
  Promise.all([api.getMissions(code), pictures]).then(([list]) => {
    if (id !== missionsLoad || code !== state.code) return;
    missionsData = Array.isArray(list) ? list : [];
    drawMissionsList();
  }, err => {
    if (id === missionsLoad && !missionsData) box.replaceChildren(el('p', 'Could not load: ' + err.message));
    else if (id === missionsLoad) $('status').textContent = 'Could not refresh the missions: ' + err.message;
  });
}
let missionsLoad = 0;
document.querySelectorAll('#mission-kind button').forEach(button => {
  // Its own filter: one click shows only that type, a second click shows every type again.
  button.onclick = () => { missionKind = missionKind === button.dataset.kind ? '' : button.dataset.kind; swapMissionsList(); };
});
document.querySelectorAll('#mission-filter button').forEach(button => {
  button.onclick = () => { missionFilter = button.dataset.filter; swapMissionsList(); };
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
  ++missionsLoad;
  missionsData = null;
  missionOpenRows.clear();
  $('missions-list').replaceChildren();
  setBackground(backgroundKey());
});
document.querySelectorAll('#mission-view button').forEach(button => {
  button.onclick = () => {
    const next = button.dataset.mode === 'list' ? 'list' : 'cards';
    if (next === missionView) return;
    missionView = next;
    try { localStorage.setItem('portal_mission_view', missionView); } catch (e) { /* ignore */ }
    swapMissionsList();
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
  showDetail();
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
    : [el('p', movementFilter === 'all' ? 'Nothing yet. Add items to the vault from the AzKz Vault, or buy from the AKP Shop.'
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
// Fixed missions, in this order: the ones you are working on and your favorites.
// What you marked is never pushed out by an urgent mission.
const isFixedMission = m => !!(m.in_progress || m.favorite);
function homeMissions(allMissions, limit) {
  // A mission in cooldown cannot be taken now: it is not suggested (unless the member marked it as favorite).
  const missions = allMissions.filter(m => !(cooldownLeft(m) > 0 && !m.favorite));
  const marked = orderMissions(missions.filter(isFixedMission));
  const fixed = marked.slice(0, limit);
  const room = limit - fixed.length;
  if (room <= 0) return fixed;
  const rest = missions.filter(m => !isFixedMission(m));
  const running = rest.filter(m => m.phase === 'running' || m.phase === 'restock');
  const pool = running.length >= room ? running : rest;
  // Any mission can be drawn, whatever its priority. The ones already drawn stay while you are on the page (so a card
  // does not jump when you press a button); going to another page and back draws them again.
  const picked = homeRandomIds.map(id => pool.find(m => m.id === id)).filter(Boolean);
  const extra = shuffled(pool.filter(m => !picked.includes(m)));
  const chosen = picked.concat(extra).slice(0, room);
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
// ---------- My Account: the big mission panel (v162, patch 25) ----------
// Who goes in the big panel:
//   1. One mission taken ("Working on it"): that one.
//   2. Several taken: the one the member pinned with "Change"; if none (or it is no longer taken), the one that ends first.
//   3. None taken: the mission with the best priority (P1, then P2, then P3) that ends first.
// The pin is kept in the member's account (patch_25_home_pin.sql). Without the patch it is kept in this browser.
const PATCH25 = 'Run patch_25_home_pin.sql in Supabase first.';
const HOME_PIN_KEY = 'portal_home_pin';
let homePinId = null;
let homePinServer = true; // false: patch 25 is not installed, the pin lives in this browser
let homeMissionsData = [];
const localPin = () => { try { return localStorage.getItem(HOME_PIN_KEY); } catch (e) { return null; } };
async function loadHomePin(code) {
  if (!homePinServer) { homePinId = localPin(); return; }
  try {
    const v = await api.getHomePin(code);
    homePinId = v == null || v === '' ? null : String(v);
  } catch (err) {
    if (missingFn(err)) homePinServer = false;
    homePinId = localPin(); // the panel still works, with the rule by default or the browser pin
  }
}
async function setHomePin(id) {
  homePinId = id == null ? null : String(id);
  drawHomeMissions(); // at once, without waiting for the server
  try { localStorage.setItem(HOME_PIN_KEY, homePinId || ''); } catch (e) { /* ignore */ }
  if (!homePinServer) return;
  try {
    await api.setHomePin(state.code, homePinId);
  } catch (err) {
    if (missingFn(err)) { homePinServer = false; $('status').textContent = 'Pinned in this browser only. ' + PATCH25; }
    else $('status').textContent = 'Could not save the pinned mission: ' + err.message;
  }
}
const missionEndMs = m => (m && m.ends_at && !hasNoDeadline(m) ? new Date(m.ends_at).getTime() : Infinity);
const byEnd = (a, b) => missionEndMs(a) - missionEndMs(b);
const isLiveMission = m => m.phase === 'running' || m.phase === 'restock';
function homeHeroPick(missions) {
  const taken = missions.filter(m => m.in_progress && isLiveMission(m)).sort(byEnd);
  if (taken.length) return { hero: taken.find(m => String(m.id) === homePinId) || taken[0], taken };
  const pool = missions.filter(m => isLiveMission(m) && !(cooldownLeft(m) > 0));
  if (!pool.length) return { hero: null, taken };
  const top = Math.min(...pool.map(missionLevel));
  return { hero: pool.filter(m => missionLevel(m) === top).sort(byEnd)[0], taken };
}
const shortWhen = m => (m.phase === 'running' && m.ends_at && !hasNoDeadline(m) ? 'Ends in ' + timeLeft(m.ends_at) : missionNote(m) || '');
// "Change": the list of the missions taken, to choose the one of the big panel.
function homePinPicker(current, taken) {
  const wrap = el('div', undefined, 'mh-pin');
  const button = el('button', undefined, 'mh-pin-btn');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.title = 'Choose the mission shown here';
  button.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 3l5 5-3 1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4z"/></svg>';
  button.append(document.createTextNode('Change mission'), el('span', String(taken.length), 'mh-pin-n'));
  button.title = `You are working on ${taken.length} missions: choose the one shown here`;
  const list = el('ul', undefined, 'mh-pin-list');
  list.hidden = true;
  taken.forEach(m => {
    const li = el('li');
    const opt = el('button', m.title, m === current ? 'on' : '');
    opt.type = 'button';
    opt.title = m.title;
    opt.onclick = () => setHomePin(m.id);
    li.append(opt);
    list.append(li);
  });
  const toggle = open => { list.hidden = !open; button.setAttribute('aria-expanded', String(open)); };
  button.onclick = () => toggle(list.hidden);
  wrap.addEventListener('keydown', e => { if (e.key === 'Escape') { toggle(false); button.focus(); } });
  wrap.addEventListener('focusout', e => { if (!wrap.contains(e.relatedTarget)) toggle(false); });
  wrap.append(button, list);
  return wrap;
}
function homeHero(m, taken) {
  const node = el('article', undefined, `card mh-hero prio-${missionLevel(m)} cat-${missionCatKey(m)}`);
  const top = el('div', undefined, 'mh-top');
  if (m.in_progress) top.append(el('span', 'Working on it', 'mh-woi'));
  top.append(prioChip(missionLevel(m)));
  if (missionCatKey(m) === 'gather' || missionCatKey(m) === 'crafting') top.append(el('span', MISSION_CATS[m.category], 'mm-cat ' + m.category));
  top.append(el('span', undefined, 'mh-gap'));
  if (taken.length > 1) top.append(homePinPicker(m, taken));
  else {
    const when = el('span', shortWhen(m), 'mh-end' + (missionUrgent(m) ? ' mm-urgent' : ''));
    when.title = missionNote(m) || '';
    top.append(when);
  }
  const items = el('div', undefined, 'mm-items mh-items');
  const list = m.items || [];
  list.slice(0, 2).forEach(i => items.append(missionItemMini(m, i)));
  if (list.length > 2) items.append(el('p', '+ ' + countText(list.length - 2, 'more item', 'more items'), 'mm-more'));
  if (taken.length > 1) items.append(el('small', missionNote(m) || '', 'mh-note'));
  // Deliver: the trade window of a general mission; an individual one opens its details (its Deliver lives there).
  let go = m.in_progress ? generalDeliverButton(m) : null;
  if (!go) {
    go = el('button', m.in_progress ? 'Deliver' : 'Open mission', m.in_progress ? 'primary' : '');
    go.type = 'button';
    go.onclick = () => openMissionDetail(m);
  }
  go.classList.add('mh-go');
  node.append(...[top, missionTitle(m), items, missionPayBox(m), go].filter(Boolean));
  missionMarks(node, m);
  return node;
}
// The small cards: title + priority, when it ends, the first item and what it pays.
function homeMini(m) {
  const node = el('article', undefined, `card mh-mini prio-${missionLevel(m)} cat-${missionCatKey(m)}`);
  const head = el('div', undefined, 'mh-mhead');
  head.append(missionTitle(m), prioChip(missionLevel(m)));
  const meta = el('p', undefined, 'mh-meta');
  const when = el('span', shortWhen(m), missionUrgent(m) ? 'mm-urgent' : '');
  when.title = missionNote(m) || '';
  meta.append(when);
  if (m.in_progress) meta.append(' · ', el('span', 'Working on it', 'mh-tk'));
  else if (m.favorite) meta.append(' · ', el('span', '★ Favorite', 'mh-fav'));
  const row = el('div', undefined, 'mh-row');
  const first = (m.items || [])[0];
  const name = el('span', first ? first.name : '', 'mh-iname');
  if (first) name.title = first.name;
  row.append(name);
  const t = missionPayTotals(m);
  if (t && (t.akp || t.auec)) row.append(el('span', t.akp ? formatNumber(t.akp) + ' AKP' : auecText(t.auec), 'mh-pay' + (t.akp ? '' : ' gold')));
  node.append(head, meta, row);
  missionMarks(node, m);
  return node;
}
function drawHomeMissions() {
  const box = $('home-missions');
  if (!box) return;
  const missions = homeMissionsData || [];
  const { hero, taken } = homeHeroPick(missions);
  if (!hero) { box.replaceChildren(el('p', 'No active missions right now.', 'muted')); return; }
  const rest = missions.filter(m => m !== hero);
  const shown = homeMissions(rest, 6);
  const hidden = rest.filter(isFixedMission).length - shown.filter(isFixedMission).length;
  const minis = el('div', undefined, 'mh-minis');
  minis.append(...shown.map(homeMini));
  const wrap = el('div', undefined, 'mh-wrap');
  wrap.append(homeHero(hero, taken), minis);
  const nodes = [wrap];
  if (hidden > 0) {
    const more = el('button', `+ ${countText(hidden, 'more marked mission', 'more marked missions')} in All missions`, 'mission-more');
    more.type = 'button';
    more.dataset.view = 'missions';
    nodes.push(more);
  }
  box.replaceChildren(...nodes);
}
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
    $(boxId).replaceChildren(loadingNode());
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
  // The big panel (one mission) + 6 small cards: the ones you marked stay fixed; chance fills the rest.
  block('home-missions', () => Promise.all([api.getMissions(code), loadHomePin(code)]), (box, [missions]) => {
    homeMissionsData = missions;
    drawHomeMissions();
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
// One line with a summary; "Details" opens the list (remembered in this browser).
const restockBar = el('div', undefined, 'restock-bar');
const restockSummary = el('span', '', 'restock-sum muted');
restockSummary.setAttribute('aria-live', 'polite');
const restockToggle = el('button', 'Details', 'restock-toggle');
restockToggle.type = 'button';
const restockHead = el('p', undefined, 'restock-title');
restockHead.append(el('strong', 'Restock missions (automatic)'), restockSummary);
restockBar.append(restockHead, restockToggle);
const restockBody = el('div', undefined, 'restock-body');
const restockList = el('div', undefined, 'restock-list');
restockBody.append(el('p', 'Created from the minimum stock of each item (Item list > Edit).', 'muted'), restockList);
restockBox.append(restockBar, restockBody);
const setRestockOpen = open => {
  restockBody.hidden = !open;
  restockToggle.setAttribute('aria-expanded', String(open));
  restockToggle.textContent = open ? 'Hide details ▴' : 'Details ▾';
  restockBox.classList.toggle('open', open);
};
setRestockOpen((() => { try { return localStorage.getItem('portal_restock_open') === '1'; } catch (e) { return false; } })());
restockToggle.onclick = () => {
  const open = restockBody.hidden;
  setRestockOpen(open);
  try { localStorage.setItem('portal_restock_open', open ? '1' : '0'); } catch (e) { /* ignore */ }
};
(() => {
  const panel = $('admin_missions-panel');
  if (panel) panel.prepend(restockBox);
})();
// Admin > Missions: the rules of the missions (limit per member and rotation sets). Same look as the restock bar: one line
// with a summary, and "Details" opens it (remembered in this browser).
const missionRulesBox = el('section', undefined, 'card restock-box mq-rules');
const missionRulesSummary = el('span', '', 'restock-sum muted');
missionRulesSummary.setAttribute('aria-live', 'polite');
const missionRulesToggle = el('button', 'Details', 'restock-toggle');
missionRulesToggle.type = 'button';
const missionRulesHead = el('p', undefined, 'restock-title');
missionRulesHead.append(el('strong', 'Mission rules'), missionRulesSummary);
const missionRulesBar = el('div', undefined, 'restock-bar');
missionRulesBar.append(missionRulesHead, missionRulesToggle);
const missionRulesBody = el('div', undefined, 'restock-body mq-rules-body');
const mrLabel = (text, input) => { const l = el('label', text + ' '); l.append(input); return l; };
const mrCap = el('input');
Object.assign(mrCap, { type: 'number', min: 0, max: 20, step: 1, inputMode: 'numeric' });
const mrCapSave = el('button', 'Save', 'primary');
mrCapSave.type = 'button';
const mrPeriod = el('select');
[[3, '3 days'], [7, '1 week'], [14, '2 weeks'], [30, '1 month (30 days)']].forEach(([v, t]) => mrPeriod.append(new Option(t, v)));
const mrStart = el('input');
mrStart.type = 'date';
const mrOrder = el('select');
[['AB', 'A → B'], ['ABC', 'A → B → C'], ['ABCD', 'A → B → C → D']].forEach(([v, t]) => mrOrder.append(new Option(t, v)));
const mrRotSave = el('button', 'Save rotation', 'primary');
mrRotSave.type = 'button';
const mrSched = el('div', undefined, 'mq-sched');
const mrCapCol = el('div', undefined, 'mq-rules-col');
const mrCapRow = el('div', undefined, 'mq-row');
mrCapRow.append(mrLabel('Max active missions per member', mrCap), mrCapSave);
mrCapCol.append(el('strong', 'Missions per member'), mrCapRow,
  el('p', 'Only individual missions in progress count. A mission in cooldown does not use a slot. Lowering the limit never cancels a mission in progress. 0 = no limit.', 'muted'));
const mrRotCol = el('div', undefined, 'mq-rules-col');
const mrRotRow = el('div', undefined, 'mq-row');
mrRotRow.append(mrLabel('Each set lasts', mrPeriod), mrLabel('Starts on', mrStart), mrLabel('Order', mrOrder), mrRotSave);
const mrRotNote = el('p', '', 'muted');
mrRotCol.append(el('strong', 'Rotation sets'), mrRotRow, mrSched, mrRotNote);
const mrGrid = el('div', undefined, 'mq-rules-grid');
mrGrid.append(mrCapCol, mrRotCol);
missionRulesBody.append(mrGrid);
missionRulesBox.append(missionRulesBar, missionRulesBody);
const missionRulesWanted = () => { try { return localStorage.getItem('portal_missionrules_open') === '1'; } catch (e) { return false; } };
const setMissionRulesOpen = open => {
  missionRulesBody.hidden = !open;
  missionRulesToggle.setAttribute('aria-expanded', String(open));
  missionRulesToggle.textContent = open ? 'Hide details ▴' : 'Details ▾';
  missionRulesBox.classList.toggle('open', open);
};
setMissionRulesOpen(missionRulesWanted());
missionRulesToggle.onclick = () => {
  const open = missionRulesBody.hidden;
  setMissionRulesOpen(open);
  try { localStorage.setItem('portal_missionrules_open', open ? '1' : '0'); } catch (e) { /* ignore */ }
};
(() => {
  const panel = $('admin_missions-panel');
  if (panel) restockBox.after(missionRulesBox);
})();
// The periods of the rotation around today, calculated like the server does (dates in UTC).
function missionSchedule(rot) {
  const start = Date.parse(rot.start + 'T00:00:00Z');
  const per = Number(rot.period_days) * 86400000;
  const order = String(rot.order);
  if (!Number.isFinite(start) || !per || !order) return [];
  const idx = Math.max(0, Math.floor((Date.now() - start) / per));
  const out = [];
  for (let i = Math.max(0, idx - 1); i < idx + 5; i++) {
    out.push({ now: i === idx,
      text: new Date(start + i * per).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' · Set ' + order[i % order.length] });
  }
  return out;
}
function drawMissionRulesBox() {
  const r = missionRulesInfo;
  if (!r) {
    missionRulesSummary.textContent = ' · needs patch_22_mission_cap_cooldown.sql in Supabase';
    missionRulesToggle.hidden = true;
    missionRulesBody.hidden = true;
    return;
  }
  missionRulesToggle.hidden = false;
  setMissionRulesOpen(missionRulesWanted());
  const cap = Number(r.max_active);
  const rot = r.rotation;
  const days = rot ? Number(rot.days_left) : 0;
  missionRulesSummary.textContent = ' · ' + [cap ? `${cap} active ${cap === 1 ? 'mission' : 'missions'} per member` : 'no limit per member',
    rot ? `rotation: Set ${rot.current} now, Set ${rot.next} in ${days} ${days === 1 ? 'day' : 'days'}` : ''].filter(Boolean).join(' · ');
  if (document.activeElement !== mrCap) mrCap.value = String(cap);
  mrRotRow.hidden = mrSched.hidden = !rot;
  mrRotNote.textContent = rot ? 'A mission of a set is only shown to members while its set is the current one (they keep what they already took). Dates are UTC.'
    : 'Rotation sets need patch_23_mission_sets.sql in Supabase.';
  mrSched.replaceChildren();
  if (rot) {
    if (![...mrPeriod.options].some(o => Number(o.value) === Number(rot.period_days))) mrPeriod.append(new Option(rot.period_days + ' days', rot.period_days));
    mrPeriod.value = String(rot.period_days);
    mrOrder.value = rot.order;
    if (!mrStart.matches(':focus')) mrStart.value = rot.start;
    missionSchedule(rot).forEach(x => mrSched.append(el('span', x.text + (x.now ? ' (now)' : ''), x.now ? 'now' : '')));
  }
}
mrCapSave.onclick = async () => {
  const code = state.code;
  const n = Number(mrCap.value);
  if (mrCap.value === '' || !Number.isInteger(n) || n < 0 || n > 20) {
    $('status').textContent = 'The limit must be a whole number from 0 (no limit) to 20.';
    mrCap.focus();
    return;
  }
  mrCapSave.disabled = true;
  try {
    await api.saveMissionRules(code, n);
    if (code !== state.code) return;
    $('status').textContent = 'Mission limit saved.';
    await loadMissionRules(code);
  } catch (err) {
    if (code === state.code) $('status').textContent = missingFn(err) ? PATCH22 : 'Not saved: ' + err.message;
  } finally {
    mrCapSave.disabled = false;
  }
};
mrRotSave.onclick = async () => {
  const code = state.code;
  if (!mrStart.value) { $('status').textContent = 'Choose the date the first set starts.'; mrStart.focus(); return; }
  mrRotSave.disabled = true;
  try {
    await api.saveMissionRotation(code, { period: Number(mrPeriod.value), start: mrStart.value, order: mrOrder.value });
    if (code !== state.code) return;
    $('status').textContent = 'Rotation saved.';
    await loadMissionRules(code);
  } catch (err) {
    if (code === state.code) $('status').textContent = missingFn(err) ? PATCH23 : 'Not saved: ' + err.message;
  } finally {
    mrRotSave.disabled = false;
  }
};
let restockLoad = 0;
async function renderRestockBox(code) {
  const id = ++restockLoad;
  restockList.replaceChildren(loadingNode());
  restockSummary.textContent = '';
  try {
    const list = await rpc(code, 'restock_status');
    if (id !== restockLoad || code !== state.code) return;
    const n = key => list.filter(x => x.state === key).length;
    restockSummary.textContent = list.length ? ' · ' + [[n('out'), 'out of stock'], [n('low'), 'open'], [n('ok'), 'minimum met'], [n('paused'), 'paused']]
      .filter(([c]) => c).map(([c, t]) => `${c} ${t}`).join(' · ') : ' · none yet. Set a minimum stock in Item list > Edit.';
    const states = { out: ['Out of stock', 'vwarn'], low: ['Restock mission open', 'status-pending'],
      ok: ['Minimum met, keeps counting', 'status-approved'], paused: ['Paused: disabled or no price', 'muted'] };
    restockList.replaceChildren(...(list.length ? list.map(x => {
      const row = el('div', undefined, 'restock-row');
      const [text, cls] = states[x.state] || [x.state, 'muted'];
      row.append(el('strong', x.item_name), el('span', `${amount(x.stock)} / ${amount(x.min_stock)} ${x.unit}`, 'akp'), el('span', text, cls));
      return row;
    }) : [el('p', 'No item has a minimum stock yet. Set one in Item list > Edit.', 'muted')]));
  } catch (err) {
    if (id !== restockLoad) return;
    restockSummary.textContent = /could not find the function/i.test(err.message) ? ' · not set up (azkz_install.sql)' : ' · could not load';
    restockList.replaceChildren(el('p', /could not find the function/i.test(err.message)
      ? 'Run azkz_install.sql in Supabase to use restock missions.' : 'Could not load: ' + err.message, 'muted'));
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
  // Patch 19: an item without an AKP price can be in a mission when it has an aUEC price (its aUEC is paid as an extra).
  // One without any price cannot be delivered, so the server refuses it: it is marked here before it is chosen.
  const priceNote = c => (hasPrice(c.akp_price) || !auecReady ? '' : catalogAuec.get(String(c.id)) ? ' · aUEC only' : ' · NO PRICE');
  select.replaceChildren(new Option('Choose an item', ''),
    ...entries.map(c => new Option(`${c.item_name} (${c.category}, ${c.unit})${priceNote(c)}`, c.id)));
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
    // The aUEC prices are asked too (one request with the item list), to mark the items that have no AKP price.
    const [entries] = await Promise.all([loadAdminCatalog(code), loadAuecPrices(code)]);
    if (!entries || code !== state.code) return;
    missionOptions = entries;
    $('mission-lines').querySelectorAll('select').forEach(s => missionItemOptions(s, s.value));
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
// The Gather / Crafting field of the mission form: only when patch 24 is installed.
function drawMissionCatField() {
  const wrap = $('mission-cat-wrap');
  if (wrap) wrap.hidden = !missionCatsReady;
}
function resetMissionForm() {
  editingMission = null;
  $('mission-form').reset();
  startNewMissionDates();
  $('mission-form-title').textContent = 'Add mission';
  drawAdminMissions();
  $('mission-lines').replaceChildren();
  addMissionLine();
  fillMissionSettings(null);
}
function editMissionEntry(m) {
  editingMission = { id: m.id, version: m.version, cd: Number(m.cooldown_hours) || 0, set: m.rotation_set || '', category: m.category || 'gather' };
  const f = $('mission-form').elements;
  if (f.m_category) f.m_category.value = m.category === 'crafting' ? 'crafting' : 'gather';
  ['title', 'description', 'status'].forEach(k => { f[k].value = m[k]; });
  f.starts_at.value = toInput(m.starts_at);
  f.no_deadline.checked = hasNoDeadline(m);
  f.ends_at.value = f.no_deadline.checked ? '' : toInput(m.ends_at);
  drawDeadline();
  $('mission-lines').replaceChildren();
  m.items.forEach(addMissionLine);
  fillMissionSettings(m);
  $('mission-form-title').textContent = 'Edit mission: ' + m.title;
  drawAdminMissions();
  $('mission-form').scrollIntoView({ block: 'start' });
  f.title.focus();
}
// ---------- Admin > Missions: followers and contributors, and the Results window ----------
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
  const [adminList, stats, cats] = await Promise.all([
    api.getAdminMissions(code),
    Promise.resolve(rpc(code, 'mission_stats')).then(rows => ({ rows }), error => ({ error })),
    fetchMissionCats(code),
  ]);
  const missions = withMissionCats(adminList || [], cats);
  drawMissionCatField();
  if (code !== state.code) return missions;
  if (stats.error) {
    missionStatsReady = false;
    missionStatsNote.textContent = /could not find the function/i.test(stats.error.message)
      ? 'Followers and contributors need azkz_install.sql in Supabase.'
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
  showDetail();
}
async function openMissionReport(m) {
  const code = state.code;
  try {
    const report = await rpc(code, 'mission_report', { p_mission_id: m.id });
    if (code !== state.code) return;
    showMissionReport(report);
  } catch (err) {
    if (code === state.code) $('status').textContent = /could not find the function/i.test(err.message)
      ? 'Run azkz_install.sql in Supabase to see the results.' : 'Could not load the results: ' + err.message;
  }
}
document.querySelectorAll('[data-range]').forEach(button => {
  button.onclick = () => {
    const f = $('mission-form').elements;
    if (f.no_deadline && button.closest('#mission-form')) { f.no_deadline.checked = false; drawDeadline(); } // a quick range gives it an end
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
    starts_at: fromInput(f.starts_at.value), ends_at: f.no_deadline.checked ? NO_DEADLINE_ISO : fromInput(f.ends_at.value),
    items: [...$('mission-lines').children].map(row => ({
      item_id: row.querySelector('select').value, target: row.querySelector('input').value,
    })),
  };
  const settings = readMissionSettings();
  if (settings.error) { $('status').textContent = settings.error; return; }
  const extras = readMissionExtras(editingMission || {});
  if (extras.error) { $('status').textContent = extras.error; return; }
  // Gather / Crafting (patch 24): sent only when it changed (a new mission is Gather unless Crafting is chosen).
  const category = missionCatsReady && f.m_category ? f.m_category.value : null;
  if (!editingMission) editingMission = { id: crypto.randomUUID(), isNew: true, category: 'gather' };
  const target = editingMission;
  const categoryChanged = !!category && category !== (target.category || 'gather');
  // The mission first, then its type and reward (patch 06). A retry sends both again: saving the same
  // new mission twice is accepted by the server.
  saveEntry(e.target.querySelector('[type=submit]'), target, async d => {
    await api.saveMission({ ...d, item });
    if (settings.value) {
      try {
        await api.saveMissionSettings(d.code, target.id, settings.value);
      } catch (err) {
        // Before patch 11 the server accepts only one currency for an individual mission.
        if (/paid in AKP or in aUEC/i.test(err.message) && settings.value.reward_akp && settings.value.reward_auec) {
          throw new Error('The mission was saved, but paying AKP and aUEC together needs patch_11_individual_both_rewards.sql in Supabase.');
        }
        throw err;
      }
    }
    await saveMissionExtras(d.code, target.id, extras);
    if (categoryChanged) {
      try {
        await api.saveMissionCategory(d.code, target.id, category);
        target.category = category;
      } catch (err) {
        throw new Error('The mission was saved, but not its type (Gather / Crafting): ' + err.message);
      }
    }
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
// A member that the admin can tick: themselves only while the SQL switch admin_self_grant is on.
const grantAllowed = m => !m.is_me || !!portalSettings.admin_self_grant;
function drawGrantChips() {
  const chips = grantMembers.filter(m => grantSelected.has(m.id)).map(m => {
    const chip = el('span', m.handle + (m.is_me ? ' (you)' : ''), 'ms-chip');
    const x = el('button', '×', 'ms-x');
    x.type = 'button';
    x.dataset.noicons = '';
    x.setAttribute('aria-label', 'Remove ' + m.handle);
    x.onclick = e => { e.stopPropagation(); grantSelected.delete(m.id); showGrantMembers(); $('grant-search').focus(); };
    chip.append(x);
    return chip;
  });
  $('grant-chips').replaceChildren(...chips);
  $('grant-self-note').textContent = portalSettings.admin_self_grant
    ? 'You can include yourself: the SQL switch admin_self_grant is on. It is recorded in the Change log.'
    : 'You cannot change your own AKP. Another admin has to do it.';
}
const grantShown = () => {
  const term = $('grant-search').value.trim().toLowerCase();
  return grantMembers.filter(m => `${m.handle} ${m.rank} ${m.division}`.toLowerCase().includes(term));
};
function showGrantMembers() {
  const shown = grantShown();
  $('grant-members').replaceChildren(...(shown.length ? shown.map(m => {
    const box = el('input');
    Object.assign(box, { type: 'checkbox', checked: grantSelected.has(m.id), disabled: !grantAllowed(m) });
    box.dataset.id = m.id;
    box.onchange = () => {
      if (box.checked) grantSelected.add(m.id); else grantSelected.delete(m.id);
      drawGrantChips();
      showGrantSummary();
    };
    const label = el('label', undefined, 'check' + (m.is_me ? ' ms-me' : ''));
    label.append(box, el('span', m.handle + (m.is_me ? ' (you)' : '') + (grantAllowed(m) ? '' : ' · not allowed')),
      el('span', formatNumber(m.balance) + ' AKP' +
        (Number(m.reserved) ? ` (${formatNumber(m.reserved)} reserved)` : ''), 'akp'));
    return label;
  }) : [el('p', grantMembers.length ? 'No members match' : 'Loading…', 'muted')]));
  drawGrantChips();
  showGrantSummary();
}
function openGrantList(open) {
  $('grant-members').hidden = !open;
  $('grant-search').setAttribute('aria-expanded', String(open));
}
$('grant-search').addEventListener('input', () => { openGrantList(true); showGrantMembers(); });
$('grant-search').addEventListener('focus', () => openGrantList(true));
$('grant-box').addEventListener('click', () => { $('grant-search').focus(); openGrantList(true); });
$('grant-search').addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('grant-members').hidden) { e.preventDefault(); e.stopPropagation(); openGrantList(false); }
  if (e.key === 'Backspace' && !$('grant-search').value && grantSelected.size) {
    const last = grantMembers.filter(m => grantSelected.has(m.id)).pop();
    if (last) { grantSelected.delete(last.id); showGrantMembers(); }
  }
  if (e.key === 'ArrowDown') { const first = $('grant-members').querySelector('input:not(:disabled)'); if (first) { e.preventDefault(); openGrantList(true); first.focus(); } }
});
$('grant-members').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); openGrantList(false); $('grant-search').focus(); }
});
document.addEventListener('click', e => { if (!e.target.closest('#grant-ms')) openGrantList(false); });
$('grant-all').onclick = () => {
  grantShown().filter(grantAllowed).forEach(m => grantSelected.add(m.id));
  showGrantMembers();
};
$('grant-none').onclick = () => { grantSelected.clear(); showGrantMembers(); };
$('grant-form').elements.amount.oninput = showGrantSummary;
function resetGrantForm() {
  $('grant-form').reset();
  grantSelected.clear();
  grantMembers = [];
  $('grant-members').replaceChildren();
  $('grant-chips').replaceChildren();
  openGrantList(false);
  showGrantSummary();
}
async function renderGrant(code) {
  renderLedger(code);
  try {
    const [members] = await Promise.all([api.getAdminMembers(code), loadPortalSettings(code)]);
    if (code !== state.code) return;
    grantMembers = members;
    // People who are no longer members leave the selection.
    [...grantSelected].filter(id => !members.some(m => m.id === id && grantAllowed(m))).forEach(id => grantSelected.delete(id));
    showGrantMembers();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
// ---------- Admin > AKP: AKP to aUEC conversions ----------
let conversionAdminLoad = 0;
const conversionDate = value => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
// ----- Waiting for payment: a compact table for the column next to the settings form -----
// Member (with the date under it) | AKP | aUEC to send (with the rate under it) | note and buttons
const CONV_WAIT_COLS = [{ label: 'Member' }, { label: 'AKP', cls: 'dt-num' }, { label: 'aUEC to send', cls: 'dt-num' },
  { sr: 'Note and actions', cls: 'dt-end' }];
const convPair = (x, value) => {
  const box = dtTwo(el('strong', formatNumber(value), 'akp'), `1 : ${rateText(x.rate)}`);
  box.title = `1 AKP = ${rateText(x.rate)} aUEC`;
  return box;
};
function conversionWaitRow(x) {
  const who = dtCell(dtTwo(el('strong', x.member), dtDate(x.created_at)), '', conversionDate(x.created_at));
  const cells = [who, dtCell(formatNumber(x.amount), 'dt-num'), dtCell(convPair(x, x.result), 'dt-num dt-nowrap')];
  // Your own conversion: another admin has to review it, unless the SQL switch admin_self_conversion is on.
  const own = !!x.is_own;
  if (own && !portalSettings.admin_self_conversion) {
    cells.push(dtCell(el('small', 'Yours: another admin reviews it', 'muted'), 'dt-end'));
    return dtRow(cells);
  }
  const note = el('input', undefined, 'dt-note');
  Object.assign(note, { maxLength: 300, placeholder: 'Note to reject' });
  note.setAttribute('aria-label', `Note for the conversion of ${x.member} (required to reject)`);
  const approve = el('button', 'Approve', 'primary');
  approve.title = 'I sent the aUEC: approve';
  const reject = el('button', 'Reject');
  reject.title = 'Reject and return the AKP';
  const send = async decision => {
    if (decision === 'reject' && !note.value.trim()) {
      $('status').textContent = 'Add a note explaining the rejection.';
      note.focus();
      return;
    }
    const mine = own ? ' This is YOUR OWN conversion.' : '';
    const question = (decision === 'approve'
      ? `Confirm you sent ${formatNumber(x.result)} aUEC to ${x.member} in game? The ${formatNumber(x.amount)} AKP stay with the Org.`
      : `Reject and return ${formatNumber(x.amount)} AKP to ${x.member}?`) + mine;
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
    renderConversionsAdmin(code, true); // the row moves to the history as the server has it now
  };
  approve.onclick = () => send('approve');
  reject.onclick = () => send('reject');
  const stack = el('div', undefined, 'dt-stack');
  stack.append(note, dtButtons(approve, reject));
  if (own) stack.append(el('small', 'Yours: allowed by the SQL switch', 'muted'));
  cells.push(dtCell(stack, 'dt-end'));
  return dtRow(cells);
}
const CONV_WAIT_TEXT = 'Send the aUEC in game, then approve. Reject returns the AKP. ';
function drawConvWaitNote() {
  const note = $('conv-wait-note');
  if (note) note.textContent = CONV_WAIT_TEXT + (portalSettings.admin_self_conversion
    ? 'You can review your own (SQL switch on).'
    : 'You cannot review your own conversion.');
}
// ----- Latest conversions: a compact table with search and a status filter -----
// Member (with the date) | AKP | aUEC (with the rate) | Status (with who reviewed it and the note)
const CONV_DONE_COLS = [{ label: 'Member' }, { label: 'AKP', cls: 'dt-num' }, { label: 'aUEC', cls: 'dt-num' }, { label: 'Status' }];
const CONV_DONE_STATUS = { approved: ['Paid', 'ok'], rejected: ['Rejected', 'bad'], cancelled: ['Cancelled', ''] };
let conversionDone = []; // the history as last loaded (cleared when the session ends)
let conversionFilter = ''; // '' | approved | rejected | cancelled
let conversionTerm = '';
function conversionDoneRow(x) {
  const [text, tone] = CONV_DONE_STATUS[x.status] || [x.status, ''];
  const status = dtChip(text, tone);
  status.title = CONVERSION_STATUS[x.status] || x.status;
  const who = dtCell(dtTwo(el('strong', x.member), dtDate(x.created_at)), '', conversionDate(x.created_at));
  const noteText = x.review_note || '';
  const byText = [x.reviewer ? 'by ' + x.reviewer : '', noteText].filter(Boolean).join(' · ');
  const state = dtCell(dtTwo(status, byText), '', byText);
  return dtRow([who, dtCell(formatNumber(x.amount), 'dt-num'), dtCell(convPair(x, x.result), 'dt-num dt-nowrap'), state],
    x.status === 'approved' ? '' : 'dt-dim');
}
function buildConversionTools() {
  const box = $('conv-history-tools');
  if (!box || box.dataset.built) return;
  box.dataset.built = '1';
  const bar = el('div', undefined, 'dt-tools');
  const search = el('input');
  Object.assign(search, { type: 'search', placeholder: 'Search member or reviewer' });
  search.setAttribute('aria-label', 'Search conversions by member or reviewer');
  search.oninput = () => { conversionTerm = search.value.trim().toLowerCase(); drawConversionHistory(); };
  const seg = el('div', undefined, 'dt-seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Show conversions');
  [['', 'All'], ['approved', 'Paid'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled']].forEach(([key, label]) => {
    const b = el('button', undefined, 'dt-seg-btn');
    b.type = 'button';
    b.dataset.s = key;
    b.append(el('span', label), el('small', '', 'dt-n'));
    b.onclick = () => { conversionFilter = key; drawConversionHistory(); };
    seg.append(b);
  });
  bar.append(search, seg, el('span', '', 'dt-count'));
  box.append(bar);
}
function drawConversionHistory() {
  buildConversionTools();
  const host = $('conv-history');
  const tools = $('conv-history-tools');
  const matches = x => !conversionTerm || `${x.member} ${x.reviewer || ''}`.toLowerCase().includes(conversionTerm);
  const searched = conversionDone.filter(matches);
  const shown = searched.filter(x => !conversionFilter || x.status === conversionFilter);
  tools.hidden = !conversionDone.length;
  tools.querySelectorAll('[data-s]').forEach(b => {
    const key = b.dataset.s;
    b.setAttribute('aria-pressed', String(key === conversionFilter));
    b.querySelector('.dt-n').textContent = formatNumber(key ? searched.filter(x => x.status === key).length : searched.length);
  });
  const count = tools.querySelector('.dt-count');
  if (count) count.textContent = shown.length === conversionDone.length ? countText(conversionDone.length, 'conversion', 'conversions')
    : `${shown.length} of ${conversionDone.length}`;
  host.replaceChildren(!conversionDone.length ? el('p', 'No conversions yet.', 'muted')
    : shown.length ? dtTable(CONV_DONE_COLS, shown.map(conversionDoneRow), 'dt-scroll')
      : el('p', 'No conversion matches the search or the filter.', 'muted'));
}
// keepForm: reload only the lists (after a review), so what is being typed in the settings is not replaced.
async function renderConversionsAdmin(code, keepForm) {
  const id = ++conversionAdminLoad;
  const pending = $('conv-pending');
  if (!pending.children.length) pending.replaceChildren(loadingNode());
  const form = $('conv-settings-form');
  // The Hide / Show buttons of the form keep working while it loads.
  const controls = [...form.querySelectorAll('input, button')].filter(c => !c.closest('.af-head, .af-rail'));
  const sw = $('conv-switch');
  sw.disabled = true;
  try {
    const [settings, lists] = await Promise.all([rpc(code, 'admin_conversion_settings'), rpc(code, 'admin_conversions'), loadPortalSettings(code)]);
    if (id !== conversionAdminLoad || code !== state.code) return;
    $('conv-admin-note').hidden = true;
    drawConvWaitNote();
    controls.forEach(c => { c.disabled = false; });
    const s = (Array.isArray(settings) ? settings : []).find(x => x.direction === CONVERSION);
    convSaved = s || null;
    sw.checked = !!(s && s.enabled);
    sw.disabled = false;
    drawConvSwitch();
    if (s && !keepForm) {
      const f = form.elements;
      f.rate.value = s.rate;
      f.min_amount.value = hasPrice(s.min_amount) ? s.min_amount : '';
      f.max_amount.value = hasPrice(s.max_amount) ? s.max_amount : '';
    }
    const waiting = (lists && lists.pending) || [];
    const done = (lists && lists.history) || [];
    pending.replaceChildren(waiting.length ? dtTable(CONV_WAIT_COLS, waiting.map(conversionWaitRow), 'dt-conv')
      : el('p', 'Nothing is waiting for payment.', 'muted'));
    conversionDone = done;
    drawConversionHistory();
  } catch (err) {
    if (id !== conversionAdminLoad || code !== state.code) return;
    $('conv-admin-note').textContent = /could not find the function/i.test(err.message)
      ? 'Run azkz_install.sql in Supabase to use conversions.' : 'Could not load the conversions: ' + err.message;
    $('conv-admin-note').hidden = false;
    controls.forEach(c => { c.disabled = true; });
    convSaved = null;
    sw.checked = false;
    drawConvSwitch();
    pending.replaceChildren();
    conversionDone = [];
    $('conv-history').replaceChildren();
    $('conv-history-tools').hidden = true;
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
  // On / off is the "AKP → aUEC conversions" switch of the Wallet options bar: saving the rate does not change it.
  const on = !!(convSaved && convSaved.enabled);
  if (!await askConfirm(on ? `Save the settings? Members convert at 1 AKP = ${rateText(rate)} aUEC from now on.`
    : `Save the settings? 1 AKP = ${rateText(rate)} aUEC. Conversions stay off until you turn them on in Wallet options.`)) return;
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
// ---------- Party Logs: the logs of events and sessions sent from the desktop app ----------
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
    showDetail();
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
  box.replaceChildren(loadingNode());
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
      ? 'Party Logs are not set up in this portal yet (azkz_install.sql).' : 'Could not load: ' + err.message, 'muted'));
  }
}
// ---------- Sales to the organization ----------
let buyList = []; // what the Org is buying now: priority and mission of each item
let tradeMode = 'sell'; // 'sell' = Add to Vault (server kind 'sell'), 'buy' = Buy from Org
let tradeGroup = 'wikelo'; // tab shown in the window
let tradeCart = []; // [{ id, qty }] items chosen in the window
let auecPending = 0; // aUEC payouts waiting to be paid (only admins load it)
let auecPendingKnown = false;
function setAuecPending(n) {
  const grew = auecPendingKnown && n > auecPending;
  auecPending = n;
  auecPendingKnown = true;
  updateHeader();
  // A new one arrived while the page was open: say it once, in the live status line.
  if (grew && !(state.view === 'shop' && state.tab === 'admin_auec')) {
    $('status').textContent = n === 1 ? '1 aUEC payout is waiting in "aUEC to pay".' : `${n} aUEC payouts are waiting in "aUEC to pay".`;
  }
}
async function refreshAuecPending() {
  const code = state.code;
  if (!code || !(state.user && state.user.is_admin)) {
    if (auecPending || auecPendingKnown) { auecPending = 0; auecPendingKnown = false; updateHeader(); }
    return;
  }
  try {
    const rows = await api.getAuecPayouts(code, 'pending');
    if (code !== state.code) return;
    setAuecPending(Array.isArray(rows) ? rows.filter(x => x.status === 'pending').length : 0);
  } catch (err) { /* without the number the menu simply shows none */ }
}
// Another admin may add or pay one: look again every minute while the page is visible, and when it comes back.
setInterval(() => { if (!document.hidden && state.user) refreshAuecPending(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user) refreshAuecPending(); });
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
  // aUEC waiting to be paid (admins): the number goes next to "aUEC to pay" and adds to the "Admin" button.
  const auecN = state.user && state.user.is_admin ? auecPending : 0;
  $('auec-tab').textContent = 'aUEC to pay' + (auecN ? ' (' + auecN + ')' : '');
  const adminN = (pending ? Number(state.user.pending_reviews) : 0) + auecN;
  $('admin-nav').textContent = 'Admin' + (adminN ? ' (' + adminN + ')' : '');
  // Permissions may have changed after a refresh.
  if (state.view === 'shop') updateTabs();
}
// Reloads balance, permissions and the pending counter.
// Browsing asks for them at most every 30 s; an action that changes them calls refreshUser() directly.
let userRefreshedAt = 0;
function refreshUserSoon() { if (Date.now() - userRefreshedAt >= 30000) refreshUser(); }
async function refreshUser() {
  const code = state.code;
  userRefreshedAt = Date.now();
  try {
    const user = await api.me(code);
    if (code !== state.code) return;
    state.user = user;
    updateHeader();
    refreshAuecPending();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}
// Same rounding as the server: each line becomes whole AKP.
const lineValue = (quantity, unitPrice) =>
  Math.round(Math.round(Number(quantity) * 100) * Math.round(Number(unitPrice) * 100) / 10000);
// ---------- Add to Vault / Buy from Org: one floating window ----------
// Same order as the AzKz Vault tabs: Wikelo, Crafted, Operation.
const SELL_TABS = [['wikelo', 'Wikelo Items'], ['crafted', 'Crafted Items'], ['operation', 'Operation Assets']];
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
// ---------- Add to Vault / Buy from Org: one floating window ----------
// Two columns: the items (tabs, search, Add) and "Your order" (quantities, total, share, notes, send).
// On phones it is one column with two panes: Items | Your order.
let tradeQuery = ''; // the search text
let tradePane = 'items'; // phones: items | order
let tradeAvailable = null; // AKP the member can spend now (balance minus what is reserved); null = not loaded
const TRADE_MAX_LINES = 20;
const availableAkp = () => (tradeAvailable !== null ? tradeAvailable : Number((state.user && state.user.points_balance) || 0));
function drawTradeTotal() {
  const buying = tradeMode === 'buy';
  const total = tradeTotal();
  const auecTotal = buying ? 0 : tradeAuecTotal();
  const parts = [];
  if (total || !auecTotal) parts.push(el('span', formatNumber(total) + ' AKP', 'akp'));
  if (auecTotal) {
    if (parts.length) parts.push(el('span', ' + '));
    parts.push(el('span', formatNumber(auecTotal) + ' aUEC', 'akp'), el('span', ' (no AKP for the aUEC items)', 'muted'));
  }
  $('trade-total').replaceChildren(el('span', buying ? 'Estimated cost: ' : 'Estimated total: '), ...parts);
  // Buying: how much of the available AKP this order uses, and what is missing.
  const bal = $('trade-balance');
  bal.hidden = !buying;
  if (buying) {
    const have = availableAkp();
    const short = total > have;
    bal.classList.toggle('bad', short);
    bal.querySelector('i').style.width = Math.min(100, have > 0 ? total / have * 100 : (total ? 100 : 0)) + '%';
    $('trade-balance-text').textContent = short
      ? `You need ${formatNumber(total - have)} more AKP (you have ${formatNumber(have)} available).`
      : `You have ${formatNumber(have)} AKP available` + (total ? `: ${formatNumber(have - total)} left after this order.` : '.');
  }
  return total;
}
const TRADE_HELP = {
  buy: ['You pay the Item list price in AKP. The AKP are reserved when you send the order.',
    'You pay the Item list price in AKP. The AKP are reserved as soon as you send the order. An admin hands the items over from the Org vault and approves it: the AKP leave your balance then. Rejected or cancelled: they are released.'],
  sell: ['Only what the Org is buying is shown, at a fixed price. A reviewer confirms your delivery.',
    'Only what the Org is buying is shown. The Org pays a fixed AKP price. A reviewer confirms the delivery and enters where the items are. Quantities are whole units / SCU. Items that only have an aUEC price are paid in aUEC in game: they give no AKP.'],
};
function drawTradeShell() {
  const buying = tradeMode === 'buy';
  const help = TRADE_HELP[buying ? 'buy' : 'sell'];
  $('trade-title').textContent = buying ? 'Buy from Org' : 'Add to Vault';
  $('trade-help').textContent = help[0];
  $('trade-help-more').textContent = help[1];
  $('trade-cart-title').textContent = buying ? 'Buying' : 'Adding to the vault';
  $('trade-notes-label').textContent = buying ? 'Notes (where to meet, when you are online)' : 'Notes (quality, delivery location, availability)';
}
// Short text under the search: loading, errors, or why there is nothing to pick.
function tradeNote(text, warn) {
  $('trade-empty').textContent = text || '';
  $('trade-empty').className = warn ? 'vwarn' : 'muted';
}
// One item of the list: picture, name, tags, price and the Add button (or "Added", to take it out again).
function tradeItemRow(item, buying) {
  const inCart = tradeCart.some(c => c.id === item.id);
  const row = el('div', undefined, 'titem' + (inCart ? ' in' : ''));
  const head = el('div', undefined, 'titem-head');
  head.append(el('strong', item.item_name));
  if (item.level < 3) head.append(prioChip(item.level));
  if (item.quality_min) head.append(el('span', qualityText(item.quality_min), 'qchip'));
  if (item.mission) head.append(el('span', String(item.mission).startsWith('Restock') ? 'Restock' : 'Mission', 'mission-chip'));
  const per = perUnit(item.unit);
  const price = paysAuec(item) ? `${formatNumber(item.auec_price)} aUEC per ${per} (no AKP)` : `${amount(item.akp_price)} AKP per ${per}`;
  const info = el('div', undefined, 'titem-info');
  info.append(head, el('small', price + (buying ? ` · ${qtyText(item.stock, item.unit)} in stock` : ''), 'muted'));
  const button = el('button', inCart ? '✓ Added' : 'Add', inCart ? 'titem-on' : '');
  button.type = 'button';
  button.setAttribute('aria-pressed', String(inCart));
  button.setAttribute('aria-label', (inCart ? 'Remove ' : 'Add ') + item.item_name);
  button.title = inCart ? 'Click to take it out of the order' : '';
  button.onclick = () => toggleTradeItem(item.id);
  row.append(thumb(item), info, button);
  return row;
}
function drawTradeItems() {
  const buying = tradeMode === 'buy';
  const pool = tradePool(tradeGroup);
  const term = tradeQuery.trim().toLowerCase();
  const shown = pool.filter(i => !term || `${i.item_name} ${i.category || ''} ${i.quality_min ? qualityText(i.quality_min) : ''}`.toLowerCase().includes(term));
  tradeNote(!pool.length
    ? (buying ? 'Nothing in stock in this category.' : 'The Org is not buying anything in this category right now.')
    : !shown.length ? `No item matches "${tradeQuery.trim()}".` : '');
  $('trade-items').replaceChildren(...shown.map(i => tradeItemRow(i, buying)));
}
// One line of the order: name and tags, quantity with - / +, the value and the remove button.
function tradeLineNode(c, buying) {
  const item = tradeItem(c.id);
  const row = el('div', undefined, 'tline');
  const name = el('div', undefined, 'tline-name');
  name.append(el('strong', item ? item.item_name : 'Unknown item'));
  if (item && item.quality_min) name.append(el('span', qualityText(item.quality_min), 'qchip'));
  if (!buying && tradeLineInMission(c.id)) name.append(el('span', 'In mission', 'mission-chip'));
  const per = item ? perUnit(item.unit) : '';
  const unitText = item ? (paysAuec(item) ? `${formatNumber(item.auec_price)} aUEC per ${per}` : `${amount(item.akp_price)} AKP per ${per}`) : '';
  const value = el('span', '—', 'muted');
  const sub = el('small');
  sub.append(document.createTextNode(unitText + ' · '), value);
  const info = el('div', undefined, 'tline-info');
  info.append(name, sub);
  const qty = el('input');
  Object.assign(qty, { type: 'number', min: '1', max: '1000000', step: '1', inputMode: 'numeric', placeholder: 'Qty', value: c.qty });
  // No decimals: the keys that write them are ignored (the wheel and the arrows already move by 1).
  qty.addEventListener('keydown', e => { if (['.', ',', 'e', 'E', '+', '-'].includes(e.key)) e.preventDefault(); });
  qty.setAttribute('aria-label', 'Quantity of ' + (item ? item.item_name : ''));
  const minus = el('button', '−');
  const plus = el('button', '+');
  minus.type = plus.type = 'button';
  minus.setAttribute('aria-label', 'One less ' + (item ? item.item_name : ''));
  plus.setAttribute('aria-label', 'One more ' + (item ? item.item_name : ''));
  const step = el('div', undefined, 'tstep');
  step.append(minus, qty, plus);
  const refresh = () => {
    const q = readQty(c.qty);
    const bad = c.qty !== '' && q === null;
    const over = !!(buying && item && q && q > item.stock);
    value.textContent = q && item ? (paysAuec(item) ? formatNumber(lineAuec(q, item.auec_price)) + ' aUEC' : formatNumber(lineValue(q, item.akp_price)) + ' AKP') : bad ? 'invalid' : '—';
    if (over) value.textContent += ` · only ${amount(item.stock)} in the vault`;
    value.className = q && !over ? 'akp' : bad || over ? 'vwarn' : 'muted';
    row.classList.toggle('bad', bad || over);
    qty.setAttribute('aria-invalid', String(bad || over));
  };
  const change = () => { refresh(); drawTradeTotal(); drawTradeSubmit(); drawSharePreview(); };
  qty.addEventListener('input', () => { c.qty = qty.value; change(); });
  minus.onclick = () => { c.qty = String(Math.max(1, (readQty(c.qty) || 2) - 1)); qty.value = c.qty; change(); };
  plus.onclick = () => { c.qty = String(Math.min(1000000, (readQty(c.qty) || 0) + 1)); qty.value = c.qty; change(); };
  const remove = el('button', '✕', 'rm');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove ' + (item ? item.item_name : 'item'));
  remove.onclick = () => { tradeCart = tradeCart.filter(x => x !== c); drawTrade(); };
  row.append(info, step, remove);
  refresh();
  return row;
}
// The send button shows the total when buying, and is off while the order is empty.
function drawTradeSubmit() {
  const buying = tradeMode === 'buy';
  const total = tradeTotal();
  $('trade-submit').textContent = buying ? 'Send purchase order' + (tradeCart.length && total ? ` · ${formatNumber(total)} AKP` : '') : 'Add to Vault';
  $('trade-submit').disabled = !tradeCart.length;
}
function drawTradePane() {
  $('trade-grid').dataset.pane = tradePane;
  document.querySelectorAll('#trade-panes button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pane === tradePane)));
  $('trade-pane-count').textContent = tradeCart.length ? ` (${tradeCart.length})` : '';
}
function drawTrade() {
  drawTradeShell();
  const tabs = tradeTabs();
  if (!tabs.some(t => t[0] === tradeGroup)) tradeGroup = tabs[0][0];
  $('trade-tabs').replaceChildren(...tabs.map(([group, label]) => {
    const b = el('button', `${label} (${tradePool(group).length})`);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(group === tradeGroup));
    b.onclick = () => { tradeGroup = group; tradeQuery = ''; $('trade-search').value = ''; drawTrade(); };
    return b;
  }));
  const label = (tabs.find(t => t[0] === tradeGroup) || [0, ''])[1];
  $('trade-search').placeholder = `Search ${plural(tradePool(tradeGroup).length, 'item', 'items')} in ${label}…`;
  drawTradeItems();
  const buying = tradeMode === 'buy';
  // The chosen items, with their quantities.
  $('trade-lines').replaceChildren(...(tradeCart.length ? tradeCart.map(c => tradeLineNode(c, buying))
    : [el('p', 'Choose the items from the list: they appear here with their quantity.', 'muted')]));
  $('trade-cart-title').append(' ', el('span', String(tradeCart.length), 'tcount'));
  drawTradeTotal();
  drawTradeExtras();
  drawTradeSubmit();
  drawTradePane();
}
// Add an item to the order, or take it out when it is already there.
function toggleTradeItem(id) {
  const line = tradeCart.find(c => c.id === id);
  $('trade-msg').textContent = '';
  if (line) {
    tradeCart = tradeCart.filter(c => c !== line);
    drawTrade();
    return;
  }
  if (tradeCart.length >= TRADE_MAX_LINES) {
    $('trade-msg').textContent = 'An order can have up to 20 items.';
    return;
  }
  tradeCart.push({ id, qty: '' });
  drawTrade();
  // Wide screens: the cursor goes to the new quantity (on phones the order is another pane).
  const inputs = [...$('trade-lines').querySelectorAll('input')];
  const last = inputs[inputs.length - 1];
  if (last && last.offsetParent !== null) last.focus();
}
// opts.takeId: the take of an individual mission this delivery is for (its items are added to the order).
async function openTrade(mode, itemId, opts = {}) {
  if (!state.user || !state.user.is_member || $('trade-dialog').open) return;
  if ($('detail').open) $('detail').close();
  const code = state.code;
  tradeMode = mode;
  tradeCart = [];
  tradeQuery = '';
  tradePane = 'items';
  tradeAvailable = null;
  resetTradeExtras();
  $('trade-form').reset();
  $('trade-search').value = '';
  $('trade-msg').textContent = '';
  $('trade-help-more').hidden = true;
  $('trade-help-toggle').setAttribute('aria-expanded', 'false');
  $('trade-help-toggle').textContent = 'How it works';
  drawTradeShell();
  $('trade-items').replaceChildren(loadingNode());
  tradeNote('');
  $('trade-lines').replaceChildren();
  $('trade-submit').disabled = true;
  drawTradePane();
  $('trade-dialog').showModal();
  try {
    const [totals, buying, wallet] = await Promise.all([
      fetchVault(code),
      mode === 'sell' ? api.getBuyList(code) : Promise.resolve(buyList),
      // Buying: the AKP that can be spent now (what is reserved for other orders is not available).
      mode === 'buy' ? Promise.resolve(api.getWallet(code)).catch(() => null) : null,
    ]);
    if (code !== state.code) return;
    vaultTotals = totals;
    buyList = buying;
    tradeAvailable = wallet && wallet.available !== undefined && wallet.available !== null ? Number(wallet.available) : null;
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
    // Deliver of a general mission: every item of the mission the Org takes now, already in the order.
    if (mode === 'sell' && Array.isArray(opts.itemIds) && opts.itemIds.length) {
      const ready = opts.itemIds.map(tradeItem).filter(i => i && tradePool(i.vault_group).some(p => p.id === i.id));
      ready.forEach(i => { if (!tradeCart.some(c => c.id === i.id)) tradeCart.push({ id: i.id, qty: '' }); });
      if (ready.length) tradeGroup = ready[0].vault_group;
      if (ready.length < opts.itemIds.length) {
        tradeNote(ready.length ? 'Some items of this mission cannot be added to the vault right now.'
          : 'The items of this mission cannot be added to the vault right now.', true);
      }
    }
    if (mode === 'sell' && opts.takeId) chooseTradeMission(opts.takeId);
    // An item chosen from the vault or a mission: the order is what matters, so a phone starts on it.
    if (tradeCart.length && window.matchMedia('(max-width: 700px)').matches) tradePane = 'order';
    drawTrade();
    const qty = $('trade-lines').querySelector('input');
    if (qty && qty.offsetParent !== null) qty.focus();
  } catch (err) {
    if (code === state.code) {
      $('trade-items').replaceChildren();
      tradeNote(err.message, true);
    }
  }
}
$('trade-close').onclick = () => $('trade-dialog').close();
$('trade-search').addEventListener('input', () => { tradeQuery = $('trade-search').value; drawTradeItems(); });
$('trade-help-toggle').onclick = () => {
  const open = $('trade-help-more').hidden;
  $('trade-help-more').hidden = !open;
  $('trade-help-toggle').setAttribute('aria-expanded', String(open));
  $('trade-help-toggle').textContent = open ? 'Hide details' : 'How it works';
};
document.querySelectorAll('#trade-panes button').forEach(b => {
  b.onclick = () => { tradePane = b.dataset.pane; drawTradePane(); };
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
  if (tradeMode === 'buy' && total > availableAkp()) { msg.textContent = `Not enough AKP: this order costs ${formatNumber(total)} AKP and you have ${formatNumber(availableAkp())} available.`; return; }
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
// ---------- Purchase orders: where the items leave from (needs patch_13_purchase_stock_source.sql) ----------
// The server says what the Org vault (AzKz) and the admin hold for every line. Only the sources that can cover the whole
// order can be chosen. Without patch 13 the box stays hidden and the order is approved as before.
async function loadSaleSource(sale, box, fallback, pick) {
  const code = state.code;
  let data;
  try { data = await rpc(code, 'sale_source_options', { p_sale_id: sale.id }); } catch (err) { return; }
  if (code !== state.code || !data || !Array.isArray(data.lines) || !data.lines.length) return;
  const org = data.org_handle || 'AzKz';
  const lines = data.lines.map(l => ({ ...l, quantity: Number(l.quantity), org_stock: Number(l.org_stock), own_stock: Number(l.own_stock) }));
  const covers = key => lines.every(l => (key === 'org' ? l.org_stock : key === 'own' ? l.own_stock : l.org_stock + l.own_stock) >= l.quantity);
  const ok = { org: covers('org'), own: covers('own'), both: covers('both') };
  const choices = [['org', `${org} vault`], ['own', 'My inventory']];
  // Mixing both is only offered when neither one alone is enough.
  if (!ok.org && !ok.own && ok.both) choices.push(['both', `${org} vault first, then my inventory`]);
  const current = ok.org ? 'org' : ok.own ? 'own' : ok.both ? 'both' : null;
  const legend = el('legend', 'Take the items from');
  const group = el('div', undefined, 'sale-source-options');
  choices.forEach(([key, text]) => {
    const input = el('input');
    Object.assign(input, { type: 'radio', name: 'src-' + sale.id, value: key, checked: key === current, disabled: !ok[key] });
    input.onchange = () => { if (input.checked) pick(key); };
    const label = el('label', undefined, 'check');
    label.append(input, el('span', text), ...(ok[key] ? [] : [el('small', 'not enough for this order', 'muted')]));
    group.append(label);
  });
  const list = el('ul', undefined, 'sale-source-lines');
  lines.forEach(l => {
    const enough = l.org_stock + l.own_stock >= l.quantity;
    list.append(el('li', `${l.item_name}: needs ${formatNumber(l.quantity)} ${l.unit} · ${org} ${formatNumber(l.org_stock)} · Mine ${formatNumber(l.own_stock)}` +
      (enough ? '' : ' · not enough in total'), enough ? '' : 'vwarn'));
  });
  box.replaceChildren(legend, group, list);
  if (!current) {
    box.append(el('p', `Not enough stock to hand these items over, not even between ${org} and your own inventory. ` +
      `Move stock to ${org} first (Admin > Inventory > Move…).`, 'vwarn'));
  }
  box.hidden = false;
  fallback.hidden = true;
  pick(current, true);
}
// ---------- Review sales: one row per order; its detail (lines, stock source, location, note, buttons) opens under it ----------
// The detail is built the first time it opens (a purchase asks the server where its stock is), and one opens at a time.
const REVIEW_COLS = [{ label: 'Type' }, { label: 'From' }, { label: 'Items' }, { label: 'Total', cls: 'dt-num' },
  { label: 'Sent' }, { sr: 'Actions', cls: 'dt-end' }];
// One sub-row open at a time, in any review table (orders and party loot). Holds the function that closes it.
let reviewOpenClose = null;
function reviewTableRow({ chip, stripe, from, items, total, totalCls, sent, label, detail }) {
  const open = el('button', label || 'Review', 'primary');
  open.setAttribute('aria-expanded', 'false');
  const row = dtRow([dtCell(chip), dtCell(from), dtCell(items, 'dt-main'), dtCell(total, 'dt-num dt-nowrap ' + (totalCls || 'akp')),
    dtCell(sent, 'dt-nowrap muted'), dtCell(dtButtons(open), 'dt-end')], 'rv-row ' + stripe);
  const sub = el('tr', undefined, 'dt-sub rv-sub');
  sub.hidden = true;
  const td = el('td');
  td.colSpan = REVIEW_COLS.length;
  sub.append(td);
  let built = false;
  const close = () => {
    sub.hidden = true;
    row.classList.remove('dt-editing');
    open.setAttribute('aria-expanded', 'false');
    open.textContent = label || 'Review';
    open.className = 'primary';
    if (reviewOpenClose === close) reviewOpenClose = null;
  };
  const show = async () => {
    if (reviewOpenClose && reviewOpenClose !== close) reviewOpenClose();
    if (!built) {
      open.disabled = true;
      await reviewDeps.catch(() => null);
      open.disabled = false;
      if (built) return;
      const hide = el('button', 'Close');
      hide.type = 'button';
      hide.onclick = () => { close(); open.focus(); };
      const node = detail();
      node.classList.add('rv-detail');
      // Close sits with Approve / Reject; a detail without buttons gets its own line for it.
      const tools = [...node.querySelectorAll(':scope > .toolbar')].pop();
      if (tools) tools.append(hide);
      else {
        const bar = el('div', undefined, 'rv-close');
        bar.append(hide);
        node.append(bar);
      }
      td.append(node);
      built = true;
    }
    sub.hidden = false;
    row.classList.add('dt-editing');
    open.setAttribute('aria-expanded', 'true');
    open.textContent = 'Hide';
    open.className = '';
    reviewOpenClose = close;
    const first = td.querySelector('input:not([type=radio]):not([disabled]), select:not([disabled])');
    if (first) first.focus({ preventScroll: true });
  };
  open.onclick = () => (sub.hidden ? show() : close());
  // A click anywhere on the row (not on a button or link) opens or closes it too.
  row.addEventListener('click', e => { if (!e.target.closest('button, a, input, select, textarea')) open.click(); });
  return [row, sub];
}
// "Laranite ×40 +1 more"
const reviewItemsText = lines => {
  const list = lines || [];
  if (!list.length) return '—';
  const first = `${list[0].item_name} ×${formatNumber(list[0].quantity)}`;
  return list.length > 1 ? `${first} +${list.length - 1} more` : first;
};
function reviewSaleRow(sale) {
  const buying = sale.kind === 'buy';
  const people = (sale.participants || []).length;
  const fromSub = sale.is_own ? 'Yours' : !buying && people > 1 ? `shared · ${people} members` : '';
  const itemsSub = sale.mission ? 'Mission: ' + sale.mission.title : '';
  return reviewTableRow({
    chip: dtChip(buying ? 'Purchase' : sale.mission ? 'Mission delivery' : 'Add to Vault', buying ? 'gold' : 'info'),
    stripe: buying ? 'rv-buy' : 'rv-sell',
    from: dtTwo(sale.seller, fromSub),
    items: dtTwo(el('span', reviewItemsText(sale.lines), 'dt-clamp'), itemsSub),
    total: sale.total === null ? 'No fixed price' : saleTotalText(sale),
    totalCls: sale.total === null ? 'dt-warn' : 'akp',
    sent: dtDate(sale.created_at),
    label: sale.can_review === false ? 'View' : 'Review',
    detail: () => {
      // The row already says the type and the date: they are not repeated in the detail.
      const node = reviewCard(sale);
      const sent = new Date(sale.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
      node.querySelectorAll(':scope > p').forEach(p => {
        if (p.textContent === 'Purchase from the Org' || p.textContent === sent) p.remove();
      });
      return node;
    },
  });
}
// What the detail of an order needs besides the order (asked at the same time as the list; awaited when a row opens):
// the vault totals carry the quality each item asks for, and the settings say if an admin may approve their own order.
let reviewDeps = Promise.resolve();
async function renderReviewTable() {
  const id = ++renderId;
  const code = state.code;
  const box = $('review-list');
  reviewOpenClose = null;
  box.replaceChildren(loadingNode());
  reviewDeps = Promise.all([
    Promise.resolve(fetchVault(code)).catch(() => []), // without them the sale is shown without its quality
    loadPortalSettings(code),
  ]);
  try {
    const list = await api.getPendingSales(code);
    if (id !== renderId || code !== state.code) return;
    const head = el('div', undefined, 'dt-head');
    const title = el('h2', 'Add to Vault and purchases');
    title.append(el('span', list.length ? ' · ' + countText(list.length, 'waiting', 'waiting') : '', 'dt-count'));
    head.append(title);
    box.replaceChildren(head, list.length ? dtTable(REVIEW_COLS, list.map(reviewSaleRow), 'rv-table')
      : el('p', 'Nothing waiting for review.', 'muted'));
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}
function reviewCard(sale) {
  const buying = sale.kind === 'buy';
  // source: null until the server answers; then { choice } (choice null = nothing can cover the order)
  let source = null;
  const sourceBox = el('fieldset', undefined, 'sale-source');
  sourceBox.hidden = true;
  const note = el('input');
  note.maxLength = 500;
  const noteLabel = el('label', 'Note (required to reject)');
  noteLabel.append(note);
  // Where the items are now: required to approve a sale. They enter the Vault in your hands at that place.
  const place = el('input');
  Object.assign(place, { maxLength: 100, placeholder: 'For example: Port Tressler, Hangar 3' });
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
    if (decision === 'approve' && buying && own && !portalSettings.admin_self_review) {
      $('status').textContent = 'Another admin must hand over and approve your purchase.';
      return;
    }
    if (decision === 'approve' && buying && source && !source.choice) {
      $('status').textContent = `Not enough stock to hand these items over. Move stock to ${orgName()} first.`;
      return;
    }
    const from = !source ? `the ${orgName()} vault stock first (then yours, if ${orgName()} has not enough)`
      : source.choice === 'org' ? `the ${orgName()} vault stock`
        : source.choice === 'own' ? 'YOUR OWN inventory' : `the ${orgName()} vault stock first, then your own inventory`;
    const question = decision === 'reject' ? `Reject the ${buying ? 'purchase' : 'sale'} from ${sale.seller}?`
      : buying
        ? `Hand over these items to ${sale.seller}? They leave ${from}. ` +
          `${sale.seller} pays ${formatNumber(sale.total)} AKP, recorded to ${orgName()}.`
        : `Confirm you received everything? ${splitText(sale)} The items go to your vault stock at "${location}".` +
          (sale.mission ? ` This delivery is for the mission "${sale.mission.title}": it may complete it and pay its reward.` : '') +
          (own ? ' You are the seller: this is your own sale.' : '');
    if (!await askConfirm(question)) return;
    approve.disabled = reject.disabled = true;
    const code = state.code;
    try {
      if (decision === 'approve' && buying && source) {
        await rpc(code, 'review_sale_from', {
          p_sale_id: sale.id, p_decision: decision, p_note: note.value, p_location: null, p_source: source.choice,
        });
      } else {
        await rpc(code, 'review_sale', {
          p_sale_id: sale.id, p_decision: decision, p_note: note.value, p_location: buying ? null : location,
        });
      }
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
  if (own) parts.push(el('p', buying ? (portalSettings.admin_self_review
      ? 'This is your own purchase: the SQL switch lets you approve it. It is recorded in the Change log.'
      : 'This is your own purchase: another admin has to approve it.')
    : 'This is your own sale: you can review it yourself. It is recorded in the Change log.', 'muted'));
  if (blocked) return card(...parts);
  if (buying) {
    const fallback = el('p', `The items leave the ${orgName()} vault stock first; if it is not enough, the rest leaves your own stock.`, 'muted');
    parts.push(fallback, sourceBox);
    loadSaleSource(sale, sourceBox, fallback, (choice, first) => {
      source = { choice };
      if (first) approve.disabled = !choice;
    });
  } else parts.push(placeLabel);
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
  showDetail();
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
    showDetail();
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
let lastRenderedView = null;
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
  // Coming back to My Account draws its random missions again.
  if (state.view !== lastRenderedView) {
    if (state.view === 'home') homeRandomIds = [];
    lastRenderedView = state.view;
  }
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
  syncHandleDialog();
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
  // AKP Shop: a soft gold light from the right, over the usual background (styles.css, "AKP Shop: gold light").
  if (PAGE_MOTION) PAGE_MOTION.pageChanged();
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
    if (!e.target.closest('#who, #menu-toggle, #nav, #bell, #notification-panel, #confirm-dialog')) closeMenus();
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
  if (state.user && !selfRefreshing) refreshUserSoon();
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
  catalogLoadedAt = 0; catalogLoading = null; catalogAuxReady = false;
  missionRulesInfo = null;
  listingImages = []; listingImagesAt = 0;
  portalSettingsAt = 0; portalSettingsLoading = null; holderOptionsAt = 0; userRefreshedAt = 0;
  auecPending = 0; auecPendingKnown = false;
  adminCatalog = [];
  holderOptions = [];
  vaultRows = [];
  vaultOpen.clear();
  vaultClosed.clear();
  catalogOpen.clear();
  catalogShut.clear();
  portalSettings = { admin_self_review: false, admin_self_grant: false, admin_self_conversion: false, org_id: null, org_handle: '' };
  portalSettingsReady = false;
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
  vaultRestock = new Map();
  restockInVault = false;
  tradeMode = 'sell';
  tradeCart = [];
  resetTradeExtras();
  shareMembers = []; deliveryRows = []; auecRows = []; auecSelected.clear();
  walletSwitches = null;
  movements = [];
  movementFilter = 'all';
  homeRandomIds = [];
  vaultView.group = 'wikelo';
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
  conversionDone = []; conversionFilter = ''; conversionTerm = '';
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
  // Title (optional) and image (optional) of the new listing. The service image shows above; an own image replaces it.
  {
    const form = $('post-form');
    const imageInput = form.elements.image_url;
    const picker = listingImagePicker({ lazy: true });
    const heading = el('strong', 'Image (optional)');
    $('preview').after(heading, picker.node);
    picker.node.addEventListener('change', () => { imageInput.value = picker.value; });
    // The form is built when the page loads (no session yet): the uploaded images are asked when it is shown.
    new MutationObserver(() => { if (!form.hidden) picker.refresh(); }).observe(form, { attributes: true, attributeFilter: ['hidden'] });
    form.elements.catalog_id.addEventListener('change', () => {
      const entry = catalog.find(c => String(c.id) === form.elements.catalog_id.value);
      picker.set(picker.value, entry ? entry.image_url : '');
    });
    form.addEventListener('reset', () => setTimeout(() => { imageInput.value = ''; picker.set('', ''); }, 0));
  }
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
// ---------- First sign-in: the handle window (cannot be closed until the handle is saved) ----------
function syncHandleDialog() {
  const dialog = $('handle-dialog');
  const need = !!(state.user && state.user.needs_handle);
  if (need && !dialog.open) {
    $('handle-msg').textContent = '';
    dialog.showModal();
    $('handle-form').elements.handle.focus();
  } else if (!need && dialog.open) {
    dialog.close();
  }
}
$('handle-dialog').addEventListener('cancel', e => e.preventDefault()); // Escape does not close it
$('handle-logout').onclick = () => { $('handle-dialog').close(); $('logout').click(); };
$('handle-form').addEventListener('submit', async e => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  const code = state.code;
  $('handle-msg').textContent = 'Saving…';
  try {
    await api.setHandle(code, e.target.elements.handle.value.trim());
    await refreshUser();
    if (code !== state.code) return;
    $('status').textContent = 'Handle saved.';
    render();
  } catch (err) {
    $('status').textContent = err.message;
    $('handle-msg').textContent = err.message;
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

// ---------- Missions: reward lines and the progress of an individual mission ----------
// Under the title: the AKP the items pay (target x Add to Vault price, members see the prices) and the bonus.
// A mission with neither shows nothing.
// Patch 19: an item with NO AKP price but with an aUEC price can be part of a mission. Delivering it pays its aUEC value in
// game (Admin > aUEC to pay), on top of the reward of the mission. It adds no AKP (nor to a "Proportional" split).
// price_auec comes with every item of missions_list once patch_19_mission_items_auec.sql is installed.
const isAuecOnly = i => !!i && !hasPrice(i.price) && hasPrice(i.price_auec) && Number(i.price_auec) > 0;
function missionItemsAuec(m) {
  const only = (m.items || []).filter(i => isAuecOnly(i) && Number(i.target) > 0);
  if (!only.length) return null;
  return { total: only.reduce((sum, i) => sum + lineAuec(i.target, i.price_auec), 0), count: only.length };
}
// "25 AKP per unit", "70 aUEC per SCU (paid in game)" or "No price set".
const itemPriceText = i => (hasPrice(i.price) ? `${amount(i.price)} AKP per ${perUnit(i.unit)}`
  : isAuecOnly(i) ? `${formatNumber(i.price_auec)} aUEC per ${perUnit(i.unit)} (paid in game)` : 'No price set');
function missionItemsAkp(m) {
  const priced = (m.items || []).filter(i => hasPrice(i.price) && Number(i.target) > 0);
  if (!priced.length) return null;
  const total = priced.reduce((sum, i) => sum + Math.round(Number(i.target) * Number(i.price)), 0);
  const how = priced.length === 1 ? ` (${amount(priced[0].target)} ${priced[0].unit} × ${amount(priced[0].price)})` : ` (${priced.length} items)`;
  return { total, how, all: priced.length === (m.items || []).length };
}
function missionRewardLine(m) {
  if (!m || isRestock(m)) return null;
  const akp = Number(m.reward_akp || 0);
  const auec = Number(m.reward_auec || 0);
  const money = [akp ? formatNumber(akp) + ' AKP' : '', auec ? auecText(auec) + ' (paid in game)' : ''].filter(Boolean).join(' + ');
  const lines = [];
  const items = missionItemsAkp(m);
  if (items) {
    lines.push(['Items' + items.how, formatNumber(items.total) + ' AKP' + (isIndividual(m) ? ' per member' : '') +
      (items.all ? '' : ' (items without a price not counted)'), 'akp']);
  }
  if (isIndividual(m)) {
    const opts = [m.repeatable ? 'repeatable' : 'once per member', m.partial ? 'partial deliveries OK' : 'deliver everything at once'];
    if (m.counts_for_general === false) opts.push('does not count for general missions');
    if (Number(m.completed_times) > 0) opts.push(`you completed it ${formatNumber(m.completed_times)}×`);
    lines.push(['Bonus', (money || 'no bonus') + ' per completion', 'gold']);
    lines.push(['Individual', opts.join(' · '), '']);
  } else if (money) {
    const bonus = m.reward_mode === 'proportional'
      ? `a pool of ${money}, split by the AKP each contributor delivered` : `${money} for each contributor`;
    lines.push([m.completed_at ? '✓ Bonus paid' : 'Bonus', m.completed_at ? bonus : bonus + ', when every target is reached', 'gold']);
  }
  if (!lines.length) return null;
  const box = el('div', undefined, 'm-reward' + (isIndividual(m) ? ' individual' : ''));
  lines.forEach(([label, value, cls]) => {
    const line = el('div', undefined, 'm-reward-line');
    line.append(el('span', label, 'muted'), el('strong', value, cls));
    box.append(line);
  });
  box.title = lines.map(([label, value]) => label + ': ' + value).join('\n');
  return box;
}
// ---------- Missions: the rewards panel of the details window ----------
// One big number: what completing the mission pays. Under it, what the member has earned so far (a bar), and the
// "How is this calculated?" list with every item (quantity × price), the bonus and the total.
//  - Individual mission: the total is the AKP of the items plus the bonus, for ONE completion.
//  - General mission: the total of the items is the most that can be earned from deliveries; the bonus is apart,
//    because what a member gets from a pool depends on what the others deliver.
function missionRewardPanel(m) {
  if (!m || isRestock(m)) return null;
  const individual = isIndividual(m);
  const items = m.items || [];
  const take = individual ? m.take : null;
  const akpBonus = Number(m.reward_akp || 0);
  const auecBonus = Number(m.reward_auec || 0);
  const hasBonus = !!(akpBonus || auecBonus);
  const priced = items.filter(i => hasPrice(i.price) && Number(i.target) > 0);
  // Patch 19: the items with only an aUEC price pay that aUEC in game, as an extra.
  const auecItems = items.filter(i => isAuecOnly(i) && Number(i.target) > 0);
  const itemsAuec = auecItems.reduce((sum, i) => sum + lineAuec(i.target, i.price_auec), 0);
  if (!priced.length && !hasBonus && !auecItems.length) return null;

  // What every priced item pays, what the member has earned and what is waiting for an admin.
  const lines = priced.map(i => {
    const progress = take && (take.progress || []).find(p => p.item_id === i.item_id);
    const mine = take ? Number(progress ? progress.delivered : i.mine || 0) : Number(i.mine || 0);
    const pending = take && progress ? Number(progress.pending || 0) : 0;
    return { item: i, value: lineValue(i.target, i.price),
      earned: lineValue(Math.min(mine, Number(i.target)), i.price), waiting: pending ? lineValue(pending, i.price) : 0 };
  });
  const itemsAkp = lines.reduce((sum, l) => sum + l.value, 0);
  const earned = lines.reduce((sum, l) => sum + l.earned, 0);
  const waiting = lines.reduce((sum, l) => sum + l.waiting, 0);
  const moneyText = (akp, auec) => [akp ? formatNumber(akp) + ' AKP' : '', auec ? auecText(auec) : ''].filter(Boolean).join(' + ');

  const box = el('section', undefined, 'rw rw-e' + (individual ? ' individual' : ''));
  box.setAttribute('aria-label', 'Rewards');

  // ----- The big number -----
  const hero = el('div', undefined, 'rw-hero');
  const num = el('div', undefined, 'rw-num');
  const sub = el('small');
  if (individual) {
    hero.append(el('small', m.repeatable ? 'Completing it pays, each time' : 'Completing it pays'));
    const totalAkp = itemsAkp + akpBonus;
    const totalAuec = auecBonus + itemsAuec;
    if (totalAkp) num.append(el('span', formatNumber(totalAkp) + ' AKP', 'akp'));
    if (totalAkp && totalAuec) num.append(el('span', '+', 'rw-plus'));
    if (totalAuec) num.append(el('span', auecText(totalAuec), 'gold'));
    sub.textContent = [itemsAkp ? `${formatNumber(itemsAkp)} AKP from the items` : '', akpBonus ? `${formatNumber(akpBonus)} AKP bonus` : '',
      itemsAuec ? `${formatNumber(itemsAuec)} aUEC from the items` : '', auecBonus ? `${formatNumber(auecBonus)} aUEC bonus` : ''].filter(Boolean).join(' + ') +
      (totalAuec ? ' · aUEC paid in game' : '');
  } else {
    const heroItems = itemsAkp || itemsAuec; // what the deliveries pay: AKP, aUEC (aUEC-only items) or both
    hero.append(el('small', heroItems ? 'Every approved delivery pays, up to' : (m.completed_at ? 'Completion bonus' : 'Completing the mission pays')));
    if (itemsAkp) num.append(el('span', formatNumber(itemsAkp) + ' AKP', 'akp'));
    if (itemsAkp && itemsAuec) num.append(el('span', '+', 'rw-plus'));
    if (itemsAuec) num.append(el('span', auecText(itemsAuec), 'gold'));
    if (!heroItems) num.append(el('span', moneyText(akpBonus, auecBonus), 'akp'));
    if (heroItems && hasBonus) {
      const who = m.reward_mode === 'proportional' ? 'a pool, split by the AKP each contributor delivered' : 'for each contributor';
      sub.textContent = `${m.completed_at ? '✓ Bonus paid' : 'Plus the completion bonus'}: ${moneyText(akpBonus, auecBonus)} · ${who}` + (auecBonus ? ' · aUEC paid in game' : '');
    } else if (!heroItems) {
      sub.textContent = (m.reward_mode === 'proportional' ? 'a pool, split by the AKP each contributor delivered' : 'for each contributor') +
        (m.completed_at ? ' · paid' : ', when every target is reached');
    } else if (itemsAuec) {
      sub.textContent = 'The aUEC of the aUEC-only items are paid in game, on top of the mission reward';
    }
  }
  hero.append(num);
  if (sub.textContent) hero.append(sub);
  box.append(hero);

  // ----- Earned so far -----
  if (priced.length && (m.in_progress || earned)) {
    const bar = el('div', undefined, 'rw-bar');
    const head = el('div', undefined, 'rw-bar-head');
    head.append(el('span', 'Earned so far'), el('strong', `${formatNumber(earned)} / ${formatNumber(itemsAkp)} AKP`, 'akp'));
    const meter = el('progress');
    meter.max = Math.max(1, itemsAkp);
    meter.value = Math.min(earned, itemsAkp);
    meter.setAttribute('aria-label', `AKP earned from the items: ${formatNumber(earned)} of ${formatNumber(itemsAkp)}`);
    bar.append(head, meter);
    if (waiting) bar.append(el('small', `${formatNumber(waiting)} AKP waiting for an admin`, 'muted'));
    box.append(bar);
  }

  // ----- How is this calculated? -----
  const how = el('details', undefined, 'rw-how');
  how.append(el('summary', 'How is this calculated?'));
  const body = el('div', undefined, 'rw-how-body');
  lines.forEach(l => {
    const row = el('div', undefined, 'rw-line');
    row.append(el('span', l.item.name),
      el('span', `${amount(l.item.target)} ${l.item.unit} × ${amount(l.item.price)} AKP`, 'rw-calc muted'),
      el('strong', formatNumber(l.value) + ' AKP', 'akp rw-val'));
    body.append(row);
  });
  if (lines.length > 1) {
    const row = el('div', undefined, 'rw-line rw-sumrow');
    row.append(el('span', individual ? 'Items total' : 'All the items together'), el('span'), el('strong', formatNumber(itemsAkp) + ' AKP', 'akp rw-val'));
    body.append(row);
  }
  auecItems.forEach(i => {
    const row = el('div', undefined, 'rw-line');
    row.append(el('span', i.name),
      el('span', `${amount(i.target)} ${i.unit} × ${formatNumber(i.price_auec)} aUEC`, 'rw-calc muted'),
      el('strong', auecText(lineAuec(i.target, i.price_auec)) + ' (paid in game)', 'gold rw-val'));
    body.append(row);
  });
  if (hasBonus) {
    const row = el('div', undefined, 'rw-line');
    const when = individual ? (m.repeatable ? 'each time you deliver everything' : 'once, when you deliver everything')
      : (m.completed_at ? 'paid' : 'when every target is reached');
    row.append(el('span', m.completed_at && !individual ? '✓ Bonus paid' : 'Completion bonus'), el('span', when, 'rw-calc muted'),
      el('strong', moneyText(akpBonus, auecBonus) + (auecBonus ? ' (paid in game)' : ''), 'gold rw-val'));
    body.append(row);
  }
  if (individual) {
    const row = el('div', undefined, 'rw-line rw-sumrow');
    row.append(el('span', m.repeatable ? 'Total, each time' : 'Total'), el('span'),
      el('strong', moneyText(itemsAkp + akpBonus, auecBonus + itemsAuec), 'rw-val'));
    body.append(row);
  }
  if (items.some(i => !hasPrice(i.price) && !isAuecOnly(i))) body.append(el('p', 'Items without a price are not counted.', 'muted rw-note'));
  how.append(body);
  box.append(how);

  // ----- Rules of an individual mission -----
  if (individual) {
    const opts = [m.repeatable ? 'Repeatable' : 'Once per member', m.partial ? 'Partial deliveries OK' : 'Deliver everything at once'];
    if (m.counts_for_general === false) opts.push('Does not count for general missions');
    if (Number(m.completed_times) > 0) opts.push(`You completed it ${formatNumber(m.completed_times)}×`);
    const chips = el('div', undefined, 'rw-chips');
    opts.forEach(t => chips.append(el('span', t, 'rw-chip')));
    box.append(chips);
  }
  return box;
}
// Individual mission: each member has their own progress (in m.take). Without a take it shows what is asked.
function individualGoalRow(m, i, forMember) {
  const row = el('div', undefined, 'goal');
  const label = el('div', undefined, 'goal-label');
  const progress = m.take && (m.take.progress || []).find(p => p.item_id === i.item_id);
  if (!m.take) {
    label.append(el('span', i.name), el('span', `${amount(i.target)} ${i.unit}` + (forMember === true ? '' : ' per member')));
    row.append(label);
    if (forMember === true) row.append(el('small', (hasPrice(i.price) || isAuecOnly(i) ? itemPriceText(i) + ' · ' : '') +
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
    row.append(el('small', 'Your progress' + (pending ? ` · ${qtyText(pending, i.unit)} waiting for an admin` : '') +
      (hasPrice(i.price) || isAuecOnly(i) ? ' · ' + itemPriceText(i) : ''), 'muted'));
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
  // Individual reward: an amount box works only while its currency is ticked.
  f.i_akp.disabled = !f.i_akp_on.checked;
  f.i_auec.disabled = !f.i_auec_on.checked;
  drawMissionExtras();
}
// "No deadline": the end is not asked (the mission is saved with the end of 2099).
function drawDeadline() {
  const f = $('mission-form').elements;
  const none = f.no_deadline.checked;
  f.ends_at.disabled = none;
  f.ends_at.required = !none;
  $('mission-dl-note').textContent = none
    ? 'It stays open until you close it.'
    : 'When the date passes it shows as Ended for admins and is hidden from members. It is never deleted.';
}
// New mission: it starts now unless the admin chooses another time.
function startNewMissionDates() {
  const f = $('mission-form').elements;
  if (!f.starts_at.value) f.starts_at.value = toInput(new Date());
  drawDeadline();
}
// Cooldown (patch 22) and rotation set (patch 23): shown only when the server has them.
function drawMissionExtras() {
  const f = $('mission-form').elements;
  const individual = f.m_kind.value === 'individual';
  const rules = !!missionRulesInfo;
  const rotation = !!(missionRulesInfo && missionRulesInfo.rotation);
  $('mset-cooldown').hidden = !(rules && individual && f.i_repeatable.checked);
  $('mset-set-wrap').hidden = !(rotation && individual);
  $('mset-set-note').hidden = $('mset-set-wrap').hidden;
  const n = Number(f.i_cd_n.value) || 0;
  const hours = f.i_cd_u.value === 'd' ? n * 24 : n;
  $('mset-cd-note').textContent = hours > 0
    ? `A member can take it again ${cooldownLabel(hours)} after completing it.`
    : 'No cooldown: a member can repeat it right away.';
}
// What to send to the server besides the settings: only what changed. { cooldown, set } (null = nothing) | { error }
function readMissionExtras(target) {
  const none = { cooldown: null, set: null };
  const rules = missionRulesInfo;
  if (!rules || $('mission-settings').disabled) return none;
  const f = $('mission-form').elements;
  const individual = f.m_kind.value === 'individual';
  let cooldown = 0;
  if (individual && f.i_repeatable.checked) {
    const n = Number(f.i_cd_n.value || 0);
    if (!Number.isInteger(n) || n < 0 || n > 999) return { error: 'The cooldown must be a whole number from 0 to 999.' };
    cooldown = f.i_cd_u.value === 'd' ? n * 24 : n;
    if (cooldown > 8760) return { error: 'The cooldown cannot be longer than a year (365 days).' };
  }
  const set = individual && rules.rotation ? f.i_set.value : '';
  return {
    cooldown: cooldown !== (Number(target.cd) || 0) ? cooldown : null,
    set: rules.rotation && set !== (target.set || '') ? set : null,
  };
}
async function saveMissionExtras(code, id, extras) {
  try {
    if (extras.cooldown !== null) await api.saveMissionCooldown(code, id, extras.cooldown);
    if (extras.set !== null) await api.saveMissionSet(code, id, extras.set);
  } catch (err) {
    throw new Error('The mission was saved, but its ' + (extras.set !== null && extras.cooldown === null ? 'rotation set' : 'cooldown / set') + ' was not: ' +
      (missingFn(err) ? PATCH22 + ' (the set needs patch 23)' : err.message));
  }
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
  // Individual: each currency has its own box. A new mission starts with AKP ticked.
  const ind = kind === 'individual';
  f.i_akp_on.checked = ind ? !!akp || !auec : true;
  f.i_auec_on.checked = ind && !!auec;
  f.i_akp.value = ind ? akp : '';
  f.i_auec.value = ind ? auec : '';
  f.i_repeatable.checked = !!(m && m.repeatable);
  f.i_partial.checked = !!(m && m.partial);
  f.i_counts.checked = !(m && m.counts_for_general === false);
  // Cooldown: shown in days when it is a whole number of days.
  const hours = m ? Number(m.cooldown_hours) || 0 : 0;
  f.i_cd_u.value = hours >= 24 && hours % 24 === 0 ? 'd' : 'h';
  f.i_cd_n.value = String(f.i_cd_u.value === 'd' ? hours / 24 : hours);
  f.i_set.value = m && m.rotation_set ? m.rotation_set : '';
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
    const akpOn = f.i_akp_on.checked;
    const auecOn = f.i_auec_on.checked;
    if (!akpOn && !auecOn) return { error: 'Tick the bonus reward of the individual mission: AKP, aUEC or both.' };
    const akp = akpOn ? wholeText(f.i_akp.value) : '';
    const auec = auecOn ? wholeText(f.i_auec.value) : '';
    if (akpOn && !isWhole(akp, 1e9)) return { error: 'Enter the AKP bonus reward as a whole number (or untick AKP).' };
    if (auecOn && !isWhole(auec, 1e12)) return { error: 'Enter the aUEC bonus reward as a whole number (or untick aUEC).' };
    return { value: {
      kind: 'individual', reward_akp: akp, reward_auec: auec,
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
['m_kind', 'g_mode'].forEach(name => {
  document.querySelectorAll(`#mission-form [name="${name}"]`).forEach(r => r.addEventListener('change', drawMissionSettings));
});
['i_akp_on', 'i_auec_on'].forEach(name => {
  msetForm()[name].addEventListener('change', () => {
    drawMissionSettings();
    const box = msetForm()[name === 'i_akp_on' ? 'i_akp' : 'i_auec'];
    if (!box.disabled) box.focus();
  });
});
msetForm().g_reward.addEventListener('change', drawMissionSettings);
['i_repeatable', 'i_cd_n', 'i_cd_u'].forEach(name => ['input', 'change'].forEach(ev => msetForm()[name].addEventListener(ev, drawMissionExtras)));
msetForm().no_deadline.addEventListener('change', drawDeadline);
drawDeadline();

// ---------- Admin > Missions > Results: takes and rewards paid ----------
function reportExtras(r) {
  const parts = [];
  const takes = r.takes || [];
  if (r.kind === 'individual') {
    parts.push(el('h3', `Members who took it (${takes.length})`));
    if (!takes.length) parts.push(el('p', 'Nobody took this mission yet.', 'muted'));
    takes.forEach(t => {
      const row = el('div', undefined, 'mr-row mr-take');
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
      const row = el('div', undefined, 'mr-row mr-paid');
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

// ---------- Admin > AKP: Wallet options bar (Send AKP and AKP → aUEC switches) ----------
let convSaved = null; // the conversion settings as saved in the server (null = never saved or not loaded)
function drawWalletState(box) {
  const tag = box.closest('.wb-switch') && box.closest('.wb-switch').querySelector('.wb-state');
  if (tag) tag.textContent = box.checked ? 'On' : 'Off';
}
function drawConvSwitch() {
  const sw = $('conv-switch');
  drawWalletState(sw);
  $('conv-admin').classList.toggle('conv-off', !sw.checked);
}
// Saves on / off at once, with the rate and limits that are already saved (not the ones being typed in the form).
$('conv-switch').addEventListener('change', async () => {
  const sw = $('conv-switch');
  const on = sw.checked;
  const back = () => { sw.checked = !on; drawConvSwitch(); };
  if (!convSaved || !hasPrice(convSaved.rate) || Number(convSaved.rate) <= 0) {
    back();
    $('feature-msg').textContent = 'Save a rate in "Conversion settings" first, then turn conversions on.';
    $('status').textContent = $('feature-msg').textContent;
    return;
  }
  if (!await askConfirm(on ? `Turn ON AKP to aUEC conversions? Members can convert at 1 AKP = ${rateText(convSaved.rate)} aUEC.`
    : 'Turn OFF AKP to aUEC conversions? Members cannot start new ones. Conversions already waiting can still be approved or rejected.')) { back(); return; }
  sw.disabled = true;
  drawConvSwitch();
  const code = state.code;
  try {
    await rpc(code, 'save_conversion_settings', { p_direction: CONVERSION, p_enabled: on,
      p_rate: String(convSaved.rate), p_min: hasPrice(convSaved.min_amount) ? String(convSaved.min_amount) : '',
      p_max: hasPrice(convSaved.max_amount) ? String(convSaved.max_amount) : '' });
    if (code !== state.code) return;
    convSaved = { ...convSaved, enabled: on };
    $('feature-msg').textContent = on ? 'AKP to aUEC conversions on.' : 'AKP to aUEC conversions off.';
    $('status').textContent = $('feature-msg').textContent;
    renderConversionsAdmin(code, true); // keeps what is being typed in the form
  } catch (err) {
    back();
    if (code === state.code) $('feature-msg').textContent = 'Not changed: ' + err.message;
  } finally {
    sw.disabled = false;
  }
});
async function renderFeatureSwitches(code) {
  const box = $('transfers-switch');
  box.disabled = true;
  $('feature-msg').textContent = '';
  try {
    const s = await api.getFeatureSwitches(code);
    if (code !== state.code) return;
    box.checked = !!s.transfers_enabled;
    box.disabled = false;
    drawWalletState(box);
  } catch (err) {
    if (code === state.code) $('feature-msg').textContent = missingFn(err) ? PATCH06 : 'Could not load: ' + err.message;
  }
}
$('transfers-switch').addEventListener('change', async () => {
  const box = $('transfers-switch');
  const on = box.checked;
  if (!await askConfirm(on ? 'Turn ON "Send AKP"? Members can send AKP to each other again.'
    : 'Turn OFF "Send AKP"? It is hidden in the wallet and the server refuses new transfers.')) { box.checked = !on; drawWalletState(box); return; }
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
    drawWalletState(box);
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
  $('admin-deliveries-list').replaceChildren(loadingNode());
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
  $('admin-deliveries-list').replaceChildren(shown.length ? dtTable(DELIVERY_COLS, shown.map(deliveryRow), 'dt-deliveries')
    : el('p', deliveryRows.length ? 'Nothing matches the filters.' : 'No approved deliveries in this period.', 'muted'));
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
  $('admin-auec-list').replaceChildren(loadingNode());
  try {
    const rows = await api.getAuecPayouts(code, auecStatus);
    if (id !== auecLoad || code !== state.code) return;
    auecRows = Array.isArray(rows) ? rows : [];
    if (auecStatus === 'pending') setAuecPending(auecRows.filter(x => x.status === 'pending').length);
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
  $('admin-auec-list').replaceChildren(auecRows.length ? dtTable(AUEC_COLS, auecRows.map(auecRow), 'dt-auec')
    : el('p', auecStatus === 'pending' ? 'Nothing to pay right now.' : 'Nothing here yet.', 'muted'));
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
window.AzKzApp = { state, render, startDiscordLogin, upcomingEvents }; // read by ui.js and the Landing part below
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
// Each section uses its OWN image (bg-<section>.webp) and its OWN clip, with the same name (bg-<section>.webm).
// A section without a clip just keeps its image: media/background.webm is only the clip of Landing and About us.
// A section without an image uses media/background.webp.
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
  // A section only plays ITS clip (media/bg-<section>.webm). If that file does not exist, the video stays hidden and the
  // section keeps its own image: it never borrows another section's video.
  function loadClip(key) {
    const url = clipOf(key);
    if (missing.has(url)) { video.classList.remove('ready'); videoKey = null; return; }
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
    missing.add(bad); // not asked again; the image of the section stays
    videoKey = null;
  });
  function apply() {
    toggle.textContent = paused ? 'Play background' : 'Pause background';
    if (paused) { video.pause(); video.classList.remove('ready'); return; }
    loadClip(current || 'default');
  }
  setBackground = key => {
    key = key || 'default';
      // The overlay follows the same section as the still image and video, including the Missions dialog.
      const backdrop = document.querySelector('.backdrop');
      if (backdrop) backdrop.dataset.tint = key;
    if (key === current) return;
    current = key;
    const id = ++ticket;
    showStill(key, id);
    if (!paused) loadClip(key);
  };
  // A tab in the background does not spend CPU / GPU on the video.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) video.pause();
    else if (!paused && video.getAttribute('src')) video.play().catch(() => {});
  });
  toggle.onclick = () => {
    paused = !paused;
    try { localStorage.setItem('portal_motion', paused ? 'off' : 'on'); } catch (e) { /* ignore */ }
    apply();
  };
  setBackground(backgroundKey());
  apply();
})();
;

// ---------- Smooth folding: every panel, menu and row that opens or closes moves for .2 s (like the Admin sidebar) ----------
// The code keeps showing and hiding things with the "hidden" attribute (and <details>), exactly as before; this part
// watches those changes and animates them. "hidden" stays truthful the whole time: while something closes, it is kept
// on screen with an inline display until its animation ends. Turned off when the system asks for reduced motion.
(() => {
  const MS = 200;
  const EASE = 'ease';
  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // What folds, and how: block = height + fade, pop = a menu that drops down, row = a detail row of a table.
  const KINDS = [
    ['pop', '#notification-panel, #brand-menu, #grant-members'],
    ['row', 'tr.dt-sub'],
    ['block', '.vgrp > .vrows, .restock-body, #tools-list, #trade-help-more, #share-panel, #login, #manual-login, ' +
      '#mset-general-reward, #auec-pay-form'],
  ];
  const kindOf = node => {
    if (!(node instanceof HTMLElement)) return null;
    const k = KINDS.find(([, sel]) => node.matches(sel));
    return k ? k[0] : null;
  };
  const stop = node => {
    if (node.__fold) { node.__fold.cancel(); node.__fold = null; }
    node.style.removeProperty('display');
    node.style.removeProperty('overflow');
    node.style.removeProperty('pointer-events');
  };
  // A detail row of a table cannot change height by itself: its cell content goes into one box that can.
  const rowBox = tr => {
    const td = tr.firstElementChild;
    if (!td) return null;
    let box = td.firstElementChild;
    if (!(box && box.classList.contains('fold-box') && td.children.length === 1)) {
      box = el('div', undefined, 'fold-box');
      const pad = getComputedStyle(td);
      box.style.padding = `${pad.paddingTop} ${pad.paddingRight} ${pad.paddingBottom} ${pad.paddingLeft}`;
      const focused = td.contains(document.activeElement) ? document.activeElement : null;
      box.append(...td.childNodes);
      td.style.padding = '0';
      td.append(box);
      if (focused) focused.focus({ preventScroll: true }); // moving an element drops its focus
    }
    return box;
  };
  const blockFrames = (node, height) => {
    const cs = getComputedStyle(node);
    const full = { height: height + 'px', opacity: 1, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom,
      marginTop: cs.marginTop, marginBottom: cs.marginBottom };
    const zero = { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', marginBottom: '0px' };
    return [zero, full];
  };
  const POP = [{ opacity: 0, transform: 'translateY(-6px) scale(.98)' }, { opacity: 1, transform: 'none' }];

  function open(node, kind) {
    stop(node);
    node.__foldDisplay = getComputedStyle(node).display;
    if (kind === 'pop') { node.__fold = node.animate(POP, { duration: 150, easing: 'ease-out' }); return; }
    const target = kind === 'row' ? rowBox(node) : node;
    if (!target) return;
    const h = target.getBoundingClientRect().height;
    target.style.overflow = 'hidden';
    const anim = target.animate(blockFrames(target, h), { duration: MS, easing: EASE });
    node.__fold = anim;
    anim.onfinish = anim.oncancel = () => { target.style.removeProperty('overflow'); if (node.__fold === anim) node.__fold = null; };
  }
  // Called right after "hidden" was set: the element is put back on screen (inline display) only while it folds.
  function close(node, kind) {
    stop(node);
    node.removeAttribute('hidden');
    const display = getComputedStyle(node).display;
    const target = kind === 'row' ? rowBox(node) : node;
    const h = target ? target.getBoundingClientRect().height : 0;
    node.setAttribute('hidden', '');
    if (!target || !h) return;
    node.style.setProperty('display', display === 'none' ? (node.__foldDisplay || 'block') : display, 'important');
    node.style.setProperty('pointer-events', 'none');
    if (kind !== 'pop') target.style.overflow = 'hidden';
    const anim = kind === 'pop'
      ? node.animate([...POP].reverse(), { duration: 120, easing: 'ease-in' })
      : target.animate(blockFrames(target, h).reverse(), { duration: MS, easing: EASE });
    node.__fold = anim;
    anim.onfinish = () => {
      if (node.__fold !== anim) return;
      node.__fold = null;
      node.style.removeProperty('display');
      node.style.removeProperty('pointer-events');
      target.style.removeProperty('overflow');
    };
  }
  // <details>: opens from the height of its summary; closing is animated first and then really closes.
  const closedHeight = d => {
    const s = d.querySelector(':scope > summary');
    if (!s) return 0;
    const cs = getComputedStyle(d);
    return s.getBoundingClientRect().height + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) +
      parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
  };
  function openDetails(d) {
    if (d.__fold) d.__fold.cancel();
    const from = closedHeight(d);
    const to = d.getBoundingClientRect().height;
    if (to <= from) return;
    d.style.overflow = 'hidden';
    const anim = d.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: MS, easing: EASE });
    d.__fold = anim;
    anim.onfinish = anim.oncancel = () => { d.style.removeProperty('overflow'); if (d.__fold === anim) d.__fold = null; };
  }
  document.addEventListener('click', e => {
    const s = e.target.closest('summary');
    const d = s && s.parentElement;
    if (!d || d.tagName !== 'DETAILS' || !d.open || reduced() || e.defaultPrevented) return;
    e.preventDefault();
    if (d.__fold) d.__fold.cancel();
    const from = d.getBoundingClientRect().height;
    d.style.overflow = 'hidden';
    const anim = d.animate([{ height: from + 'px' }, { height: closedHeight(d) + 'px' }], { duration: MS, easing: EASE });
    d.__fold = anim;
    anim.onfinish = () => { d.__fold = null; d.style.removeProperty('overflow'); d.open = false; };
  }, true);

  // Only "hidden" and "open" are watched in the whole page (class changes happen all the time and are not needed).
  const obs = new MutationObserver(records => {
    if (reduced()) return;
    records.forEach(r => {
      const node = r.target;
      if (r.attributeName === 'open') {
        if (node.tagName === 'DETAILS' && node.open) openDetails(node);
        return;
      }
      const kind = kindOf(node);
      if (!kind || !node.isConnected) return;
      const nowHidden = node.hasAttribute('hidden');
      const wasHidden = r.oldValue !== null;
      if (nowHidden === wasHidden) return;
      if (nowHidden) close(node, kind); else open(node, kind);
    });
    obs.takeRecords(); // the changes made here to measure are not animations
  });
  obs.observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'open'] });

  // The phone menu opens with a class: only that element's class is watched.
  const nav = $('nav');
  const navMenu = () => window.matchMedia('(max-width: 700px)').matches;
  if (nav) {
    new MutationObserver(records => {
      if (reduced() || !navMenu()) return;
      const r = records[records.length - 1];
      const isOpen = nav.classList.contains('open');
      const was = /(^|\s)open(\s|$)/.test(records[0].oldValue || '');
      if (isOpen && !was) open(nav, 'pop');
      else if (!isOpen && was) {
        stop(nav);
        nav.style.setProperty('display', 'flex', 'important');
        const anim = nav.animate([...POP].reverse(), { duration: 120, easing: 'ease-in' });
        nav.__fold = anim;
        anim.onfinish = () => { if (nav.__fold === anim) { nav.__fold = null; nav.style.removeProperty('display'); } };
      }
      void r;
    }).observe(nav, { attributes: true, attributeOldValue: true, attributeFilter: ['class'] });
  }
})();

// ---------- Page changes: a short, clean fade when the page or the Admin tab changes ----------
// Only the new content fades in (opacity, .15 s). Lists load exactly as always: "Loading…", then the data as soon as
// it arrives, with a .18 s fade of the whole list at that moment (no simulated loading). Images are lazy and fade in
// when they arrive (see image()). Reduced motion (system setting): no fades.
PAGE_MOTION = (() => {
  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lastKey = null;
  const panelsOf = page => [...page.querySelectorAll(':scope [id$="-panel"]:not([hidden]), :scope #shop-list:not([hidden]),' +
    ' :scope #review-list:not([hidden]), :scope #post-form:not([hidden])')]
    .filter(n => n.closest('[data-page]') === page);
  function pageChanged() {
    const key = state.view + (state.view === 'shop' ? '|' + state.tab : '');
    if (key === lastKey) return;
    const viewChanged = !lastKey || lastKey.split('|')[0] !== state.view;
    lastKey = key;
    if (reduced()) return;
    const page = document.querySelector(`[data-page="${state.view}"]`);
    if (!page || page.hidden) return;
    (viewChanged ? [page] : panelsOf(page))
      .forEach(n => n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' }));
  }
  // A list whose "Loading…" line is replaced by its data fades in as a whole (.18 s): no waiting, nothing staggered.
  // It covers every list of the portal, My Account included (summary, missions, events, movements, wallet).
  new MutationObserver(records => {
    if (reduced()) return;
    const boxes = new Set();
    records.forEach(r => {
      if ([...r.removedNodes].some(n => n instanceof HTMLElement && n.classList.contains('loading-line')) &&
        [...r.addedNodes].some(n => n instanceof HTMLElement && !n.classList.contains('loading-line'))) boxes.add(r.target);
    });
    boxes.forEach(box => box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' }));
  }).observe(document.body, { subtree: true, childList: true });
  return { pageChanged };
})();

// ===================================== Party loot and game links =====================================
try {
// Party loot in the website (server: azkz_install.sql).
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
    // The links exist only once azkz_install.sql is installed: its answers carry the game id of each player.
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
    Object.assign(place, { maxLength: 100, placeholder: 'For example: Port Tressler, Hangar 3' });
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
    review.list.replaceChildren(loadingNode());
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
      const members = Array.isArray(portalMembers) ? portalMembers : [];
      // The same table as the orders above; the review form of each loot opens under its row.
      review.list.replaceChildren(items.length ? dtTable(REVIEW_COLS, items.map(x => reviewTableRow({
        chip: dtChip('Party loot', 'loot'),
        stripe: 'rv-loot',
        from: dtTwo(x.submitter || x.organizer || '—', [x.source === 'app' ? 'Desktop app' : 'Website',
          countText((x.members || []).length, 'member', 'members')].join(' · ')),
        items: dtTwo(el('span', reviewItemsText(x.lines), 'dt-clamp'), x.all_priced ? '' : 'some items have no price'),
        total: formatNumber(x.suggested_akp || 0) + ' AKP',
        sent: dtDate(x.created_at),
        detail: () => reviewCard(x, members),
      })), 'rv-table') : make('p', 'No party loot waiting for review.', 'muted'));
    } catch (err) {
      if (id !== reviewLoad || code !== appState().code) return;
      review.list.replaceChildren(make('p', notInstalled(err)
        ? 'Party loot is not set up in this portal yet (azkz_install.sql).'
        : 'Could not load: ' + err.message, 'muted'));
    }
  }
  // ---------- Admin > Members: the game links ----------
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
    links.list.replaceChildren(loadingNode());
    try {
      const data = await rpc(code, 'game_links_list');
      if (id !== linkLoad || code !== appState().code) return;
      linkData = Array.isArray(data) ? data : [];
      drawLinks();
    } catch (err) {
      if (id !== linkLoad || code !== appState().code) return;
      links.list.replaceChildren(make('p', notInstalled(err)
        ? 'Game links are not set up in this portal yet (azkz_install.sql).' : 'Could not load: ' + err.message, 'muted'));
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
} catch (err) { console.error('[party loot]', err); }

// ===================================== Landing and About us =====================================
try {
// Public pages: Landing (for visitors) and About us. Texts, links and media come from org.js (ORG).
// It uses state, render, startDiscordLogin and upcomingEvents (defined above), only when a page is drawn.
(function () {
  const byId = id => document.getElementById(id);
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const P = () => (ORG.pages || {});

  // ----- small builders. User text is always inserted as text, never as HTML. -----
  function h(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function add(parent, ...kids) { kids.filter(Boolean).forEach(k => parent.append(k)); return parent; }
  // "**bold**" segments become <strong>.
  function rich(tag, cls, text) {
    const n = h(tag, cls);
    String(text || '').split('**').forEach((part, i) => {
      if (!part) return;
      if (i % 2) n.append(h('strong', '', part)); else n.append(part);
    });
    return n;
  }
  function head(eyebrow, title, text) {
    const box = h('div', 'lp-head');
    add(box, eyebrow ? h('p', 'lp-eyebrow', eyebrow) : null, h('h2', '', title), text ? h('p', '', text) : null);
    return box;
  }
  const section = (id, ...kids) => {
    const outer = h('div', 'lp-block');
    if (id) outer.id = id;
    outer.append(add(h('div', 'lp-in'), ...kids));
    return outer;
  };

  // Only files in img/ or media/, or https links.
  const MEDIA_RE = /^(img|media)\/[A-Za-z0-9_-]+\.(webp|png|jpe?g|svg|webm|mp4)$/i;
  function src(value) {
    const url = String(value || '').trim();
    if (MEDIA_RE.test(url)) return url;
    return /^https:\/\/\S+$/i.test(url) ? url : null;
  }
  const isVideo = url => /\.(webm|mp4)(\?.*)?$/i.test(url);
  const httpsUrl = url => (/^https:\/\/\S+$/i.test(url || '') ? url : null);

  function link(url, text, cls) {
    if (!httpsUrl(url)) return null;
    const a = h('a', 'lp-btn ' + (cls || ''), text);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function signInButton(cls) {
    const b = h('button', 'lp-btn lp-discord ' + (cls || ''), 'Sign in with Discord');
    b.type = 'button';
    b.dataset.lpVisitor = '';
    b.onclick = () => startDiscordLogin();
    return b;
  }
  function ctaRow(big) {
    const cls = big ? 'lp-big' : '';
    const row = h('div', 'lp-cta');
    return add(row, signInButton(cls),
      link(ORG.discordInvite, 'Join Discord ↗', cls),
      link(ORG.spectrumUrl || ORG.rsiOrgUrl, 'Join Org ↗', cls));
  }

  // ----- logo: one file feeds the header and the big title -----
  const HEX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><polygon points="12,2.5 20.5,7.25 20.5,16.75 12,21.5 3.5,16.75 3.5,7.25"/></svg>';
  function logo(cls) {
    const box = h('span', 'lp-logo ' + (cls || ''));
    const ph = h('span', 'lp-logo-ph');
    ph.insertAdjacentHTML('afterbegin', HEX);
    if (ORG.slotHints && !(cls || '').includes('lp-logo-sm')) ph.append(h('span', 'lp-hint', 'logo'));
    box.append(ph);
    const url = src(ORG.logo);
    if (url && !isVideo(url)) {
      const img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => { ph.hidden = true; };
      img.onerror = () => img.remove(); // the empty ring stays
      img.src = url;
      box.append(img);
    }
    return box;
  }

  // ----- media slots: shaped frames that take an image or a video from ORG.media -----
  const ICON = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 3 3 3-3 5 5"/></svg>';
  const watcher = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    entries.forEach(e => { if (e.isIntersecting) e.target.play().catch(() => {}); else e.target.pause(); });
  }, { threshold: 0.2 }) : null;
  function slot(key, shape, ratio) {
    const fig = h('figure', 'lp-slot lp-s-' + shape);
    fig.dataset.slot = key;
    if (ratio) fig.style.setProperty('--ar', ratio);
    const frame = h('div', 'lp-slot-shape');
    const ph = h('div', 'lp-slot-ph');
    ph.insertAdjacentHTML('afterbegin', ICON);
    if (ORG.slotHints) ph.append(add(h('span', 'lp-hint'), h('b', '', key), h('i', '', ratio ? ratio.replace('/', ':').replace(/\s/g, '') : '')));
    frame.append(ph);
    fig.append(frame);
    const entry = (ORG.media || {})[key];
    const url = entry && src(entry.src);
    if (url) {
      let node;
      if (isVideo(url)) {
        node = document.createElement('video');
        node.muted = true; node.loop = true; node.playsInline = true; node.preload = 'metadata';
        node.setAttribute('muted', ''); node.setAttribute('playsinline', '');
        if (entry.alt) node.setAttribute('aria-label', entry.alt); else node.setAttribute('aria-hidden', 'true');
        const poster = src(entry.poster);
        if (poster && !isVideo(poster)) node.poster = poster;
        node.addEventListener('loadeddata', () => { ph.hidden = true; });
        node.src = url;
        // Clips only play while they are on screen, and not at all for people who prefer less motion.
        if (!reduced && watcher) watcher.observe(node);
      } else {
        node = document.createElement('img');
        node.alt = entry.alt || '';
        node.referrerPolicy = 'no-referrer';
        node.loading = 'lazy';
        node.addEventListener('load', () => { ph.hidden = true; });
        node.src = url;
      }
      node.onerror = () => node.remove(); // the decorative shape stays
      frame.append(node);
    }
    return fig;
  }

  // ----- navigation helpers -----
  let lastPage = '';
  function enter(name) {
    if (lastPage !== name) { window.scrollTo(0, 0); lastPage = name; }
  }
  function jump(id) {
    const target = byId(id);
    if (target) target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }
  function openAbout(id) {
    state.view = 'about';
    render();
    setTimeout(() => jump(id), 60);
  }
  // Hides what is only for visitors once someone is signed in.
  function sync(root) {
    root.querySelectorAll('[data-lp-visitor]').forEach(n => { n.hidden = !!state.user; });
  }

  // ----- LANDING -----
  function buildLanding(root) {
    const L = P().landing || {};
    const hero = L.hero || {};

    const mosaic = h('div', 'lp-mosaic');
    add(mosaic,
      slot('hero-1', 'hex'), slot('hero-2', 'circle'), slot('hero-3', 'diamond'),
      slot('hero-4', 'para', '3 / 1'), slot('hero-5', 'chamfer', '3 / 2'));
    Array.from(mosaic.children).forEach((n, i) => n.classList.add('lp-m' + (i + 1)));
    const chips = h('ul', 'lp-chips');
    (hero.chips || []).forEach(c => chips.append(h('li', '', c)));
    const left = add(h('div'),
      add(h('div', 'lp-idrow'), logo('lp-logo-xl'),
        add(h('div'), h('p', 'lp-eyebrow', hero.eyebrow), h('h1', '', ORG.name))),
      h('p', 'lp-corp', String(ORG.fullName || '').toUpperCase()),
      h('p', 'lp-lead', ORG.tagline),
      ctaRow(true),
      hero.fine ? h('p', 'lp-fine', hero.fine) : null,
      chips,
      ORG.motto ? h('p', 'lp-motto', '\u201C' + ORG.motto + '\u201D') : null);
    mosaic.setAttribute('aria-hidden', 'true');
    root.append(add(h('div', 'lp-in lp-hero'), left, mosaic));

    // What we do
    const what = L.what || {};
    const pillars = h('div', 'lp-cards3');
    const shapes = ['chamfer', 'flag', 'tag'];
    (what.cards || []).slice(0, 3).forEach((c, i) => {
      pillars.append(add(h('article', 'lp-pillar'), slot('pillar-' + (i + 1), shapes[i], '16 / 10'),
        h('h3', '', c.title), h('p', '', c.text)));
    });
    root.append(section('', head(what.eyebrow, what.title, what.text), pillars));

    // AKP
    const akp = L.akp || {};
    const akpCards = h('div', 'lp-cards3');
    (akp.cards || []).forEach(c => akpCards.append(add(h('div', 'lp-akpcard'), h('b', '', c.title), h('p', '', c.text))));
    const more = h('button', 'lp-btn', akp.button || 'How AKP works →');
    more.type = 'button';
    more.onclick = () => openAbout('lp-akp');
    root.append(section('', head(akp.eyebrow, akp.title, akp.text), akpCards, add(h('p', 'lp-more'), more)));

    // Gallery
    const g = L.gallery || {};
    const bento = h('div', 'lp-bento');
    [['gallery-1', 'chamfer'], ['gallery-2', 'arch'], ['gallery-3', 'hex'], ['gallery-4', 'oct'], ['gallery-5', 'para']].forEach(([k, s], i) => {
      const f = slot(k, s);
      f.classList.add('lp-b' + (i + 1));
      bento.append(f);
    });
    root.append(section('', head(g.eyebrow, g.title), bento));

    // Public events (the same data the portal already loads for visitors)
    const ev = L.events || {};
    const evBox = h('div', 'lp-events');
    evBox.id = 'lp-events';
    root.append(section('', head(ev.eyebrow, ev.title), evBox));

    // Join
    const j = L.join || {};
    const steps = h('ol', 'lp-steps');
    (j.steps || []).forEach(s => steps.append(add(h('li'), h('b', '', s.title), h('p', 'lp-muted', s.text))));
    root.append(section('', head(j.eyebrow, j.title), steps));

    // Closing band
    const c = L.cta || {};
    root.append(section('', add(h('div', 'lp-band'),
      add(h('div'), h('h2', '', c.title), ORG.motto ? h('p', 'lp-gold', '\u201C' + ORG.motto + '\u201D') : null, h('p', '', c.text)),
      ctaRow(true))));
  }

  function eventTile(x) {
    const d = new Date(x.starts_at);
    const date = h('div', 'lp-date');
    date.append(add(h('span'), document.createTextNode(d.toLocaleDateString('en-GB', { day: 'numeric' })),
      h('small', '', d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase())));
    const when = d.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    return add(h('article', 'lp-ev'), date,
      add(h('div'), h('h3', '', x.title), h('p', '', [when, x.location].filter(Boolean).join(' · '))));
  }
  let eventLoad = 0;
  async function refreshEvents() {
    const box = byId('lp-events');
    if (!box) return;
    const id = ++eventLoad;
    const empty = ((P().landing || {}).events || {}).empty || 'No upcoming public events yet.';
    try {
      const list = await upcomingEvents();
      if (id !== eventLoad) return;
      box.replaceChildren(...(list.length ? list.slice(0, 3).map(eventTile) : [h('p', 'lp-muted', empty)]));
    } catch (err) {
      if (id === eventLoad) box.replaceChildren(h('p', 'lp-muted', 'Could not load the events.'));
    }
  }

  // ----- ABOUT US -----
  function buildAbout(root) {
    const A = P().about || {};

    // Intro
    const a = A.hero || {};
    const intro = add(h('div'), h('p', 'lp-eyebrow', a.eyebrow), h('h1', '', ORG.fullName),
      h('p', 'lp-corp', String(a.corp || '').toUpperCase()), h('p', 'lp-lead', a.lead));
    (a.paragraphs || []).forEach(t => intro.append(h('p', 'lp-muted', t)));
    root.append(add(h('div', 'lp-in lp-about-hero'), intro, slot('about-hero', 'arch', '3 / 4')));

    // Who
    const w = A.who || {};
    const rows = h('div');
    (w.rows || []).forEach((r, i) => {
      rows.append(add(h('div', 'lp-row' + (i % 2 ? ' lp-flip' : '')),
        slot('about-' + (i + 1), i % 2 ? 'diamond' : 'hex'),
        add(h('div'), h('h3', '', r.title), h('p', '', r.text))));
    });
    root.append(section('lp-who', head(w.eyebrow, w.title), rows));

    // Story
    const s = A.story || {};
    const tl = h('div', 'lp-timeline');
    (s.items || []).forEach(m => tl.append(add(h('div', 'lp-mile'), h('b', '', m.tag), h('h3', '', m.title), h('p', '', m.text))));
    root.append(section('lp-story', head(s.eyebrow, s.title), tl));

    // Where
    const wh = A.where || {};
    const places = h('div', 'lp-cards3 lp-where');
    const pShapes = ['chamfer', 'flag', 'tag'];
    (wh.cards || []).slice(0, 3).forEach((c, i) => {
      places.append(add(h('article', 'lp-pillar'), slot('where-' + (i + 1), pShapes[i], '16 / 10'),
        h('span', 'lp-tag', c.tag), h('h3', '', c.title), h('p', '', c.text)));
    });
    root.append(section('lp-where', head(wh.eyebrow, wh.title), places));

    // Rules
    const r = A.rules || {};
    const rules = h('div', 'lp-rules');
    (r.items || []).forEach((x, i) => rules.append(add(h('div', 'lp-rule'), h('span', 'lp-no', String(i + 1)),
      add(h('div'), h('h3', '', x.title), h('p', '', x.text)))));
    root.append(section('lp-rules', head(r.eyebrow, r.title), rules));

    // Ranks
    const rk = A.ranks || {};
    const ladder = col => {
      const box = add(h('div', 'lp-rk'), h('h3', '', col.title), h('p', 'lp-sub', col.text));
      const list = h('ol');
      (col.items || []).forEach(it => {
        const li = h('li');
        if (/^#[0-9a-f]{3,8}$/i.test(it.color || '')) li.style.setProperty('--c', it.color);
        add(li, h('span', 'lp-dot'), add(h('div'), h('b', '', it.name), h('small', '', it.text)));
        list.append(li);
      });
      return add(box, list, h('p', 'lp-climb', '\u2191 ' + col.arrow));
    };
    const notes = h('div', 'lp-notes');
    (rk.notes || []).forEach(t => notes.append(rich('p', '', t)));
    root.append(section('lp-ranks', head(rk.eyebrow, rk.title, rk.text),
      add(h('div', 'lp-ranks'), ladder(rk.membership || {}), ladder(rk.management || {})), notes));

    // AKP
    const k = A.akp || {};
    const panel = (box, tag) => {
      const p = add(h('div', 'lp-panel'), h('h3', '', box.title));
      if (tag === 'ul') {
        const ul = h('ul');
        (box.items || []).forEach(t => ul.append(rich('li', '', t)));
        p.append(ul);
      } else (box.items || []).forEach(t => p.append(rich('p', '', t)));
      return p;
    };
    root.append(section('lp-akp', head(k.eyebrow, k.title),
      add(h('div', 'lp-akp-grid'),
        add(h('div'), panel(k.what || {}, 'ul'), panel(k.earn || {}, 'p')),
        panel(k.involved || {}, 'p'))));

    // FAQ
    const f = A.faq || {};
    const faq = h('div');
    (f.items || []).forEach(q => {
      const d = h('details');
      d.append(h('summary', '', q.q), h('p', '', q.a));
      faq.append(d);
    });
    root.append(section('lp-faq', head(f.eyebrow, f.title), faq));

    // Closing band
    const c = A.cta || {};
    root.append(section('', add(h('div', 'lp-band'),
      add(h('div'), h('h2', '', c.title), ORG.motto ? h('p', 'lp-gold', '\u201C' + ORG.motto + '\u201D') : null, h('p', '', c.text)),
      ctaRow(true))));
  }

  // ----- public entry points, called from render() above -----
  window.renderLanding = function () {
    const root = byId('landing-root');
    if (!root) return;
    if (!root.dataset.built) { root.className = 'lp'; buildLanding(root); root.dataset.built = '1'; }
    enter('landing');
    sync(root);
    refreshEvents();
  };
  window.renderAbout = function () {
    const root = byId('about-root');
    if (!root) return;
    if (!root.dataset.built) { root.className = 'lp'; buildAbout(root); root.dataset.built = '1'; }
    enter('about');
    sync(root);
  };

  // Header brand: the logo and the name. It takes you to your first page (Home, or Landing for visitors).
  const brand = byId('brand');
  if (brand) {
    const slotBox = byId('brand-logo');
    if (slotBox) slotBox.replaceWith(logo('lp-logo-sm'));
    const name = brand.querySelector('b');
    if (name) name.textContent = ORG.name;
    brand.onclick = () => { state.view = 'home'; render(); };
  }
})();
} catch (err) { console.error('[landing]', err); }

// ===================================== Image uploads =====================================
try {
// Image uploads for events and items (admins only). Server: azkz_install.sql (storage bucket portal-images).
// It adds an upload box to two admin forms and builds Admin > Images:
//   * Admin > Events: the new image is added to the "Image" selector and selected.
//   * Admin > Item list: a selector of uploaded images fills the "Image" field (the field keeps working as before).
// Pictures are shrunk in the browser (max 1600 px, WebP) before they are sent, so files stay small.
(() => {
  const BUCKET = 'portal-images';
  const MAX_SIDE = 1600;
  const MAX_BYTES = 2 * 1024 * 1024;      // same limit as the bucket
  const MAX_SOURCE = 15 * 1024 * 1024;    // biggest original we are willing to open
  const SOURCE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  // The inputs of the upload box belong to no form, so saving a form never sends them and Enter never submits it.
  const NO_FORM = 'image-upload-none';

  const eventForm = document.getElementById('event-form');
  const catalogForm = document.getElementById('catalog-form');
  if (!eventForm || !catalogForm) return;


  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const labelled = (text, input) => { const l = make('label', text + ' '); l.append(input); return l; };

  // ---------- Picture -> small WebP ----------
  async function shrink(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch (e) { throw new Error('That file is not a readable image'); }
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    for (const [type, quality] of [['image/webp', 0.85], ['image/webp', 0.7], ['image/webp', 0.55], ['image/jpeg', 0.8], ['image/jpeg', 0.6]]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
      // A browser that cannot encode the type silently returns a PNG: skip it.
      if (blob && blob.type === type && blob.size <= MAX_BYTES) return blob;
    }
    throw new Error('The image is still too heavy after shrinking it. Use a smaller image');
  }

  // ---------- Send it to Supabase Storage, then register it in the database ----------
  async function uploadImage(kind, label, file, say) {
    const marker = state.code;
    if (!marker) throw new Error('You are signed out. Sign in again');
    if (!SOURCE_TYPES.includes(file.type)) throw new Error('Use a PNG, JPG or WebP image');
    if (file.size > MAX_SOURCE) throw new Error('That file is too big. The limit is 15 MB');
    say('Preparing the image…');
    const blob = await shrink(file);
    const path = kind + '/' + crypto.randomUUID() + (blob.type === 'image/webp' ? '.webp' : '.jpg');
    say('Uploading…');
    const token = await accessToken(marker);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    let res;
    try {
      res = await fetch(projectUrl() + '/storage/v1/object/' + BUCKET + '/' + path, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token, 'Content-Type': blob.type,
          'cache-control': 'max-age=31536000', 'x-upsert': 'false',
        },
        body: blob, signal: controller.signal,
      });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'The upload took too long. Try again' : 'Could not reach the server. Check your connection');
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let detail = '';
      try { const body = await res.json(); detail = body.message || body.error || ''; } catch (e) { /* not JSON */ }
      if (res.status === 401 || res.status === 403 || /row-level security|unauthorized/i.test(detail)) {
        throw new Error('Only admins can upload images. If you are an admin, run azkz_install.sql in Supabase first');
      }
      if (res.status === 404 || /bucket not found/i.test(detail)) throw new Error('The image storage is not set up yet. Run azkz_install.sql in Supabase');
      if (res.status === 413 || /too large|exceeded/i.test(detail)) throw new Error('The file is too big for the storage (limit 2 MB)');
      throw new Error(detail || 'Upload failed (' + res.status + ')');
    }
    const url = projectUrl() + '/storage/v1/object/public/' + BUCKET + '/' + path;
    say('Saving…');
    await rpc(marker, 'register_image', { p_kind: kind, p_label: label, p_url: url });
    return url;
  }

  // The upload box: name + file + button. onDone(url, label) runs after a successful upload.
  function uploadBox(kind, onDone) {
    const box = make('div', undefined, 'img-upload');
    const name = make('input');
    Object.assign(name, { type: 'text', maxLength: 40, placeholder: 'Name, for example "Mining night"' });
    name.setAttribute('form', NO_FORM);
    const file = make('input');
    Object.assign(file, { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
    file.setAttribute('form', NO_FORM);
    const button = make('button', 'Upload and select');
    button.type = 'button';
    const msg = make('p', 'PNG, JPG or WebP. It is shrunk to 1600 px and saved as a small WebP.', 'muted img-msg');
    msg.setAttribute('role', 'status');
    const say = (text, kindOfMessage) => { msg.textContent = text; msg.className = 'img-msg ' + (kindOfMessage || 'muted'); };
    button.onclick = async () => {
      const label = name.value.trim();
      const chosen = file.files && file.files[0];
      if (label.length < 2) { say('Enter a name for the image (at least 2 characters).', 'error'); return; }
      if (!chosen) { say('Choose an image file.', 'error'); return; }
      const code = state.code;
      button.disabled = true;
      try {
        const url = await uploadImage(kind, label, chosen, say);
        if (code !== state.code) return;
        name.value = '';
        file.value = '';
        await onDone(url, label);
        say('Image uploaded and selected.', 'ok');
      } catch (err) {
        say('Not uploaded: ' + err.message, 'error');
      } finally {
        button.disabled = false;
      }
    };
    box.append(make('strong', 'Upload a new image'), labelled('Name', name), labelled('File', file), button, msg);
    return { box, say };
  }

  window.AzKzUploadBox = uploadBox; // the same upload box is used by the Shop listings editor
  // ---------- Events: the new image joins the selector ----------
  const eventSelect = eventForm.elements.image_url;
  const eventUpload = uploadBox('event', async (url, label) => {
    await loadEventImages(state.code); // from app.js: reloads the list and keeps the rest of the form
    if (![...eventSelect.options].some(o => o.value === url)) eventSelect.add(new Option(label, url));
    eventSelect.value = url;
    eventSelect.dispatchEvent(new Event('change')); // app.js shows the preview on "change"
  });
  document.getElementById('event-preview').after(eventUpload.box);

  // ---------- Items: a selector of uploaded images fills the Image field ----------
  const imageInput = catalogForm.elements.image_url;
  const preview = make('div', undefined, 'preview');
  const pick = make('select');
  pick.setAttribute('form', NO_FORM);
  pick.setAttribute('aria-label', 'Uploaded images');
  let itemImages = [];

  function syncItemImage() {
    const current = imageInput.value;
    pick.value = itemImages.some(i => i.image_url === current) ? current : '';
    const failed = () => preview.replaceChildren(make('p', 'The image could not be loaded', 'muted'));
    const img = current && image(current, 'Selected image', 'detail-image', failed);
    preview.replaceChildren(...(img ? [img] : []));
  }
  function fillPick() {
    pick.replaceChildren(new Option(itemImages.length ? 'Choose an uploaded image…' : 'No uploaded images yet', ''),
      ...itemImages.map(i => new Option(i.label, i.image_url)));
    syncItemImage();
  }
  async function loadItemImages() {
    const code = state.code;
    if (!code) return;
    try {
      const list = await rpc(code, 'item_image_list');
      if (code !== state.code) return;
      itemImages = list;
      fillPick();
    } catch (err) {
      pick.replaceChildren(new Option('Could not load the uploaded images', ''));
      itemUpload.say('Could not load the uploaded images: ' + err.message + '. Is azkz_install.sql installed?', 'error');
    }
  }
  const itemUpload = uploadBox('item', async url => {
    imageInput.value = url; // goes through the hook below: preview and selector follow
    await loadItemImages();
  });
  pick.onchange = () => { if (pick.value) imageInput.value = pick.value; };
  // app.js fills the field by code when an item is edited and form.reset() restores it: follow both.
  const valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  Object.defineProperty(imageInput, 'value', {
    configurable: true,
    get() { return valueProperty.get.call(this); },
    set(v) { valueProperty.set.call(this, v); syncItemImage(); },
  });
  imageInput.addEventListener('input', syncItemImage);
  catalogForm.addEventListener('reset', () => setTimeout(syncItemImage, 0));
  imageInput.closest('label').after(labelled('Or choose an uploaded image', pick), preview, itemUpload.box);
  // The list loads when the Item list tab is shown (app.js toggles "hidden" on its panel).
  const itemsPanel = document.getElementById('admin_items-panel');
  if (itemsPanel) {
    new MutationObserver(() => { if (!itemsPanel.hidden) loadItemImages(); })
      .observe(itemsPanel, { attributes: true, attributeFilter: ['hidden'] });
  }

  // ---------- Admin > Images: bulk upload and a gallery of everything uploaded ----------
  // Uses the same storage, the same limits and the same register_image function as the single upload boxes above.
  const imgHost = document.getElementById('img-manager');
  if (imgHost) {
    const QUEUE_MAX = 60;
    const NAME_MAX = 40;
    const fmtSize = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    const nameFrom = file => file.name.replace(/\.[^.]+$/, '').replace(/[_.\-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    const KIND_NAMES = { item: 'Item', event: 'Event' };

    // ----- 1. Bulk upload -----
    const queue = []; // { file, name, status: 'wait' | 'busy' | 'ok' | 'err', msg, thumb, row, input, state }
    let running = false;
    let galleryLabels = new Set(); // 'kind|name' of the images that already exist
    const upBox = make('section', undefined, 'card bu-card');
    const upHead = make('div', undefined, 'bu-head');
    upHead.append(make('h3', 'Upload several images'));
    const kindSel = make('select');
    kindSel.setAttribute('aria-label', 'Upload these images as');
    kindSel.append(new Option('Items', 'item'), new Option('Events', 'event'));
    const kindLabel = make('label', 'Use them for ');
    kindLabel.append(kindSel);
    upHead.append(kindLabel);
    const fileInput = make('input');
    Object.assign(fileInput, { type: 'file', multiple: true, accept: 'image/png,image/jpeg,image/webp' });
    fileInput.hidden = true;
    const choose = make('button', 'Choose images', 'primary');
    choose.type = 'button';
    choose.onclick = () => fileInput.click();
    const drop = make('div', undefined, 'bu-drop');
    drop.append(make('p', 'Drop images here, or', 'bu-drop-text'), choose,
      make('p', `PNG, JPG or WebP, up to 15 MB each, up to ${QUEUE_MAX} at a time. Each one is shrunk to 1600 px and saved as a small WebP. The name starts as the file name: change it before uploading.`, 'muted bu-hint'));
    const notes = make('p', '', 'bu-notes');
    notes.setAttribute('role', 'status');
    const list = make('div', undefined, 'bu-list');
    const summary = make('p', '', 'muted bu-summary');
    summary.setAttribute('role', 'status');
    summary.setAttribute('aria-live', 'polite');
    const go = make('button', 'Upload all', 'primary');
    go.type = 'button';
    const clearDone = make('button', 'Clear finished');
    clearDone.type = 'button';
    const clearAll = make('button', 'Clear list');
    clearAll.type = 'button';
    const actions = make('div', undefined, 'bu-actions');
    actions.append(go, clearDone, clearAll, summary);
    upBox.append(upHead, drop, fileInput, notes, list, actions);

    function labelFor(q) {
      const taken = galleryLabels.has(kindSel.value + '|' + q.name.trim().toLowerCase());
      q.dup.hidden = !taken || q.status === 'ok';
    }
    function drawRow(q) {
      q.chip.textContent = { wait: 'Waiting', busy: q.msg || 'Uploading…', ok: '✓ Uploaded', err: 'Not uploaded' }[q.status];
      q.chip.className = 'dt-chip bu-state ' + ({ ok: 'ok', err: 'bad', busy: 'info' }[q.status] || '');
      q.err.textContent = q.status === 'err' ? q.msg : '';
      q.err.hidden = q.status !== 'err';
      q.input.disabled = q.status === 'busy' || q.status === 'ok';
      q.remove.disabled = q.status === 'busy';
      q.row.classList.toggle('bu-done', q.status === 'ok');
      labelFor(q);
    }
    function drawQueue() {
      const waiting = queue.filter(q => q.status === 'wait' || q.status === 'err').length;
      const done = queue.filter(q => q.status === 'ok').length;
      list.hidden = !queue.length;
      go.disabled = running || !waiting;
      go.textContent = running ? 'Uploading…' : waiting ? `Upload all (${waiting})` : 'Upload all';
      clearDone.hidden = !done;
      clearAll.disabled = running;
      clearAll.hidden = !queue.length;
      if (!running) {
        const failed = queue.filter(q => q.status === 'err').length;
        summary.textContent = !queue.length ? '' : done && !waiting ? `${done} uploaded.`
          : failed ? `${done} uploaded, ${failed} failed. Fix the names or press Upload all to try again.`
          : `${queue.length} ready. They go to ${kindSel.value === 'item' ? 'Items' : 'Events'}.`;
      }
    }
    function dropRow(q) {
      if (q.thumb) URL.revokeObjectURL(q.thumb);
      q.row.remove();
      queue.splice(queue.indexOf(q), 1);
      drawQueue();
    }
    function addFiles(files) {
      const skipped = [];
      for (const f of files) {
        if (!SOURCE_TYPES.includes(f.type)) { skipped.push(`${f.name}: not a PNG, JPG or WebP`); continue; }
        if (f.size > MAX_SOURCE) { skipped.push(`${f.name}: over 15 MB`); continue; }
        if (queue.some(q => q.file.name === f.name && q.file.size === f.size && q.file.lastModified === f.lastModified)) {
          skipped.push(`${f.name}: already in the list`); continue;
        }
        if (queue.length >= QUEUE_MAX) { skipped.push(`${f.name}: the list holds ${QUEUE_MAX} images, upload these first`); continue; }
        const q = { file: f, name: nameFrom(f), status: 'wait', msg: '', thumb: URL.createObjectURL(f) };
        const row = make('div', undefined, 'bu-row');
        const img = make('img', undefined, 'bu-thumb');
        img.alt = '';
        img.src = q.thumb;
        q.input = make('input');
        Object.assign(q.input, { type: 'text', maxLength: NAME_MAX, value: q.name });
        q.input.setAttribute('aria-label', 'Name of ' + f.name);
        q.input.oninput = () => { q.name = q.input.value; labelFor(q); };
        q.dup = make('small', 'An uploaded image already has this name', 'muted bu-dup');
        q.dup.hidden = true;
        const nameCell = make('div', undefined, 'bu-name');
        nameCell.append(q.input, q.dup);
        q.chip = make('span');
        q.err = make('small', '', 'bu-err');
        q.err.hidden = true;
        q.remove = make('button', 'Remove');
        q.remove.type = 'button';
        q.remove.onclick = () => dropRow(q);
        const info = make('div', undefined, 'bu-info');
        info.append(make('span', f.name, 'bu-file'), make('small', fmtSize(f.size), 'muted'));
        const stateCell = make('div', undefined, 'bu-statecell');
        stateCell.append(q.chip, q.err);
        row.append(img, nameCell, info, stateCell, q.remove);
        q.row = row;
        queue.push(q);
        list.append(row);
        drawRow(q);
      }
      notes.textContent = skipped.length ? 'Not added: ' + skipped.join(' · ') : '';
      notes.hidden = !skipped.length;
      drawQueue();
    }
    fileInput.onchange = () => { addFiles([...fileInput.files]); fileInput.value = ''; };
    ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files) addFiles([...e.dataTransfer.files]); });
    kindSel.onchange = () => { queue.forEach(labelFor); drawQueue(); };
    clearDone.onclick = () => { queue.filter(q => q.status === 'ok').forEach(dropRow); };
    clearAll.onclick = () => { [...queue].forEach(dropRow); notes.hidden = true; };

    const leaving = e => { e.preventDefault(); e.returnValue = ''; };
    async function uploadAll() {
      if (running) return;
      const code = state.code;
      const kind = kindSel.value;
      const todo = queue.filter(q => q.status === 'wait' || q.status === 'err');
      todo.forEach(q => {
        q.name = q.input.value.trim();
        if (q.name.length < 2) { q.status = 'err'; q.msg = 'Enter a name (at least 2 characters).'; drawRow(q); }
        else { q.status = 'wait'; q.msg = ''; drawRow(q); }
      });
      const ready = todo.filter(q => q.status === 'wait');
      if (!ready.length) { drawQueue(); return; }
      running = true;
      window.addEventListener('beforeunload', leaving);
      drawQueue();
      let next = 0;
      let finished = 0;
      const one = async q => {
        q.status = 'busy'; q.msg = 'Uploading…'; drawRow(q);
        try {
          await uploadImage(kind, q.name, q.file, text => { q.msg = text; q.chip.textContent = text; });
          q.status = 'ok'; q.msg = '';
          galleryLabels.add(kind + '|' + q.name.toLowerCase());
        } catch (err) {
          q.status = 'err'; q.msg = err.message;
        }
        finished += 1;
        summary.textContent = `Uploading… ${finished} of ${ready.length} done.`;
        drawRow(q);
      };
      const worker = async () => { while (next < ready.length && code === state.code) await one(ready[next++]); };
      try {
        await Promise.all([worker(), worker()]);
      } finally {
        running = false;
        window.removeEventListener('beforeunload', leaving);
      }
      drawQueue();
      if (code !== state.code) return;
      $('status').textContent = summary.textContent;
      // The selectors of the Item list and Events forms and the gallery below learn about the new images.
      loadGallery();
      loadItemImages();
      try { await loadEventImages(code); } catch (err) { /* the Events form reloads them when it is opened */ }
    }
    go.onclick = uploadAll;

    // ----- 2. Gallery of what is already uploaded -----
    const galBox = make('section', undefined, 'ig-section');
    const galHead = make('div', undefined, 'dt-head');
    const galTitle = make('h2', 'Uploaded images');
    const galCount = make('span', '', 'dt-count');
    galTitle.append(galCount);
    const refresh = make('button', 'Refresh');
    refresh.type = 'button';
    galHead.append(galTitle, refresh);
    const galTools = make('div', undefined, 'dt-tools');
    const search = make('input');
    Object.assign(search, { type: 'search', placeholder: 'Search by name or where it is used' });
    search.setAttribute('aria-label', 'Search images');
    const seg = make('div', undefined, 'dt-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Show images for');
    const kindFilter = { v: '' };
    [['', 'All'], ['item', 'Items'], ['event', 'Events']].forEach(([key, label]) => {
      const b = make('button', undefined, 'dt-seg-btn');
      b.type = 'button';
      b.dataset.k = key;
      b.append(make('span', label), make('small', '', 'dt-n'));
      b.onclick = () => { kindFilter.v = key; drawGallery(); };
      seg.append(b);
    });
    const unusedLabel = make('label', undefined, 'check ig-unused');
    const unusedBox = make('input');
    unusedBox.type = 'checkbox';
    unusedLabel.append(unusedBox, document.createTextNode(' Not used anywhere'));
    galTools.append(search, seg, unusedLabel);
    const grid = make('div', undefined, 'ig-grid');
    const galMsg = make('p', '', 'muted');
    galBox.append(galHead, galTools, galMsg, grid);
    imgHost.append(upBox, galBox);

    let gallery = [];
    let usageKnown = true;
    let galleryLoad = 0;
    const copyUrl = async url => {
      try {
        await navigator.clipboard.writeText(url);
      } catch (e) {
        const area = make('textarea');
        area.value = url;
        area.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.append(area);
        area.select();
        try { document.execCommand('copy'); } finally { area.remove(); }
      }
      $('status').textContent = 'Image address copied.';
    };
    function card(x) {
      const node = make('article', undefined, 'ig-card');
      const frame = make('div', undefined, 'ig-frame');
      const img = image(x.url, x.label, 'ig-img', () => frame.append(make('span', 'Not available', 'muted ig-missing')));
      if (img) { img.loading = 'lazy'; img.decoding = 'async'; frame.append(img); } else frame.append(make('span', 'Not available', 'muted ig-missing'));
      const title = make('strong', x.label, 'ig-name');
      title.title = x.label;
      const tags = make('div', undefined, 'ig-tags');
      tags.append(make('span', KIND_NAMES[x.kind] || x.kind, 'dt-chip ' + (x.kind === 'event' ? 'info' : 'gold')));
      if (usageKnown) tags.append(x.usedBy.length ? make('span', 'In use', 'dt-chip ok') : make('span', 'Not used', 'dt-chip warn'));
      const used = make('small', usageKnown ? (x.usedBy.length ? 'Used by: ' + x.usedBy.join(', ') : 'No item, event or listing uses it yet.') : 'Where it is used could not be checked.', 'muted ig-used');
      const copy = make('button', 'Copy address');
      copy.type = 'button';
      copy.onclick = () => copyUrl(x.url);
      const open = make('a', 'Open ↗', 'btn');
      open.href = x.url;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      const row = make('div', undefined, 'ig-actions');
      row.append(copy, open);
      node.append(frame, title, tags, used, row);
      return node;
    }
    function drawGallery() {
      const term = search.value.trim().toLowerCase();
      const matches = x => !term || (x.label + ' ' + x.usedBy.join(' ')).toLowerCase().includes(term);
      const base = gallery.filter(matches).filter(x => !unusedBox.checked || !x.usedBy.length);
      const shown = base.filter(x => !kindFilter.v || x.kind === kindFilter.v);
      const unused = gallery.filter(x => !x.usedBy.length).length;
      galCount.textContent = ' · ' + gallery.length + (gallery.length === 1 ? ' image' : ' images') + (usageKnown ? ` · ${unused} not used` : '');
      seg.querySelectorAll('[data-k]').forEach(b => {
        const k = b.dataset.k;
        b.setAttribute('aria-pressed', String(k === kindFilter.v));
        b.querySelector('.dt-n').textContent = String(k ? base.filter(x => x.kind === k).length : base.length);
      });
      unusedLabel.hidden = !usageKnown;
      galMsg.textContent = shown.length ? '' : gallery.length ? 'No image matches the search or the filters.' : 'No images uploaded yet. Use the box above.';
      grid.replaceChildren(...shown.map(card));
    }
    async function loadGallery() {
      const code = state.code;
      if (!code) return;
      const id = ++galleryLoad;
      galMsg.textContent = 'Loading…';
      try {
        const [items, events] = await Promise.all([rpc(code, 'item_image_list'), rpc(code, 'event_image_list')]);
        if (id !== galleryLoad || code !== state.code) return;
        const usage = new Map();
        const note = (url, what) => { if (url) { const k = String(url).trim(); (usage.get(k) || usage.set(k, []).get(k)).push(what); } };
        usageKnown = true;
        const [cat, evs, posts] = await Promise.allSettled([loadAdminCatalog(code).then(x => x || []), api.getAdminEvents(code), api.getAdminPosts(code)]);
        if (id !== galleryLoad || code !== state.code) return;
        if ([cat, evs, posts].some(r => r.status === 'rejected')) usageKnown = false;
        if (cat.status === 'fulfilled') cat.value.forEach(i => note(i.image_url, 'Item: ' + (i.item_name || i.name)));
        if (evs.status === 'fulfilled') evs.value.forEach(i => note(i.image_url, 'Event: ' + i.title));
        if (posts.status === 'fulfilled') posts.value.forEach(i => note(i.image_url, 'Listing: ' + i.title));
        const make1 = kind => x => ({ kind, label: x.label, url: x.image_url, usedBy: [...new Set(usage.get(String(x.image_url).trim()) || [])] });
        gallery = [...items.map(make1('item')), ...events.map(make1('event'))]
          .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
        galleryLabels = new Set(gallery.map(x => x.kind + '|' + x.label.trim().toLowerCase()));
        queue.forEach(labelFor);
        drawGallery();
      } catch (err) {
        if (id === galleryLoad) galMsg.textContent = 'Could not load the images: ' + err.message + '. Is azkz_install.sql installed?';
      }
    }
    search.oninput = drawGallery;
    unusedBox.onchange = drawGallery;
    refresh.onclick = loadGallery;
    drawQueue();
    drawGallery();
    const imgPanel = document.getElementById('admin_images-panel');
    if (imgPanel) {
      new MutationObserver(() => {
        if (!imgPanel.hidden) { loadGallery(); return; }
        // Leaving the tab (or signing out) removes what was loaded from the server, like the other Admin tabs.
        galleryLoad += 1;
        gallery = [];
        galleryLabels = new Set();
        usageKnown = true;
        grid.replaceChildren();
        galMsg.textContent = '';
      }).observe(imgPanel, { attributes: true, attributeFilter: ['hidden'] });
    }
  }
})();
} catch (err) { console.error('[images]', err); }

// ---------- Floating windows: a click or tap outside closes them ----------
// Only a click that starts AND ends outside the window (dragging to select text does not close it). If something was
// entered (an Add to Vault order, a form that was typed in), it asks first. The confirmation and the "one last step"
// windows never close this way.
(() => {
  const SKIP = new Set(['confirm-dialog', 'handle-dialog']);
  const outside = (d, e) => {
    const r = d.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  const hasWork = d => {
    if (d.id === 'trade-dialog') {
      const notes = $('trade-form') && $('trade-form').elements.notes;
      return tradeCart.length > 0 || !!(notes && notes.value.trim());
    }
    return d.dataset.dirty === '1';
  };
  let downOn = null;
  document.addEventListener('pointerdown', e => {
    const d = e.target;
    downOn = d instanceof HTMLDialogElement && d.open && !SKIP.has(d.id) && outside(d, e) ? d : null;
  }, true);
  document.addEventListener('click', async e => {
    const d = downOn;
    downOn = null;
    // A click from the keyboard has no pointer (e.detail 0): it never closes a window.
    if (!d || e.target !== d || !d.open || e.detail === 0 || !outside(d, e)) return;
    if (hasWork(d)) {
      const what = d.id === 'trade-dialog' ? 'Close Add to Vault? The items you chose will be lost.'
        : 'Close this window? What you entered will be lost.';
      if (!await askConfirm(what)) return;
    }
    if (d.open) d.close();
  }, true);
  // What was typed in a window (searching does not count). Forgotten when the window closes.
  document.addEventListener('input', e => {
    const d = e.target && e.target.closest ? e.target.closest('dialog') : null;
    if (d && e.target.matches('input:not([type=search]), textarea, select')) d.dataset.dirty = '1';
  }, true);
  document.addEventListener('close', e => {
    if (e.target instanceof HTMLDialogElement) delete e.target.dataset.dirty;
  }, true);
})();
