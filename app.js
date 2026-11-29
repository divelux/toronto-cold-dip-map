/*!
 * Toronto Cold Dip Map
 * (c) 2026 DIVELUX Inc. MIT License. Data: City of Toronto Open Data, Open Government Licence – Toronto.
 * Loads data/snapshot.json (built by update.py), then asks the City's CKAN API for the newest records.
 * The portal's API sends no CORS headers, so the live requests use CKAN's JSONP callback parameter.
 */
(function () {
  "use strict";
  var API = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/";
  var BEACH_PAGE = "https://www.toronto.ca/community-people/health-wellness-care/health-inspections-monitoring/swimsafe/beach-water-quality/";
  var MONTHS = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var S = null, map = null, layers = {}, markers = {}, live = { water: false, obs: false, swimsafe: false };
  var $ = function (sel) { return document.querySelector(sel); };
  var out = function (k) { return document.querySelector('[data-o="' + k + '"]'); };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function fmtDate(d) {
    if (!d) return "—";
    var p = d.split("-");
    return MONTHS[+p[1]] + " " + (+p[2]) + ", " + p[0];
  }
  function daysAgo(d) {
    var t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    return Math.round((Date.now() - t) / 864e5);
  }
  function gmean(vals) {
    var s = 0;
    vals.forEach(function (v) { s += Math.log(Math.max(v, 1)); });
    return Math.round(Math.exp(s / vals.length));
  }
  function band(v) { return v == null ? 0 : v < 100 ? 1 : v < 200 ? 2 : 3; }
  function titleCase(s) {
    return String(s || "").toLowerCase().replace(/\b([a-z])/g, function (m) { return m.toUpperCase(); }).replace(/'S\b/g, "'s");
  }

  /* ---------- JSONP request to CKAN ---------- */
  var seq = 0;
  function ckan(action, params) {
    return new Promise(function (resolve, reject) {
      var cb = "cdmCb" + (++seq) + "_" + Date.now();
      var s = document.createElement("script"), done = false;
      function clean() { done = true; try { delete window[cb]; } catch (e) { window[cb] = undefined; } s.remove(); clearTimeout(timer); }
      window[cb] = function (d) { if (done) return; clean(); d && d.success ? resolve(d.result) : reject(new Error("API error")); };
      params = Object.assign({}, params, { callback: cb });
      s.src = API + action + "?" + new URLSearchParams(params).toString();
      s.onerror = function () { if (!done) { clean(); reject(new Error("network")); } };
      var timer = setTimeout(function () { if (!done) { clean(); reject(new Error("timeout")); } }, 25000);
      document.head.appendChild(s);
    });
  }

  /* ---------- matching SwimSafe records to centres (same rule as update.py) ---------- */
  var GENERIC = "COMMUNITY RECREATION CENTRE CENTER POOL PARK PUBLIC SCHOOL COLLEGIATE INSTITUTE SECONDARY HEALTH CLUB AND THE MAIN INDOOR".split(" ");
  function addrKey(a) {
    var m = /^\s*(\d+)\D*?\s+(?:\d\/\d\s+)?([A-Z'.]+)/.exec(String(a || "").toUpperCase());
    return m ? m[1] + "|" + m[2].replace(/\./g, "") : null;
  }
  function words(n) {
    return (String(n || "").toUpperCase().replace(/'/g, "").match(/[A-Z]{4,}/g) || []).filter(function (w) { return GENERIC.indexOf(w) < 0; });
  }
  function metres(a, b) {
    return Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * Math.cos(a[0] * Math.PI / 180));
  }
  function matchCentres(r) {
    var k = addrKey(r.address);
    var hit = S.centres.filter(function (c) { return addrKey(c.address) === k; });
    if (!hit.length && r.geometry) {
      var g = JSON.parse(r.geometry).coordinates, pt = [g[1], g[0]], fw = words(r.facilityName);
      hit = S.centres.filter(function (c) {
        return metres(pt, [c.lat, c.lon]) < 130 && words(c.name).some(function (w) { return fw.indexOf(w) >= 0; });
      });
    }
    return hit;
  }

  /* ---------- live updates ---------- */
  function liveWater() {
    return ckan("datastore_search", {
      resource_id: S.resources.water, sort: "collectionDate desc", limit: 1100,
      fields: "beachName,siteName,collectionDate,eColi"
    }).then(function (res) {
      var recs = res.records;
      if (!recs.length) return;
      var newest = recs.filter(function (r) { return r.eColi != null; }).map(function (r) { return r.collectionDate.slice(0, 4); }).sort().pop();
      if (newest && newest > S.season) {
        // A new season has started since the saved copy: fetch the whole season.
        return ckan("datastore_search", {
          resource_id: S.resources.water, sort: "collectionDate desc", limit: 8000,
          fields: "beachName,siteName,collectionDate,eColi"
        }).then(function (all) { mergeWater(all.records, newest, true); });
      }
      mergeWater(recs, S.season, false);
    }).then(function () { live.water = true; });
  }
  function mergeWater(recs, season, replace) {
    var by = {};
    recs.forEach(function (r) {
      var b = r.beachName;
      by[b] = by[b] || { last: "", days: {} };
      if (r.collectionDate > by[b].last) by[b].last = r.collectionDate;
      if (r.eColi == null || r.collectionDate.slice(0, 4) !== season) return;
      (by[b].days[r.collectionDate] = by[b].days[r.collectionDate] || []).push([r.siteName, r.eColi]);
    });
    S.season = season;
    S.beaches.forEach(function (b) {
      var L = by[b.name];
      if (!L) { if (replace) { b.days = []; b.latest = null; } return; }
      if (L.last > (b.lastSampled || "")) b.lastSampled = L.last;
      var days = {};
      if (!replace) b.days.forEach(function (d) { days[d[0]] = d; });
      Object.keys(L.days).forEach(function (d) {
        var v = L.days[d].map(function (x) { return x[1]; });
        days[d] = [d, gmean(v), v.length, Math.max.apply(null, v)];
      });
      b.days = Object.keys(days).sort().map(function (d) { return days[d]; });
      var ds = Object.keys(L.days).sort();
      if (ds.length && (!b.latest || ds[ds.length - 1] >= b.latest.date)) {
        var d = ds[ds.length - 1];
        b.latest = { date: d, sites: L.days[d].sort() };
      }
    });
  }
  function liveObs() {
    return ckan("datastore_search", {
      resource_id: S.resources.obs, sort: "dataCollectionDate desc", limit: 60,
      fields: "beachName,dataCollectionDate,airTemp,waterTemp,waveAction,waterClarity,waterFowl,rain"
    }).then(function (res) {
      res.records.forEach(function (r) {
        var b = S.beaches.find(function (x) { return x.name === r.beachName; });
        if (b && (!b.obs || r.dataCollectionDate > b.obs.date)) {
          b.obs = { date: r.dataCollectionDate, waterTemp: r.waterTemp, airTemp: r.airTemp, waveAction: r.waveAction, waterClarity: r.waterClarity, waterFowl: r.waterFowl, rain: r.rain };
        }
      });
      live.obs = true;
    });
  }
  function liveSwimSafe() {
    return ckan("datastore_search", {
      resource_id: S.resources.swimsafe, sort: "insDate desc", limit: 1500,
      fields: "estName,facilityName,address,type,insStatus,insDate,geometry"
    }).then(function (res) {
      res.records.forEach(function (r) {
        if (r.type !== "Indoor Pool" && r.type !== "Spa Indoor") return;
        matchCentres(r).forEach(function (c) {
          var cur = c.inspections.find(function (i) { return i.est === r.estName && i.type === r.type; });
          var v = { est: r.estName, type: r.type, status: r.insStatus, date: r.insDate, facility: r.facilityName, address: r.address };
          if (!cur) c.inspections.push(v);
          else if (r.insDate > cur.date) Object.assign(cur, v);
        });
      });
      live.swimsafe = true;
    });
  }
  function liveMeta() {
    var names = Object.keys(S.sources).map(function (k) { return S.sources[k].name; });
    return ckan("package_search", { fq: "name:(" + names.join(" OR ") + ")", rows: 10 }).then(function (res) {
      res.results.forEach(function (p) {
        Object.keys(S.sources).forEach(function (k) {
          if (S.sources[k].name === p.name && p.last_refreshed) S.sources[k].last_refreshed = p.last_refreshed.slice(0, 10);
        });
      });
    });
  }

  /* ---------- rendering ---------- */
  function seasonStats(b) {
    var v = b.days.map(function (d) { return d[1]; }).sort(function (x, y) { return x - y; });
    if (!v.length) return null;
    var med = v.length % 2 ? v[(v.length - 1) / 2] : Math.round((v[v.length / 2 - 1] + v[v.length / 2]) / 2);
    return {
      n: v.length, median: med,
      over100: v.filter(function (x) { return x >= 100; }).length,
      over200: v.filter(function (x) { return x >= 200; }).length,
      first: b.days[0][0], last: b.days[b.days.length - 1][0]
    };
  }
  function latestGm(b) { return b.latest ? gmean(b.latest.sites.map(function (s) { return s[1]; })) : null; }

  function spark(b) {
    if (!b.days.length) return "";
    var W = 300, H = 56, n = b.days.length, bw = W / n, max = Math.log10(2000), min = 1;
    var bars = b.days.map(function (d, i) {
      var h = Math.max(2, (Math.log10(Math.max(d[1], 10)) - min) / (max - min) * (H - 4) + 2);
      return '<rect x="' + (i * bw).toFixed(2) + '" y="' + (H - h).toFixed(2) + '" width="' + Math.max(bw - 0.6, 0.6).toFixed(2) + '" height="' + h.toFixed(2) + '" class="cdm-b' + band(d[1]) + 'f"/>';
    }).join("");
    var y100 = H - ((2 - min) / (max - min) * (H - 4) + 2), y200 = H - ((Math.log10(200) - min) / (max - min) * (H - 4) + 2);
    return '<svg class="cdm-spark" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="Daily E. coli geometric mean, ' + esc(fmtDate(b.days[0][0])) + " to " + esc(fmtDate(b.days[n - 1][0])) + ', log scale">' +
      '<line x1="0" x2="' + W + '" y1="' + y100.toFixed(1) + '" y2="' + y100.toFixed(1) + '" class="cdm-ref"/>' +
      '<line x1="0" x2="' + W + '" y1="' + y200.toFixed(1) + '" y2="' + y200.toFixed(1) + '" class="cdm-ref"/>' + bars + "</svg>";
  }

  function beachCard(b) {
    var gm = latestGm(b), st = seasonStats(b), o = b.obs;
    var h = '<li class="cdm-card" id="b-' + slug(b.name) + '" tabindex="-1">';
    h += '<p class="cdm-tag cdm-tag--b' + band(gm) + '">' + (gm == null ? "No result this season" : "Last result " + gm + " E. coli / 100 mL") + "</p>";
    h += '<h3 class="cdm-name">' + esc(b.name) + "</h3>";
    h += '<dl class="cdm-facts">';
    h += "<div><dt>Last result</dt><dd>" + (b.latest ? esc(fmtDate(b.latest.date)) + ' <small>' + daysAgo(b.latest.date) + " days ago</small>" : "—") + "</dd></div>";
    h += "<div><dt>Last sampling date in the data</dt><dd>" + esc(fmtDate(b.lastSampled)) + (b.latest && b.lastSampled > b.latest.date ? " <small>no lab result posted</small>" : "") + "</dd></div>";
    if (st) {
      h += "<div><dt>" + esc(S.season) + " days with a result</dt><dd>" + st.n + "</dd></div>";
      h += "<div><dt>Median day</dt><dd>" + st.median + " <small>E. coli / 100 mL</small></dd></div>";
      h += "<div><dt>Days at 100 or more</dt><dd>" + st.over100 + "</dd></div>";
      h += "<div><dt>Days at 200 or more</dt><dd>" + st.over200 + "</dd></div>";
    }
    h += "</dl>";
    if (st) h += '<figure class="cdm-fig">' + spark(b) + "<figcaption>" + esc(S.season) + " season, " + esc(fmtDate(st.first)) + " to " + esc(fmtDate(st.last)) + ". Lines at 100 and 200, log scale.</figcaption></figure>";
    if (b.latest) {
      h += '<p class="cdm-sites"><span>Sampling points on ' + esc(fmtDate(b.latest.date)) + ":</span> " + b.latest.sites.map(function (s) { return esc(s[0]) + " <b>" + s[1] + "</b>"; }).join(", ") + "</p>";
    }
    if (o) {
      var bits = [];
      if (o.waterTemp != null) bits.push("water " + o.waterTemp + " °C");
      if (o.airTemp != null) bits.push("air " + o.airTemp + " °C");
      if (o.waveAction && o.waveAction !== "None") bits.push("waves " + String(o.waveAction).toLowerCase());
      if (o.waterClarity && o.waterClarity !== "None") bits.push("water " + String(o.waterClarity).toLowerCase());
      if (o.waterFowl != null) bits.push(o.waterFowl + " waterfowl");
      h += '<p class="cdm-obs">Last staff observation, ' + esc(fmtDate(o.date)) + ": " + esc(bits.join(", ")) + ".</p>";
    }
    h += '<p class="cdm-links"><button type="button" class="dvx-btn cdm-show" data-show="b:' + esc(b.name) + '">Show on map</button></p>';
    return h + "</li>";
  }

  function insLine(i) {
    var kind = i.type === "Spa Indoor" ? "hot tub" : "pool";
    return "<li><span class=\"cdm-ins cdm-ins--" + slug(i.status) + "\">" + esc(i.status) + "</span> " + esc(titleCase(i.est)) + " <small>(" + kind + ", " + esc(fmtDate(i.date)) + ")</small></li>";
  }
  function centreCard(c) {
    var h = '<li class="cdm-card cdm-card--c" id="c-' + esc(c.id) + '" tabindex="-1" data-sauna="' + (c.sauna ? 1 : 0) + '">';
    h += '<p class="cdm-tag ' + (c.sauna ? "cdm-tag--sauna" : "cdm-tag--pool") + '">' + (c.sauna ? "Sauna" + (c.indoorPools ? " + indoor pool" : "") : "Indoor pool") + "</p>";
    h += '<h3 class="cdm-name">' + esc(c.name) + "</h3>";
    h += '<p class="cdm-addr">' + esc(titleCase(c.address)) + "</p>";
    if (c.inspections.length) {
      h += '<p class="cdm-k2">Latest SwimSafe inspections</p><ul class="cdm-inslist">' + c.inspections.map(insLine).join("") + "</ul>";
    } else {
      h += '<p class="cdm-k2">No SwimSafe record matched to this centre.</p>';
    }
    h += '<p class="cdm-links"><button type="button" class="dvx-btn cdm-show" data-show="c:' + esc(c.id) + '">Show on map</button> <a href="' + esc(c.url) + '">Hours and drop-in swims (City page)</a></p>';
    return h + "</li>";
  }

  function tempsTable() {
    var ms = [5, 6, 7, 8, 9];
    var h = "<caption>Median water temperature, °C, from City staff observations " + esc(S.obsYears ? S.obsYears[0] + " to " + S.obsYears[1] : "") + "</caption>";
    h += '<thead><tr><th scope="col">Beach</th>' + ms.map(function (m) { return '<th scope="col">' + MONTHS[m] + "</th>"; }).join("") + "</tr></thead><tbody>";
    sortedBeaches().forEach(function (b) {
      h += '<tr><th scope="row">' + esc(b.name) + "</th>" + ms.map(function (m) {
        var t = b.waterTempByMonth[m];
        return "<td>" + (t ? '<span class="cdm-t" style="--t:' + Math.min(1, Math.max(0, (t.median - 8) / 14)).toFixed(2) + '">' + t.median.toFixed(1).replace(/\.0$/, "") + "</span>" : "—") + "</td>";
      }).join("") + "</tr>";
    });
    return h + "</tbody>";
  }

  function sortedBeaches() { return S.beaches.slice().sort(function (a, b) { return a.lon - b.lon; }); }
  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

  function popupBeach(b) {
    var gm = latestGm(b), st = seasonStats(b);
    return '<div class="cdm-pop"><p class="cdm-pop-k">Beach</p><p class="cdm-pop-n">' + esc(b.name) + "</p>" +
      '<p class="cdm-pop-c">' + (gm == null ? "No result in the " + esc(S.season) + " season." : "Last result: <b>" + gm + "</b> E. coli / 100 mL, " + esc(fmtDate(b.latest.date)) + ".") + "</p>" +
      (st ? '<p class="cdm-pop-c">' + esc(S.season) + ": " + st.over100 + " of " + st.n + " days at 100 or more.</p>" : "") +
      (b.waterTempByMonth[6] ? '<p class="cdm-pop-c">Typical June water: ' + b.waterTempByMonth[6].median + " °C.</p>" : "") +
      '<p class="cdm-pop-l"><a href="#b-' + slug(b.name) + '" data-go="b-' + slug(b.name) + '">Details</a> <a href="' + BEACH_PAGE + '">Today\'s status (City)</a></p></div>';
  }
  function popupCentre(c) {
    return '<div class="cdm-pop"><p class="cdm-pop-k">' + (c.sauna ? "Recreation centre with a sauna" : "Recreation centre with an indoor pool") + '</p><p class="cdm-pop-n">' + esc(c.name) + "</p>" +
      '<p class="cdm-pop-c">' + esc(titleCase(c.address)) + "</p>" +
      (c.inspections.length ? '<ul class="cdm-inslist cdm-inslist--s">' + c.inspections.slice(0, 4).map(insLine).join("") + "</ul>" : "") +
      '<p class="cdm-pop-l"><a href="' + esc(c.url) + '">City page</a> <a href="#c-' + esc(c.id) + '" data-go="c-' + esc(c.id) + '">Details</a></p></div>';
  }

  function buildMap() {
    if (!window.L) { $("#cdm-map").classList.add("cdm-map--off"); return; }
    var el = $("#cdm-map"); el.innerHTML = "";
    map = L.map(el, { scrollWheelZoom: false, zoomSnap: 0.5 }).setView([43.70, -79.39], 10.5);
    var tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    tiles.on("tileerror", function () { el.classList.add("cdm-map--notiles"); });
    map.on("click", function () { map.scrollWheelZoom.enable(); });
    map.attributionControl.addAttribution('Data: <a href="https://open.toronto.ca/">City of Toronto</a>, OGL – Toronto');
    layers.beaches = L.layerGroup().addTo(map);
    layers.sauna = L.layerGroup().addTo(map);
    layers.pool = L.layerGroup().addTo(map);
    el.addEventListener("click", function (e) {
      var a = e.target.closest("[data-go]");
      if (a) { e.preventDefault(); focusCard(a.getAttribute("data-go")); }
    });
  }

  function drawMarkers() {
    if (!map) return;
    Object.keys(layers).forEach(function (k) { layers[k].clearLayers(); });
    markers = {};
    S.beaches.forEach(function (b) {
      var gm = latestGm(b);
      var icon = L.divIcon({ className: "cdm-pin cdm-pin--beach", html: '<span class="cdm-dot cdm-b' + band(gm) + '"></span>', iconSize: [30, 30] });
      var m = L.marker([b.lat, b.lon], { icon: icon, title: b.name + (gm == null ? "" : ": last result " + gm), alt: b.name, riseOnHover: true }).bindPopup(popupBeach(b), { maxWidth: 280 });
      m.addTo(layers.beaches); markers["b:" + b.name] = m;
    });
    S.centres.forEach(function (c) {
      var icon = L.divIcon({ className: "cdm-pin cdm-pin--c", html: '<span class="cdm-sq ' + (c.sauna ? "cdm-sq--sauna" : "cdm-sq--pool") + '"></span>', iconSize: [26, 26] });
      var m = L.marker([c.lat, c.lon], { icon: icon, title: c.name + (c.sauna ? " (sauna)" : " (indoor pool)"), alt: c.name }).bindPopup(popupCentre(c), { maxWidth: 300 });
      m.addTo(c.sauna ? layers.sauna : layers.pool); markers["c:" + c.id] = m;
    });
    if (!drawMarkers.fitted) {
      drawMarkers.fitted = true;
      var pts = S.beaches.concat(S.centres).map(function (x) { return [x.lat, x.lon]; });
      map.fitBounds(pts, { padding: [16, 16] });
    }
  }

  function focusCard(id) {
    var el = document.getElementById(id);
    if (!el) return;
    if (el.hidden) { $('[data-a="saunaonly"]').checked = false; filterCentres(); }
    el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
  }

  function filterCentres() {
    var only = $('[data-a="saunaonly"]').checked;
    document.querySelectorAll(".cdm-card--c").forEach(function (li) { li.hidden = only && li.getAttribute("data-sauna") !== "1"; });
  }

  function renderSources() {
    var keys = ["water", "obs", "swimsafe", "programs", "places"];
    var note = { water: "daily E. coli results by sampling point, June to Labour Day", obs: "daily staff observations: water and air temperature, waves, clarity, waterfowl", swimsafe: "inspections of pools and hot tubs", programs: "the list of City facilities, used for the Indoor Pool and Sauna entries", places: "location, address and City page of each centre" };
    out("sources").innerHTML = keys.map(function (k) {
      var s = S.sources[k];
      var isLive = live[k] ? " Newest records loaded live from the API." : "";
      return '<li><a href="' + esc(s.url) + '">' + esc(s.title) + "</a>, " + esc(s.publisher || "City of Toronto") + ": " + note[k] + ". Last refreshed on the portal " + esc(fmtDate(s.last_refreshed)) + "." + isLive + "</li>";
    }).join("");
  }

  function renderAll() {
    var bs = sortedBeaches();
    out("beaches").innerHTML = bs.map(beachCard).join("");
    out("centres").innerHTML = S.centres.map(centreCard).join("");
    filterCentres();
    out("temps").innerHTML = tempsTable();
    var lastDates = bs.map(function (b) { return b.latest && b.latest.date; }).filter(Boolean).sort();
    var last = lastDates[lastDates.length - 1];
    var inSeason = last && daysAgo(last) <= 3;
    out("beachintro").innerHTML = inSeason
      ? "Sorted west to east. Results are from the samples taken on the date shown; lab results usually take about a day."
      : "Sorted west to east. <strong>The " + esc(S.season) + " sampling season is over</strong>: the last results are from " + esc(fmtDate(last)) + ". The City samples these beaches daily from June to Labour Day, so there are no new results until next summer.";
    var j = S.beaches.map(function (b) { return b.waterTempByMonth[6] && b.waterTempByMonth[6].median; }).filter(Boolean);
    if (j.length) {
      out("seasonsub").textContent = "Median water temperature measured by City staff at each beach, by month. Even in June the typical reading is " + Math.min.apply(null, j) + " to " + Math.max.apply(null, j) + " °C.";
    }
    renderSources();
    drawMarkers();
  }

  function setStatus(ok, failed) {
    var gen = S.generated ? fmtDate(S.generated.slice(0, 10)) : "";
    var t = new Date();
    var hhmm = t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    out("status").innerHTML = ok
      ? '<span class="cdm-live">Live</span> Newest records loaded from the City of Toronto Open Data API at ' + esc(hhmm) + "." + (failed ? " Some requests failed; those parts use the copy saved on " + esc(gen) + "." : "")
      : '<span class="cdm-live cdm-live--off">Saved copy</span> The City API could not be reached, so this is the copy saved on ' + esc(gen) + ".";
  }

  function init() {
    buildMap();
    document.querySelectorAll("[data-layer]").forEach(function (cb) {
      cb.addEventListener("change", function () {
        if (!map) return;
        var l = layers[cb.getAttribute("data-layer")];
        cb.checked ? l.addTo(map) : map.removeLayer(l);
      });
    });
    $('[data-a="saunaonly"]').addEventListener("change", filterCentres);
    document.addEventListener("click", function (e) {
      var b = e.target.closest("[data-show]");
      if (!b || !map) return;
      var m = markers[b.getAttribute("data-show")];
      if (!m) return;
      var key = b.getAttribute("data-show"), layer = "beaches";
      if (key.charAt(0) === "c") {
        var c = S.centres.find(function (x) { return "c:" + x.id === key; });
        layer = c && c.sauna ? "sauna" : "pool";
      }
      var tog = document.querySelector('[data-layer="' + layer + '"]');
      if (tog && !tog.checked) { tog.checked = true; tog.dispatchEvent(new Event("change")); }
      $("#cdm-map").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      map.setView(m.getLatLng(), Math.max(map.getZoom(), 14));
      m.openPopup();
    });

    fetch("data/snapshot.json").then(function (r) { return r.json(); }).then(function (snap) {
      S = snap;
      renderAll();
      out("status").textContent = "Saved copy loaded. Asking the City of Toronto Open Data API for newer records…";
      var jobs = [liveWater(), liveObs(), liveSwimSafe(), liveMeta()].map(function (p) { return p.then(function () { return true; }, function () { return false; }); });
      return Promise.all(jobs).then(function (res) {
        var okN = res.filter(Boolean).length;
        renderAll();
        setStatus(okN > 0, okN < res.length);
      });
    }).catch(function () {
      out("status").textContent = "The data could not be loaded. Please reload the page.";
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
