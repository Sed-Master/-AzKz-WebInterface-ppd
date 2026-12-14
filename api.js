// Portal data layer (Supabase).
// The only layer that knows where the data comes from. Settings are in config.js.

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

const rpc = async (marker, name, args) =>
  call('/rest/v1/rpc/' + name, { body: args || {}, token: await accessToken(marker) });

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
// Works only while the database switch is on (see 07_manual_login.sql). The password goes to Supabase Auth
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
  getMissions: marker => rpc(marker, 'missions_list'),
  setMissionMark: (marker, id, favorite, inProgress) =>
    rpc(marker, 'set_mission_mark', { p_mission_id: id, p_favorite: favorite, p_in_progress: inProgress }),
  getAdminMissions: marker => rpc(marker, 'admin_missions'),
  saveMission: d => rpc(d.code, 'save_mission', saveArgs(d)),
  // Patch 06: type, reward and options of a mission (admin)
  saveMissionSettings: (marker, missionId, settings) =>
    rpc(marker, 'save_mission_settings', { p_mission_id: missionId, p_settings: settings }),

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

// Access codes do not exist in Supabase, so that button is hidden.
document.head.insertAdjacentHTML('beforeend', '<style>#code-toggle,#login{display:none!important}</style>');
