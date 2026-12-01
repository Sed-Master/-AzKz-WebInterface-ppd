// Public pages: Landing (for visitors) and About us. Texts, links and media come from org.js (ORG).
// It uses these globals from app.js, only when a page is drawn: state, render, startDiscordLogin, upcomingEvents.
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
      link(ORG.discordInvite, 'Discord server ↗', cls),
      link(ORG.spectrumUrl || ORG.rsiOrgUrl, 'Spectrum ↗', cls));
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
    const nav = h('nav', 'lp-subnav');
    nav.setAttribute('aria-label', 'About us sections');
    [['lp-who', 'Who'], ['lp-story', 'Our story'], ['lp-where', 'Where'], ['lp-rules', 'Rules'], ['lp-ranks', 'Ranks'], ['lp-akp', 'AKP'], ['lp-faq', 'FAQ']]
      .forEach(([id, label]) => {
        const b = h('button', '', label);
        b.type = 'button';
        b.onclick = () => jump(id);
        nav.append(b);
      });
    root.append(add(h('div', 'lp-in'), nav));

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

  // ----- public entry points, called from render() in app.js -----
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
