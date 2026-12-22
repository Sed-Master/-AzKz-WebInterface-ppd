// AzKz portal - holo-toggle.js: the "Holo style" switch of the footer (styles.css, section "Holo style").
// Loaded in <head>, so the class is on <html> before the page is drawn (no flash of the other style).
// The choice is kept in this browser (localStorage "portal_holo": "on" / "off"). Default: off (normal style).
(function () {
  var KEY = 'portal_holo';
  var on = false;
  try { on = localStorage.getItem(KEY) === 'on'; } catch (e) { /* no storage: normal style */ }
  document.documentElement.classList.toggle('holo-on', on);
  document.addEventListener('DOMContentLoaded', function () {
    var box = document.getElementById('holo-toggle');
    if (!box) return;
    box.checked = on;
    box.addEventListener('change', function () {
      on = box.checked;
      document.documentElement.classList.toggle('holo-on', on);
      try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) { /* the choice lasts until reload */ }
    });
  });
})();
