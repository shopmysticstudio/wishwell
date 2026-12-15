/* Wishwell page counter. Counts one page view per visit, and clicks on a few buttons, as hourly
   totals: the page, the site you came from (domain only), and phone or desktop. No cookies and no ids.
   It also remembers, in this browser only ("wishwell-src"), where you came from: that site's domain and any
   utm tags on the link (kept from the first visit, replaced when a later link carries utm_source). The app sends
   that with its visit steps, and each count carries the utm_source as "u". On by default; skipped after
   No thanks in the app's privacy notice or with the Share tab switch off (the same choice the round log uses). */
(function () {
  // Sites that send counts. Add a custom domain here when there is one.
  var HOSTS = ["shopmysticstudio.github.io"];
  if (HOSTS.indexOf(location.hostname) < 0) return;
  var choice = "";
  try { choice = localStorage.getItem("wishwell-share-ok") || ""; } catch (e) {}
  var to = "https://wishwell-ai-ideas.shopmysticstudio.workers.dev/v";
  var page = location.pathname.replace(/^\/wishwell/, "").replace(/index\.html$/, "");
  if (!/\/$/.test(page)) page += "/";
  var ref = "";
  try { var h = new URL(document.referrer).hostname; if (h && h !== location.hostname) ref = h; } catch (e) {}
  // The referring domain and utm tags, kept in this browser for the app's visit steps: saved on the first
  // visit, and saved again whenever the link carries utm_source.
  var us = "";
  try { us = new URLSearchParams(location.search).get("utm_source") || ""; } catch (e) {}
  if (choice !== "no") {
    try {
      var old = null;
      try { old = JSON.parse(localStorage.getItem("wishwell-src") || "null"); } catch (e) {}
      if (!old || us) {
        var q = new URLSearchParams(location.search), t = function (k) { return String(q.get(k) || "").slice(0, 60); };
        localStorage.setItem("wishwell-src", JSON.stringify({ r: ref, us: t("utm_source"), um: t("utm_medium"), uc: t("utm_campaign") }));
      } else if (old && typeof old === "object" && old.us) us = String(old.us);
    } catch (e) {}
  }
  // utm_source sent with each count: lowercase, only a-z 0-9 _ -, up to 40 characters.
  var u = String(us).toLowerCase().replace(/[^a-z0-9_-]+/g, "").slice(0, 40);
  var phone = false;
  try { phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600; } catch (e) {}
  var stopped = false;
  function send(ev) {
    if (stopped) return;
    try {
      var o = { p: page, e: ev || "view", r: ev ? "" : ref, d: phone ? "phone" : "desktop" };
      if (u) o.u = u;
      var body = JSON.stringify(o);
      // A plain fetch first (some blockers drop beacons), a beacon only if fetch fails.
      fetch(to, { method: "POST", body: body, keepalive: true, mode: "no-cors", headers: { "content-type": "text/plain" } })
        .catch(function () { try { navigator.sendBeacon && navigator.sendBeacon(to, new Blob([body], { type: "text/plain" })); } catch (e) {} });
    } catch (e) {}
  }
  var on = false;
  function start() {
    if (on) return;
    on = true;
    window.wishwellCount = send;
    send();
    // Counts the pages asked for before this script loaded (window.wwCount below, or a page's own queue).
    var q = window.wwCountQ || [];
    window.wwCountQ = [];
    for (var i = 0; i < q.length; i++) send(q[i]);
    document.addEventListener("click", function (e) {
      var t = e.target && e.target.closest && e.target.closest("[data-count]");
      if (t) send(t.getAttribute("data-count"));
    }, true);
  }
  // The app calls this when sharing is turned back on, so this visit counts too.
  window.wishwellCountStart = function () { stopped = false; start(); };
  // ...and this when you say No thanks, so nothing more is counted.
  window.wishwellCountStop = function () { stopped = true; };
  // For pages that count a named step from code: wwCount("key_ok"). Same sharing choice as everything above.
  window.wwCount = function (ev) { if (on) send(ev); };
  if (choice !== "no") start();
})();
