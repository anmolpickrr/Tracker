/* Shown if the app scripts never start (e.g. GitHub Pages was mid-publish): a clear message instead of a blank page. */
setTimeout(function () {
  var b = document.getElementById('boot0'); if (!b) return;
  b.querySelector('p').textContent = 'Bulk deliveries is taking longer than usual to load.';
  var r = document.createElement('button'); r.className = 'btn pri'; r.textContent = 'Reload'; r.onclick = function () { location.reload(); }; b.appendChild(r);
}, 12000);
