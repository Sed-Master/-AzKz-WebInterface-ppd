// Image uploads for events and items (admins only).
// Needs 09_images.sql in Supabase. It is loaded AFTER app.js and only adds an upload box to two admin forms:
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

  const style = document.createElement('style');
  style.textContent = '.img-upload{display:grid;gap:8px;margin:12px 0;padding:12px;border:1px dashed var(--line);border-radius:12px}' +
    '.img-upload>strong{font-size:.95rem}.img-upload .img-msg{margin:0;font-size:.9rem}' +
    '.img-upload .img-msg.error{color:#ff8a8a}.img-upload .img-msg.ok{color:var(--akp)}';
  document.head.append(style);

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
        throw new Error('Only admins can upload images. If you are an admin, run 09_images.sql in Supabase first');
      }
      if (res.status === 404 || /bucket not found/i.test(detail)) throw new Error('The image storage is not set up yet. Run 09_images.sql in Supabase');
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
      itemUpload.say('Could not load the uploaded images: ' + err.message + '. Is 09_images.sql installed?', 'error');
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
})();
