/* Moving Bulk deliveries to studio.fastrr.ai/tracker. Switched on (true) only once that address is confirmed to
   serve this repository (deploy/studio-worker). Only the public GitHub Pages address moves: inside Apps Script
   (script.googleusercontent.com) and on the studio domain itself nothing happens, so there is no loop. */
(function () {
  var STUDIO_LIVE = false, STUDIO = 'https://studio.fastrr.ai/tracker/';
  try { if (STUDIO_LIVE && location.hostname === 'anmolpickrr.github.io' && /^\/Tracker\/bulk(\/|$)/.test(location.pathname)) location.replace(STUDIO + location.search + location.hash); } catch (e) { /* stay */ }
})();
/* Shown if the app scripts never start (e.g. GitHub Pages was mid-publish): a clear message instead of a blank page. */
setTimeout(function () {
  var b = document.getElementById('boot0'); if (!b) return;
  b.querySelector('p').textContent = 'Bulk deliveries is taking longer than usual to load.';
  var r = document.createElement('button'); r.className = 'btn pri'; r.textContent = 'Reload'; r.onclick = function () { location.reload(); }; b.appendChild(r);
}, 12000);
