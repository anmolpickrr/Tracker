/* studio.fastrr.ai/tracker — served straight from this repository's GitHub Pages site, so GitHub stays the
   single source of truth and every push reaches the studio domain within a minute (no copy to keep in step).

     /tracker, /tracker/...           -> Bulk deliveries   (GitHub Pages /Tracker/bulk/...)
     /tracker/team, /tracker/team/... -> Main Tracker      (GitHub Pages /Tracker/...)

   Both pages are launchers: sign-in, permissions and all Google Sheets data stay in the Apps Script web apps,
   exactly as on GitHub Pages. Nothing here touches data. Rollback: remove the worker route; the Pages site
   behind studio.fastrr.ai answers /tracker again as before. */
const ORIGIN = 'https://anmolpickrr.github.io/Tracker';
const BULK = '/tracker', TEAM = '/tracker/team';

export function route(pathname) {
  // one canonical form for each dashboard root (with a trailing slash, so relative links resolve)
  if (pathname === BULK) return { redirect: BULK + '/' };
  if (pathname === TEAM) return { redirect: TEAM + '/' };
  // the Main Tracker's own "Bulk deliveries" link (bulk/) lands on the new Bulk address
  if (pathname === TEAM + '/bulk' || pathname.startsWith(TEAM + '/bulk/')) return { redirect: BULK + '/' + pathname.slice((TEAM + '/bulk/').length) };
  if (pathname.startsWith(TEAM + '/')) return { upstream: ORIGIN + '/' + pathname.slice(TEAM.length + 1), page: 'team' };
  // Bulk loads shared Tracker files as ../assets/...; from /tracker/ that is /assets/..., rewritten below.
  if (pathname.startsWith(BULK + '/')) return { upstream: ORIGIN + '/bulk/' + pathname.slice(BULK.length + 1), page: 'bulk' };
  return null;
}

/* In Bulk's page, links to the shared Tracker files (../assets/) point at /tracker/team/assets/. */
function fixBulk(text) {
  return text.replace(/(["'(])\.\.\/assets\//g, '$1' + TEAM + '/assets/');
}

export default {
  async fetch(request) {
    const url = new URL(request.url), r = route(url.pathname);
    if (!r) return fetch(request); // anything outside /tracker: the existing site, untouched
    if (r.redirect) return Response.redirect(url.origin + r.redirect + url.search + url.hash, 301);
    const up = new URL(r.upstream); up.search = url.search;
    let res = await fetch(up.toString(), { headers: { 'user-agent': request.headers.get('user-agent') || '' }, redirect: 'manual', cf: { cacheTtl: 60 } });
    if (res.status >= 300 && res.status < 400) { // GitHub Pages adds a trailing slash to folders: keep the visitor on the studio address
      const loc = new URL(res.headers.get('location'), up);
      const p = loc.pathname.replace(/^\/Tracker\/bulk\//, BULK + '/').replace(/^\/Tracker\//, TEAM + '/');
      return Response.redirect(url.origin + p + loc.search, 301);
    }
    const type = res.headers.get('content-type') || '', h = new Headers(res.headers);
    h.set('cache-control', 'no-cache'); ['x-github-request-id', 'content-encoding', 'content-length'].forEach(k => h.delete(k)); // the body below is already decoded
    if (r.page === 'bulk' && /text\/html/.test(type)) return new Response(fixBulk(await res.text()), { status: res.status, headers: h });
    return new Response(res.body, { status: res.status, headers: h });
  }
};
