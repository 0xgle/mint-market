/* Mint Market by 0xgle. (c) 2026 0xgle. All rights reserved. */
(function () {
  "use strict";

  var WORDS = window.MM_WORDS;
  var CUT = 0.95;           // the auction house keeps 5%
  var SHARDS = 64;
  var PAGE = 100;           // rows per page in the price list
  var ICONS = "https://render.worldofwarcraft.com/{r}/icons/56/{i}.jpg";

  var S = {
    lang: pick(store("lang"), navLang()),
    region: store("region") || "eu",
    house: store("house"),
    meta: null, names: null, vendor: null, index: null, byId: null, shards: {},
    prices: { q: "", sort: "value", shown: PAGE },
    playsTab: "mistakes"
  };

  // ----------------------------------------------------------- utilities
  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem("mm." + key);
      localStorage.setItem("mm." + key, value);
    } catch (e) { return null; }
  }
  function navLang() {
    var l = (navigator.language || "en").slice(0, 2).toLowerCase();
    return WORDS[l] ? l : "en";
  }
  function pick(a, b) { return a && WORDS[a] ? a : b; }
  function t(key, vars) {
    var s = (WORDS[S.lang] && WORDS[S.lang][key]) || WORDS.en[key] || key;
    if (vars) for (var k in vars) s = s.split("{" + k + "}").join(vars[k]);
    return s;
  }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "text") e.textContent = v;
      else if (k === "html") e.innerHTML = v;          // only ever our own words
      else if (k === "class") e.className = v;
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    (kids || []).forEach(function (c) {
      if (c == null || c === false) return;
      e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    });
    return e;
  }
  function svg(tag, attrs, kids) {
    var e = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (var k in attrs || {}) { if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); }
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function getJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(url + " " + r.status);
      return r.json();
    });
  }
  function num(n) { return Number(n).toLocaleString(locale()); }
  function locale() { return { en: "en-GB", pl: "pl-PL", es: "es-ES", de: "de-DE" }[S.lang] || "en-GB"; }

  // money: 12g 34s 56c with the coin colours of the game
  function money(c, signed) {
    var span = el("span", { class: "money" });
    if (c == null || isNaN(c)) { span.textContent = "—"; return span; }
    c = Math.round(c);
    if (c < 0) span.appendChild(el("span", { class: "neg", text: "−" }));
    else if (signed && c > 0) span.appendChild(el("span", { class: "up", text: "+" }));
    c = Math.abs(c);
    var g = Math.floor(c / 10000), s = Math.floor(c % 10000 / 100), k = c % 100;
    function part(v, cls) { span.appendChild(document.createTextNode(cls === "g" ? num(v) : String(v))); span.appendChild(el("i", { class: cls, text: cls })); }
    if (g) part(g, "g");
    if (s || (g && k)) part(s, "s");
    if ((k && g < 100) || (!g && !s)) part(k, "c");
    return span;
  }
  function pct(x) {
    if (x == null || !isFinite(x)) return el("span", { class: "muted", text: "—" });
    var v = Math.round(x * 100);
    return el("span", { class: v > 0 ? "up" : v < 0 ? "down" : "muted", text: (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + "%" });
  }
  function ago(ts) {
    var s = Date.now() / 1000 - ts;
    if (s < 90) return t("just_now");
    if (s < 5400) return t("ago_min", { n: Math.round(s / 60) });
    if (s < 172800) return t("ago_h", { n: Math.round(s / 3600) });
    return t("ago_d", { n: Math.round(s / 86400) });
  }
  function day(d) { return new Date(d * 86400000).toLocaleDateString(locale(), { day: "numeric", month: "short" }); }
  function hour(ts) { return new Date(ts * 1000).toLocaleString(locale(), { weekday: "short", hour: "2-digit", minute: "2-digit" }); }

  // --------------------------------------------------------------- items
  function info(id) {
    var n = S.names && S.names[id];
    return { id: id, name: n ? n[0] : "#" + id, q: n && n[1] ? n[1] : "", icon: n && n[2] ? n[2] : "", cls: n ? n[3] : null };
  }
  function icon(id, big) {
    var i = info(id);
    var box = el("span", { class: "ico" + (big ? " big" : "") + (i.q ? " q-" + i.q : ""), "aria-hidden": "true" });
    if (i.icon) {
      var img = el("img", { src: ICONS.replace("{r}", S.region).replace("{i}", i.icon), alt: "", loading: "lazy", width: big ? 64 : 36, height: big ? 64 : 36 });
      img.addEventListener("error", function () { box.textContent = i.name.charAt(0); });
      box.appendChild(img);
    } else {
      box.textContent = i.name.charAt(0) === "#" ? "?" : i.name.charAt(0);
    }
    return box;
  }
  function nameEl(id, tag) {
    var i = info(id);
    return el(tag || "span", { class: "name" + (i.q ? " q-" + i.q : ""), text: i.name });
  }
  function vendorOf(id) { return S.vendor && S.vendor[id] || 0; }
  function row(r) {
    // index row: [id, low, qty, usual, days, crowd, spark]
    return { id: r[0], low: r[1], qty: r[2], usual: r[3], days: r[4], crowd: r[5], spark: r[6] || [],
             change: r[1] && r[3] ? r[1] / r[3] - 1 : null };
  }

  // ---------------------------------------------------------------- data
  function houseList() {
    var reg = S.meta && S.meta.regions && S.meta.regions[S.region];
    var out = [];
    if (!reg) return out;
    for (var k in reg.houses) out.push(reg.houses[k]);
    out.sort(function (a, b) { return a.id - b.id; });
    return out;
  }
  function currentHouse() {
    var list = houseList();
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(S.house)) return list[i];
    return null;
  }
  function houseName(h) {
    if (!h) return "";
    return (h.faction && h.rules) ? h.faction + " " + h.rules : (h.name || String(h.id));
  }
  function base() { return "data/" + S.region + "/" + S.house + "/"; }

  function loadMeta() {
    return getJSON("data/meta.json").then(function (m) {
      S.meta = m;
      if (!m.regions[S.region]) S.region = Object.keys(m.regions)[0];
      var h = currentHouse();
      if (!h || h.empty) {
        // the busiest house of the region is the best first look
        var best = null;
        houseList().forEach(function (x) { if (!x.empty && (!best || (x.auctions || 0) > (best.auctions || 0))) best = x; });
        S.house = best ? String(best.id) : null;
      }
    });
  }
  function loadNames() {
    return Promise.all([getJSON("data/names-" + S.lang + ".json").catch(function () { return getJSON("data/names-en.json"); }),
                        getJSON("data/vendor.json").catch(function () { return {}; })])
      .then(function (r) { S.names = r[0]; S.vendor = r[1]; });
  }
  function loadIndex() {
    if (!S.house) { S.index = null; return Promise.resolve(); }
    var key = S.region + "/" + S.house;
    if (S.index && S.index.key === key) return Promise.resolve();
    return getJSON(base() + "index.json").then(function (d) {
      S.index = { key: key, ts: d.ts, rows: d.rows.map(row) };
      S.byId = {};
      S.index.rows.forEach(function (r) { S.byId[r.id] = r; });
      S.shards = {};
    });
  }
  function loadItem(id) {
    var s = id % SHARDS;
    if (S.shards[s]) return Promise.resolve(S.shards[s][id]);
    return getJSON(base() + "items/" + s + ".json").then(function (d) { S.shards[s] = d; return d[id]; });
  }

  // ------------------------------------------------------------ analysis
  var SMELT = null;
  function smeltTable() {
    if (SMELT) return SMELT;
    SMELT = [];
    var m = (S.meta && S.meta.smelt) || {};
    for (var bar in m) {
      var made = m[bar][0], parts = m[bar][1];
      if (parts.length === 1) SMELT.push({ bar: +bar, ore: parts[0][0], need: parts[0][1] / made });
    }
    return SMELT;
  }
  function marketOf(r) { return r.crowd || r.low; }
  // a real market: a stackable trade good, not one piece of armour with a random suffix
  function market(r, minUsual) {
    var c = info(r.id).cls;
    if (c === 2 || c === 4) return false;           // weapons and armour
    return r.usual >= minUsual && r.qty >= (c == null ? 20 : 10);
  }
  function ores() {
    var out = [];
    smeltTable().forEach(function (s) {
      var o = S.byId[s.ore], b = S.byId[s.bar];
      var asOre = o && o.low ? Math.max(marketOf(o) * CUT, vendorOf(s.ore)) : null;
      var asBar = b && b.low ? Math.max(marketOf(b) * CUT, vendorOf(s.bar)) / s.need : null;
      if (asOre || asBar) out.push({ id: s.ore, bar: s.bar, asOre: asOre, asBar: asBar, best: asBar && (!asOre || asBar > asOre) ? "bar" : "ore" });
    });
    out.sort(function (a, b) { return Math.max(b.asOre || 0, b.asBar || 0) - Math.max(a.asOre || 0, a.asBar || 0); });
    return out;
  }
  // a single cheap auction while the crowd stands near the usual price
  function mistakes() {
    var out = [];
    S.index.rows.forEach(function (r) {
      if (!r.low || !r.usual || !r.crowd || r.days < 4 || !market(r, 100)) return;
      if (r.low > r.usual * 0.8 || r.crowd < r.usual * 0.9) return;
      var profit = r.crowd * CUT - 1 - r.low;
      if (profit > 0) out.push({ r: r, buy: r.low, sell: r.crowd - 1, profit: profit });
    });
    return out.sort(function (a, b) { return b.profit - a.profit; });
  }
  function underVendor() {
    var out = [];
    S.index.rows.forEach(function (r) {
      var v = vendorOf(r.id);
      if (r.low && v && r.low < v) out.push({ r: r, buy: r.low, sell: v, profit: v - r.low });
    });
    return out.sort(function (a, b) { return b.profit - a.profit; });
  }
  function spikes() {
    return S.index.rows.filter(function (r) { return r.change != null && r.change >= 0.5 && r.days >= 4 && market(r, 2000) && r.change <= 5; })
      .sort(function (a, b) { return b.change - a.change; });
  }
  function movers(dir) {
    return S.index.rows.filter(function (r) {
      return r.change != null && r.days >= 3 && market(r, 2000) && (dir > 0 ? r.change >= 0.15 && r.change <= 3 : r.change <= -0.15 && r.change >= -0.9);
    }).sort(function (a, b) { return dir > 0 ? b.change - a.change : a.change - b.change; });
  }

  // -------------------------------------------------------------- pieces
  function sparkline(values) {
    if (!values || values.length < 2) return el("span", { class: "muted", text: "—" });
    var w = 84, h = 24, lo = Math.min.apply(null, values), hi = Math.max.apply(null, values), span = hi - lo || 1;
    var pts = values.map(function (v, i) { return (i * w / (values.length - 1)).toFixed(1) + "," + (h - 3 - (v - lo) * (h - 6) / span).toFixed(1); }).join(" ");
    var last = values[values.length - 1], first = values[0];
    return svg("svg", { class: "spark", viewBox: "0 0 " + w + " " + h, "aria-hidden": "true" },
      [svg("polyline", { points: pts, fill: "none", stroke: last >= first ? "#3ddc97" : "#ff6d60", "stroke-width": "1.6" })]);
  }
  function itemLink(id, right, sub) {
    return el("li", {}, [el("a", { class: "row", href: "#/item/" + id }, [
      icon(id), el("span", {}, [nameEl(id), sub ? el("div", { class: "sub" }, [sub]) : null]), el("span", { class: "right" }, [right])
    ])]);
  }
  function emptyBox(title, text) { return el("div", { class: "empty" }, [el("b", { text: title }), text]); }

  // ----------------------------------------------------------- the frame
  var main = document.getElementById("main");

  function brand() {
    return el("a", { class: "brand", href: "#/" }, [
      svg("svg", { viewBox: "0 0 32 32", "aria-hidden": "true" }, [
        svg("circle", { cx: 16, cy: 16, r: 14.5, fill: "none", stroke: "#e8bc5e", "stroke-width": "1.5" }),
        svg("circle", { cx: 16, cy: 16, r: 11, fill: "none", stroke: "#e8bc5e", "stroke-width": ".8", "stroke-dasharray": "1.2 2" }),
        svg("path", { d: "M10.5 21V11.5l5.5 6 5.5-6V21", fill: "none", stroke: "#3ddc97", "stroke-width": "2.4", "stroke-linecap": "round", "stroke-linejoin": "round" })
      ]),
      el("b", { text: "Mint" }), el("span", { text: "Market" })
    ]);
  }
  function selectBox(label, value, options, onChange) {
    var s = el("select", { "aria-label": label, onchange: function () { onChange(s.value); } },
      options.map(function (o) { return el("option", { value: o[0], text: o[1], selected: String(o[0]) === String(value) }); }));
    return el("label", { class: "select" }, [el("span", { class: "sr", text: label }), s]);
  }
  function renderBar(route) {
    var bar = document.getElementById("bar");
    var regions = S.meta ? Object.keys(S.meta.regions) : [];
    var houses = houseList().filter(function (h) { return !h.empty; });
    var nav = [["#/", "nav_home", "home"], ["#/prices", "nav_items", "prices"], ["#/plays", "nav_plays", "plays"], ["#/mint", "nav_mint", "mint"], ["#/about", "nav_about", "about"]];
    bar.replaceChildren(el("div", { class: "wrap" }, [
      brand(),
      el("nav", { class: "nav", "aria-label": "Main" }, nav.map(function (n) {
        return el("a", { href: n[0], text: t(n[1]), "aria-current": route === n[2] ? "page" : null });
      })),
      el("div", { class: "spacer" }),
      el("div", { class: "picker" }, [
        regions.length > 1 ? selectBox(t("region"), S.region, regions.map(function (r) { return [r, r.toUpperCase()]; }), function (v) {
          S.region = v; store("region", v); S.house = null; S.index = null; SMELT = null; boot();
        }) : null,
        houses.length ? selectBox(t("house"), S.house, houses.map(function (h) { return [h.id, houseName(h)]; }), function (v) {
          S.house = v; store("house", v); S.index = null; route_();
        }) : null,
        selectBox(t("language"), S.lang, Object.keys(WORDS).map(function (l) { return [l, WORDS[l].lang]; }), function (v) {
          S.lang = v; store("lang", v); document.documentElement.lang = v; loadNames().then(route_);
        })
      ])
    ]));
  }
  function renderFooter() {
    document.getElementById("foot").replaceChildren(el("div", { class: "wrap" }, [
      el("p", { text: t("footer_legal") }),
      el("p", {}, [t("footer_by") + " · ", el("a", { href: "#/about", text: t("nav_about") })])
    ]));
  }

  // ----------------------------------------------------------- search box
  function searchBox(big) {
    var wrap = el("div", { class: "search", role: "combobox", "aria-expanded": "false", "aria-haspopup": "listbox" });
    var input = el("input", { type: "search", placeholder: t("search_ph"), "aria-label": t("search_label"), autocomplete: "off", spellcheck: "false" });
    var list = el("div", { class: "suggest", role: "listbox", hidden: true });
    var hits = [], sel = -1;
    function show() {
      var q = input.value.trim().toLowerCase();
      hits = [];
      if (q.length >= 2 && S.index) {
        var starts = [], has = [];
        S.index.rows.forEach(function (r) {
          var n = info(r.id).name.toLowerCase();
          if (n.indexOf(q) === 0) starts.push(r); else if (n.indexOf(q) > 0 || String(r.id) === q) has.push(r);
        });
        var byValue = function (a, b) { return (b.low || 0) * (b.qty || 0) - (a.low || 0) * (a.qty || 0); };
        hits = starts.sort(byValue).concat(has.sort(byValue)).slice(0, 8);
      }
      sel = -1;
      list.replaceChildren.apply(list, hits.map(function (r, i) {
        return el("a", { href: "#/item/" + r.id, role: "option", id: "sg" + i }, [icon(r.id), nameEl(r.id), money(r.low)]);
      }));
      list.hidden = hits.length === 0;
      wrap.setAttribute("aria-expanded", hits.length ? "true" : "false");
    }
    function mark() {
      Array.prototype.forEach.call(list.children, function (a, i) { a.setAttribute("aria-selected", i === sel ? "true" : "false"); });
    }
    input.addEventListener("input", show);
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { sel = Math.min(hits.length - 1, sel + 1); mark(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { sel = Math.max(-1, sel - 1); mark(); e.preventDefault(); }
      else if (e.key === "Enter" && hits.length) { location.hash = "#/item/" + hits[Math.max(0, sel)].id; }
      else if (e.key === "Escape") { list.hidden = true; }
    });
    input.addEventListener("blur", function () { setTimeout(function () { list.hidden = true; }, 150); });
    wrap.appendChild(svg("svg", { viewBox: "0 0 20 20", "aria-hidden": "true" }, [
      svg("circle", { cx: 8.5, cy: 8.5, r: 6, fill: "none", stroke: "currentColor", "stroke-width": "2" }),
      svg("path", { d: "M13 13l5 5", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" })]));
    wrap.appendChild(input);
    if (big) wrap.appendChild(el("kbd", { text: "/" }));
    wrap.appendChild(list);
    wrap.focusInput = function () { input.focus(); };
    return wrap;
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && !/input|select|textarea/i.test(document.activeElement.tagName)) {
      var i = document.querySelector(".search input");
      if (i) { e.preventDefault(); i.focus(); }
    }
  });

  // ---------------------------------------------------------------- pages
  function needHouse() {
    if (S.index) return null;
    return el("div", { class: "wrap section" }, [emptyBox(t("no_data"), t("no_data_text"))]);
  }
  function pulse(h) {
    var reads = (h && h.reads) || [];
    var now = Math.floor(Date.now() / 3600000);
    var have = {};
    reads.forEach(function (ts) { have[Math.floor(ts / 3600)] = true; });
    var ticks = el("div", { class: "ticks", role: "img", "aria-label": t("readings_48") + ": " + t("h_count", { n: reads.length }) });
    for (var i = 47; i >= 0; i--) {
      var on = have[now - i];
      ticks.appendChild(el("span", { class: on ? (i < 2 ? "now" : "on") : "", title: hour((now - i) * 3600) }));
    }
    return el("div", { class: "pulse" }, [ticks, el("span", { text: t("updated", { ago: ago(S.index.ts) }) + " " + t("h_count", { n: reads.length }) + "." })]);
  }

  var pages = {};

  pages.home = function () {
    var miss = needHouse(); if (miss) return [miss];
    var h = currentHouse();
    var regionName = t(S.region);
    var rows = S.index.rows;
    var live = rows.filter(function (r) { return r.low; });
    var value = 0, up = 0, down = 0;
    live.forEach(function (r) {
      value += r.low * r.qty;
      if (r.change != null && r.days >= 3 && market(r, 2000)) { if (r.change >= 0.15) up++; else if (r.change <= -0.15) down++; }
    });
    var search = searchBox(true);
    var hero = el("section", { class: "hero" }, [el("div", { class: "wrap" }, [
      el("p", { class: "house-line", text: houseName(h) + ", " + regionName }),
      el("h1", { text: t("hero_title") }),
      search,
      pulse(h)
    ])]);
    var figures = el("div", { class: "wrap" }, [el("div", { class: "figures" }, [
      el("div", {}, [el("p", { text: t("fig_items") }), el("b", { text: num(live.length) }), el("span", { text: t("fig_items_sub", { n: num(h.auctions || 0) }) })]),
      el("div", {}, [el("p", { text: t("fig_value") }), el("b", {}, [money(value)]), el("span", { text: t("fig_value_sub") })]),
      el("div", {}, [el("p", { text: t("fig_up") }), el("b", { class: "up", text: num(up) }), el("span", { text: t("fig_vs") })]),
      el("div", {}, [el("p", { text: t("fig_down") }), el("b", { class: "down", text: num(down) }), el("span", { text: t("fig_vs") })])
    ])]);

    var mis = mistakes().slice(0, 6);
    var plays = el("section", { class: "section" }, [el("div", { class: "wrap" }, [
      el("h2", { text: t("plays_title") }), el("p", { class: "lede", text: t("plays_lede") }),
      mis.length ? el("div", { class: "panel" }, [el("ul", { class: "rows" }, mis.map(function (m) {
        var sub = el("span", {}, [t("col_buy") + " ", money(m.buy), "  " + t("col_sell") + " ", money(m.sell)]);
        return itemLink(m.r.id, money(m.profit, true), sub);
      }))]) : el("div", { class: "panel" }, [emptyBox(t("nothing_now"), t("nothing_now_text"))])
    ])]);

    var mUp = movers(1).slice(0, 8), mDown = movers(-1).slice(0, 8);
    function moverList(list) {
      if (!list.length) return emptyBox(t("nothing_now"), "");
      return el("ul", { class: "rows" }, list.map(function (r) {
        return itemLink(r.id, pct(r.change), el("span", {}, [money(r.low), "  ", el("span", { class: "muted", text: t("col_usual").toLowerCase() + " " }), money(r.usual)]));
      }));
    }
    var moversEl = el("section", { class: "section" }, [el("div", { class: "wrap" }, [
      el("p", { class: "lede", text: t("movers_lede") }),
      el("div", { class: "cols" }, [
        el("div", { class: "panel" }, [el("h3", { text: t("movers_up") }), moverList(mUp)]),
        el("div", { class: "panel" }, [el("h3", { text: t("movers_down") }), moverList(mDown)])
      ])
    ])]);

    var oreList = ores().slice(0, 9);
    var oreEl = oreList.length ? el("section", { class: "section" }, [el("div", { class: "wrap" }, [
      el("h2", { text: t("ore_title") }), el("p", { class: "lede", text: t("ore_lede") }), oreTable(oreList)
    ])]) : null;

    var cta = el("section", { class: "section" }, [el("div", { class: "wrap" }, [el("div", { class: "panel", style: "padding:24px 26px" }, [
      el("h2", { text: t("get_mint_title") }), el("p", { class: "lede", text: t("get_mint_text") }),
      el("a", { class: "btn primary", href: "#/mint", text: t("get_mint_btn") })
    ])])]);
    setTimeout(function () { if (window.innerWidth > 640) search.focusInput(); }, 0);
    return [hero, figures, plays, moversEl, oreEl, cta];
  };

  function oreTable(list) {
    var body = list.map(function (o) {
      return el("tr", { class: "link", onclick: function () { location.hash = "#/item/" + o.id; } }, [
        el("td", {}, [el("a", { class: "item", href: "#/item/" + o.id }, [icon(o.id), nameEl(o.id)])]),
        el("td", { class: "num" }, [money(o.asOre)]),
        el("td", { class: "num" }, [money(o.asBar)]),
        el("td", {}, [el("span", { class: o.best === "bar" ? "up" : "muted", text: o.best === "bar" ? t("smelt") : t("sell_ore") })])
      ]);
    });
    return el("div", { class: "scroll" }, [el("table", { class: "table" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: t("col_item") }), el("th", { class: "num", text: t("col_as_ore") }), el("th", { class: "num", text: t("col_as_bar") }), el("th", { text: t("col_best") })])]),
      el("tbody", {}, body)
    ])]);
  }

  pages.prices = function () {
    var miss = needHouse(); if (miss) return [miss];
    var P = S.prices;
    var box = el("div");
    var sorts = { value: function (a, b) { return (b.low || 0) * b.qty - (a.low || 0) * a.qty; },
                  up: function (a, b) { return (b.change == null ? -9 : b.change) - (a.change == null ? -9 : a.change); },
                  down: function (a, b) { return (a.change == null ? 9 : a.change) - (b.change == null ? 9 : b.change); },
                  qty: function (a, b) { return b.qty - a.qty; },
                  name: function (a, b) { return info(a.id).name.localeCompare(info(b.id).name, locale()); } };
    function draw() {
      var q = P.q.trim().toLowerCase();
      var list = S.index.rows.filter(function (r) { return r.low && (!q || info(r.id).name.toLowerCase().indexOf(q) >= 0 || String(r.id) === q); });
      if (P.sort === "up" || P.sort === "down") list = list.filter(function (r) { return r.change != null && r.days >= 3 && r.usual >= 100 && Math.abs(r.change) <= 5; });
      list.sort(sorts[P.sort]);
      var shown = list.slice(0, P.shown);
      var table = el("div", { class: "scroll" }, [el("table", { class: "table" }, [
        el("thead", {}, [el("tr", {}, [
          el("th", { text: t("col_item") }), el("th", { class: "num", text: t("col_now") }), el("th", { class: "num hide-s", text: t("col_usual") }),
          el("th", { class: "num", text: t("col_change") }), el("th", { class: "num hide-m", text: t("col_listed") }), el("th", { class: "hide-m", text: t("col_trend") })])]),
        el("tbody", {}, shown.map(function (r) {
          return el("tr", { class: "link", onclick: function () { location.hash = "#/item/" + r.id; } }, [
            el("td", {}, [el("a", { class: "item", href: "#/item/" + r.id }, [icon(r.id), nameEl(r.id)])]),
            el("td", { class: "num" }, [money(r.low)]), el("td", { class: "num hide-s" }, [money(r.usual)]),
            el("td", { class: "num" }, [pct(r.change)]), el("td", { class: "num hide-m", text: num(r.qty) }),
            el("td", { class: "hide-m" }, [sparkline(r.spark)])
          ]);
        }))
      ])]);
      var kids = [el("p", { class: "muted", text: t("shown", { a: num(shown.length), b: num(list.length) }) }), table];
      if (list.length > shown.length) kids.push(el("button", { class: "btn more", text: t("show_more", { n: Math.min(PAGE, list.length - shown.length) }), onclick: function () { P.shown += PAGE; draw(); } }));
      box.replaceChildren.apply(box, kids);
    }
    var input = el("input", { type: "search", placeholder: t("filter_ph"), "aria-label": t("filter_ph"), value: P.q,
      oninput: function () { P.q = input.value; P.shown = PAGE; clearTimeout(input.tm); input.tm = setTimeout(draw, 120); } });
    var sort = selectBox(t("sort"), P.sort, [["value", t("sort_value")], ["up", t("sort_up")], ["down", t("sort_down")], ["qty", t("sort_qty")], ["name", t("sort_name")]],
      function (v) { P.sort = v; P.shown = PAGE; draw(); });
    draw();
    return [el("section", { class: "section" }, [el("div", { class: "wrap" }, [
      el("h2", { text: t("items_title") }), el("p", { class: "lede", text: t("items_lede") }),
      el("div", { class: "tools" }, [input, sort]), box
    ])])];
  };

  // ----------------------------------------------------------- item page
  function chart(points, xLabel, opts) {
    var W = 920, H = 300, L = 92, R = 16, T = 16, B = 34;
    var wrap = el("div", { class: "chart-wrap" });
    if (points.length < 2) { wrap.appendChild(emptyBox("", t("item_days", { n: points.length }))); return wrap; }
    var ys = [];
    points.forEach(function (p) { ys.push(p.y); if (p.lo != null) ys.push(p.lo); if (p.hi != null) ys.push(p.hi); });
    if (opts.usual) ys.push(opts.usual);
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    if (hi === lo) { hi = lo * 1.1 + 1; lo = Math.max(0, lo * 0.9); }
    var pad = (hi - lo) * 0.08; hi += pad; lo = Math.max(0, lo - pad);
    var x0 = points[0].x, x1 = points[points.length - 1].x;
    function X(x) { return L + (x - x0) * (W - L - R) / ((x1 - x0) || 1); }
    function Y(y) { return T + (hi - y) * (H - T - B) / (hi - lo); }
    var kids = [];
    var grid = svg("g", { class: "grid" }), axis = svg("g", { class: "axis" });
    for (var i = 0; i <= 4; i++) {
      var v = lo + (hi - lo) * i / 4;
      grid.appendChild(svg("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v) }));
      axis.appendChild(svg("text", { x: L - 10, y: Y(v) + 4, "text-anchor": "end", text: moneyText(v) }));
    }
    var step = Math.max(1, Math.ceil(points.length / 7));
    points.forEach(function (p, j) { if ((j % step === 0 && j <= points.length - 1 - step / 2) || j === points.length - 1) axis.appendChild(svg("text", { x: X(p.x), y: H - 10, "text-anchor": "middle", text: xLabel(p.x) })); });
    kids.push(grid, axis);
    if (points.some(function (p) { return p.hi != null && p.hi !== p.lo; })) {
      var top = points.map(function (p) { return X(p.x).toFixed(1) + "," + Y(p.hi).toFixed(1); });
      var bot = points.slice().reverse().map(function (p) { return X(p.x).toFixed(1) + "," + Y(p.lo).toFixed(1); });
      kids.push(svg("polygon", { class: "band", points: top.concat(bot).join(" ") }));
    }
    if (opts.usual) kids.push(svg("line", { class: "usual", x1: L, x2: W - R, y1: Y(opts.usual), y2: Y(opts.usual) }));
    kids.push(svg("polyline", { class: "line" + (opts.hour ? " hour" : ""), points: points.map(function (p) { return X(p.x).toFixed(1) + "," + Y(p.y).toFixed(1); }).join(" ") }));
    var dot = svg("circle", { r: 5, fill: opts.hour ? "#3ddc97" : "#e8bc5e", stroke: "#15171b", "stroke-width": "2", visibility: "hidden" });
    kids.push(dot);
    var box = svg("svg", { class: "chart", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": opts.label }, kids);
    var tip = el("div", { class: "tip" });
    function near(evt) {
      var r = box.getBoundingClientRect();
      var px = (evt.clientX - r.left) * W / r.width;
      var best = points[0];
      points.forEach(function (p) { if (Math.abs(X(p.x) - px) < Math.abs(X(best.x) - px)) best = p; });
      dot.setAttribute("cx", X(best.x)); dot.setAttribute("cy", Y(best.y)); dot.setAttribute("visibility", "visible");
      tip.replaceChildren(el("div", { class: "muted", text: xLabel(best.x, true) }), money(best.y));
      tip.style.left = (X(best.x) * r.width / W) + "px"; tip.style.top = (Y(best.y) * r.height / H) + "px"; tip.style.display = "block";
    }
    box.addEventListener("pointermove", near);
    box.addEventListener("pointerleave", function () { tip.style.display = "none"; dot.setAttribute("visibility", "hidden"); });
    wrap.appendChild(box); wrap.appendChild(tip);
    return wrap;
  }
  function moneyText(c) {
    c = Math.round(c);
    var g = Math.floor(c / 10000), s = Math.floor(c % 10000 / 100), k = c % 100;
    if (g >= 100) return num(g) + "g";
    if (g) return g + "g " + s + "s";
    if (s) return s + "s " + k + "c";
    return k + "c";
  }

  pages.item = function (id) {
    var miss = needHouse(); if (miss) return [miss];
    id = +id;
    var r = S.byId[id];
    var holder = el("div", { class: "wrap" }, [el("p", { class: "muted", text: t("loading") + "…" })]);
    loadItem(id).then(function (e) {
      if (!e && !r) { holder.replaceChildren(emptyBox(t("not_found"), t("not_found_text"))); return; }
      e = e || { b: [], h: [], d: [] };
      var i = info(id);
      var live = r && r.low;
      var head = el("div", { class: "item-head" }, [icon(id, true), el("div", {}, [
        el("h1", { class: i.q ? "q-" + i.q : "", text: i.name }),
        el("div", { class: "muted", text: (live ? "" : t("item_not_listed") + ". ") + t("item_days", { n: e.d.length }) + ", " + houseName(currentHouse()) })
      ])]);
      var vendor = vendorOf(id);
      var figures = el("div", { class: "price-now" }, [
        el("div", { class: "lead" }, [el("p", { text: t("item_now") }), live ? money(r.low) : el("b", { class: "muted", text: "—" })]),
        el("div", {}, [el("p", { text: t("item_usual") }), el("b", {}, [money(r && r.usual)])]),
        el("div", {}, [el("p", { text: t("item_change") }), el("b", {}, [pct(r && r.change)])]),
        el("div", {}, [el("p", { text: t("item_listed") }), el("b", { text: live ? num(r.qty) : "—" })]),
        el("div", {}, [el("p", { text: t("item_vendor") }), el("b", {}, [vendor ? money(vendor) : el("span", { class: "muted", text: "—" })])])
      ]);
      var daily = e.d.map(function (d) { return { x: d[0], y: d[2], lo: d[1], hi: d[3] }; });
      var hourly = e.h.map(function (h) { return { x: h[0], y: h[1] }; });
      var chartBox = el("div", { class: "panel", style: "padding:8px 10px 12px" });
      var tabs = el("div", { class: "tabs", role: "tablist", style: "margin:10px 8px 6px" });
      function showChart(which) {
        Array.prototype.forEach.call(tabs.children, function (b) { b.setAttribute("aria-selected", b.dataset.k === which ? "true" : "false"); });
        var c = which === "h" ? chart(hourly, function (x) { return hour(x); }, { hour: true, label: t("chart_hours") })
                              : chart(daily, function (x) { return day(x); }, { usual: r && r.usual, label: t("chart_days", { n: daily.length }) });
        chartBox.replaceChildren(tabs, c, which === "d" ? el("p", { class: "note", text: t("chart_band") }) : null);
      }
      [["d", t("chart_days", { n: daily.length })], ["h", t("chart_hours")]].forEach(function (b) {
        tabs.appendChild(el("button", { role: "tab", "data-k": b[0], text: b[1], onclick: function () { showChart(b[0]); } }));
      });
      showChart(daily.length >= 2 || hourly.length < 2 ? "d" : "h");

      var book = e.b || [];
      var crowdP = r && r.crowd;
      var maxQ = Math.max.apply(null, book.map(function (b) { return b[1]; }).concat([1]));
      var ladder = book.length ? el("ul", { class: "ladder" }, book.map(function (b) {
        var bar = el("span", { class: "fill" }); bar.style.width = Math.max(1, 100 * b[1] / maxQ) + "%";
        return el("li", { class: crowdP && b[0] >= crowdP ? "crowd" : "" }, [money(b[0]), el("span", {}, [bar]), el("span", { class: "q", text: num(b[1]) })]);
      })) : emptyBox(t("item_not_listed"), "");

      var across = el("div", { class: "panel" }, [el("h3", { text: t("houses_title") }), el("p", { class: "note", text: t("houses_lede") })]);
      var load = el("button", { class: "btn", style: "margin:0 18px 14px", text: t("houses_load"), onclick: function () { load.disabled = true; compareHouses(id, across, load); } });
      across.appendChild(load);

      holder.replaceChildren(head, figures,
        el("section", { class: "section" }, [chartBox]),
        el("section", { class: "section" }, [el("div", { class: "cols" }, [
          el("div", { class: "panel" }, [el("h3", { text: t("book_title") }), el("p", { class: "note", text: t("book_lede") }), ladder]),
          across
        ])]));
      document.title = i.name + " · Mint Market";
    }).catch(function () { holder.replaceChildren(emptyBox(t("load_failed"), t("load_failed_text"))); });
    return [holder];
  };
  function compareHouses(id, panel, button) {
    var list = houseList().filter(function (h) { return !h.empty && String(h.id) !== String(S.house); });
    Promise.all(list.map(function (h) {
      return getJSON("data/" + S.region + "/" + h.id + "/index.json").then(function (d) {
        for (var i = 0; i < d.rows.length; i++) if (d.rows[i][0] === id) return { h: h, r: row(d.rows[i]) };
        return { h: h, r: null };
      }).catch(function () { return { h: h, r: null }; });
    })).then(function (res) {
      res.sort(function (a, b) { return (a.r && a.r.low || 9e15) - (b.r && b.r.low || 9e15); });
      button.remove();
      panel.appendChild(el("ul", { class: "rows" }, res.map(function (x) {
        return el("li", {}, [el("div", { class: "row", style: "grid-template-columns:minmax(0,1fr) auto auto" }, [
          el("span", { class: "name", text: houseName(x.h) }),
          el("span", { class: "muted", text: x.r && x.r.low ? num(x.r.qty) : "" }),
          el("span", { class: "right" }, [x.r && x.r.low ? money(x.r.low) : el("span", { class: "muted", text: "—" })])
        ])]);
      })));
    });
  }

  pages.plays = function (tab) {
    var miss = needHouse(); if (miss) return [miss];
    S.playsTab = tab || S.playsTab;
    var tabs = [["mistakes", "tab_mistakes"], ["vendor", "tab_vendor"], ["ore", "tab_ore"], ["spikes", "tab_spikes"]];
    var bar = el("div", { class: "tabs", role: "tablist" }, tabs.map(function (x) {
      return el("button", { role: "tab", "aria-selected": S.playsTab === x[0] ? "true" : "false", text: t(x[1]), onclick: function () { location.hash = "#/plays/" + x[0]; } });
    }));
    var body;
    function dealTable(list, profitLabel) {
      if (!list.length) return el("div", { class: "panel" }, [emptyBox(t("nothing_now"), t("nothing_now_text"))]);
      return el("div", { class: "scroll" }, [el("table", { class: "table" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: t("col_item") }), el("th", { class: "num", text: t("col_buy") }), el("th", { class: "num", text: t("col_sell") }),
          el("th", { class: "num", text: profitLabel }), el("th", { class: "num hide-s", text: t("col_usual") })])]),
        el("tbody", {}, list.slice(0, 60).map(function (m) {
          return el("tr", { class: "link", onclick: function () { location.hash = "#/item/" + m.r.id; } }, [
            el("td", {}, [el("a", { class: "item", href: "#/item/" + m.r.id }, [icon(m.r.id), nameEl(m.r.id)])]),
            el("td", { class: "num" }, [money(m.buy)]), el("td", { class: "num" }, [money(m.sell)]),
            el("td", { class: "num" }, [money(m.profit, true)]), el("td", { class: "num hide-s" }, [money(m.r.usual)])
          ]);
        }))
      ])]);
    }
    if (S.playsTab === "vendor") body = [el("p", { class: "lede", text: t("vendor_lede") }), dealTable(underVendor(), t("col_profit"))];
    else if (S.playsTab === "ore") body = [el("p", { class: "lede", text: t("ore_lede") }), oreTable(ores())];
    else if (S.playsTab === "spikes") {
      var sp = spikes();
      body = [el("p", { class: "lede", text: t("spikes_lede") }), sp.length ? el("div", { class: "panel" }, [el("ul", { class: "rows" }, sp.slice(0, 60).map(function (r) {
        return itemLink(r.id, pct(r.change), el("span", {}, [money(r.low), "  ", el("span", { class: "muted", text: t("col_usual").toLowerCase() + " " }), money(r.usual)]));
      }))]) : el("div", { class: "panel" }, [emptyBox(t("nothing_now"), t("nothing_now_text"))])];
    } else body = [el("p", { class: "lede", text: t("mistakes_lede") }), dealTable(mistakes(), t("col_profit"))];
    return [el("section", { class: "section" }, [el("div", { class: "wrap" }, [el("h2", { text: t("plays_page_title") }), el("p", { class: "lede", text: t("plays_page_lede") }), bar].concat(body))])];
  };

  pages.mint = function () {
    var h = currentHouse();
    var steps = ["mint_step1", "mint_step2", "mint_step3", "mint_step4"].map(function (k) { return el("li", {}, [el("span", { html: t(k) })]); });
    var sync = ["sync_step1", "sync_step2", "sync_step3"].map(function (k) { return el("li", {}, [el("span", { html: t(k) })]); });
    return [el("section", { class: "section" }, [el("div", { class: "wrap prose" }, [
      el("h2", { text: t("mint_title") }), el("p", { class: "lede", text: t("mint_lede") }),
      el("h3", { text: t("sync_title") }), el("p", { text: t("sync_lede") }),
      el("ol", { class: "steps" }, sync),
      el("p", { style: "margin-top:22px" }, [el("a", { class: "btn primary", href: "download/MintSync.zip", download: "MintSync.zip", text: t("sync_btn") })]),
      el("h3", { style: "margin-top:44px", text: t("manual_title") }),
      el("ol", { class: "steps" }, steps),
      h ? el("p", { style: "margin-top:28px" }, [el("a", { class: "btn", href: base() + "mint/Data.lua", download: "Data.lua", text: t("mint_download", { house: houseName(h) }) })]) : null,
      el("p", { class: "muted", html: t("mint_note") })
    ])])];
  };

  pages.about = function () {
    return [el("section", { class: "section" }, [el("div", { class: "wrap prose" }, [
      el("h2", { text: t("about_title") }),
      el("p", { text: t("about_1") }), el("p", { text: t("about_2") }), el("p", { text: t("about_3") }),
      el("h3", { text: t("about_h_how") }), el("p", { text: t("about_how") }),
      el("h3", { text: t("about_h_limits") }), el("p", { text: t("about_limits") })
    ])])];
  };

  // --------------------------------------------------------------- router
  function route_() {
    var parts = (location.hash.replace(/^#\/?/, "") || "").split("/");
    var name = parts[0] || "home";
    if (name === "item" && parts[1]) name = "item";
    if (!pages[name]) name = "home";
    renderBar(name === "item" ? "prices" : name);
    renderFooter();
    document.documentElement.lang = S.lang;
    document.title = "Mint Market · " + t("nav_" + ({ home: "home", prices: "items", plays: "plays", mint: "mint", about: "about", item: "items" }[name]));
    main.replaceChildren(el("div", { class: "wrap section" }, [el("p", { class: "muted", text: t("loading") + "…" })]));
    loadIndex().then(function () {
      var kids = pages[name](parts[1]);
      main.replaceChildren.apply(main, kids.filter(Boolean));
      if (!/^item/.test(name)) window.scrollTo(0, 0);
      if (window.MintMotion) window.MintMotion.page(main, name);
    }).catch(function () {
      main.replaceChildren(el("div", { class: "wrap section" }, [emptyBox(t("load_failed"), t("load_failed_text"))]));
    });
  }
  window.addEventListener("hashchange", function () { route_(); window.scrollTo(0, 0); });

  function boot() {
    Promise.all([loadMeta(), loadNames()]).then(function () {
      if (S.house) store("house", S.house);
      route_();
    }).catch(function () {
      renderBar("home");
      main.replaceChildren(el("div", { class: "wrap section" }, [emptyBox(t("load_failed"), t("load_failed_text"))]));
    });
  }
  boot();
})();
