/* Mint Market by 0xgle. (c) 2026 0xgle. All rights reserved.
   Motion, the same as the Mint window in game (Motion.lua): pieces rise in a
   cascade, numbers count to their value, cards get a line of light, mint and
   brass dust settles on arrival, and a ring spreads from a click. Everything
   stops when the system asks for reduced motion. */
(function () {
  "use strict";
  var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var STEP_LIMIT = 6; // Mo.Cascade: after the sixth the rest come together

  function cascade(nodes) {
    var d = 0;
    Array.prototype.forEach.call(nodes, function (n) {
      n.style.setProperty("--i", d);
      n.classList.add("piece");
      if (d < STEP_LIMIT) d++;
    });
  }

  // Mo.Count: the terminal ticks, 0.5s, ease out; only plain whole numbers
  function count(node) {
    var txt = node.textContent.trim();
    if (!/^[\d\s .,]+$/.test(txt)) return;
    var digits = txt.replace(/[^\d]/g, "");
    if (!digits || digits.length > 9) return;
    var to = parseInt(digits, 10), sep = (txt.match(/[\s .,]/) || [""])[0];
    if (to < 10) return;
    var fmt = function (v) {
      var s = String(Math.round(v));
      return sep ? s.replace(/\B(?=(\d{3})+(?!\d))/g, sep) : s;
    };
    var t0 = null, dur = 500;
    function frame(t) {
      if (t0 === null) t0 = t;
      var p = Math.min(1, (t - t0) / dur), q = 1 - p;
      node.textContent = fmt(to * (1 - q * q * q));
      if (p < 1) requestAnimationFrame(frame); else node.textContent = txt;
    }
    requestAnimationFrame(frame);
  }

  // Mo.Dust: small lights fly in on arcs, settle on an edge and go out
  function dust(target, n) {
    var r = target.getBoundingClientRect();
    if (r.width < 40 || r.bottom < 0 || r.top > innerHeight) return;
    var cv = document.createElement("canvas"), dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.className = "dust"; cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    document.body.appendChild(cv);
    var g = cv.getContext("2d"); g.scale(dpr, dpr);
    var rnd = function (a, b) { return a + (b - a) * Math.random(); };
    var lights = [];
    for (var i = 0; i < n; i++) {
      var side = Math.random(), tx, ty;
      if (side < 0.5) { tx = rnd(r.left, r.right); ty = r.top; }
      else if (side < 0.7) { tx = rnd(r.left, r.right); ty = r.bottom; }
      else if (side < 0.85) { tx = r.left; ty = rnd(r.top, r.bottom); }
      else { tx = r.right; ty = rnd(r.top, r.bottom); }
      var a = rnd(0, Math.PI * 2), d = rnd(90, 260);
      lights.push({ tx: tx, ty: ty, sx: tx + Math.cos(a) * d, sy: ty + Math.sin(a) * d * 0.7,
        bx: rnd(-70, 70), by: rnd(-50, 50), size: rnd(2.5, 6.5), delay: rnd(0, 280), life: rnd(500, 850),
        c: i % 3 === 0 ? "232,188,94" : "61,220,151" });
    }
    var t0 = null, total = 280 + 850;
    function frame(t) {
      if (t0 === null) t0 = t;
      var now = t - t0;
      g.clearRect(0, 0, innerWidth, innerHeight);
      lights.forEach(function (l) {
        var q = (now - l.delay) / l.life;
        if (q <= 0 || q >= 1) return;
        var e = 1 - Math.pow(1 - q, 3), bend = Math.sin(q * Math.PI);
        var x = l.sx + (l.tx - l.sx) * e + l.bx * bend, y = l.sy + (l.ty - l.sy) * e + l.by * bend;
        var alpha = Math.sin(q * Math.PI) * 0.85;
        var grad = g.createRadialGradient(x, y, 0, x, y, l.size * 2);
        grad.addColorStop(0, "rgba(" + l.c + "," + alpha + ")");
        grad.addColorStop(1, "rgba(" + l.c + ",0)");
        g.fillStyle = grad;
        g.beginPath(); g.arc(x, y, l.size * 2, 0, Math.PI * 2); g.fill();
      });
      if (now < total) requestAnimationFrame(frame); else cv.remove();
    }
    requestAnimationFrame(frame);
  }

  var first = true;
  function page(main, name) {
    if (calm) return;
    // the pieces of the page, in reading order
    var pieces = main.querySelectorAll(".hero > .wrap > *, .item-head, .price-now > div, .figures > div, .section > .wrap > h2, " +
      ".section > .wrap > .lede, .section > .wrap > .tabs, .section > .wrap > .tools, .panel, .scroll, .steps li, .empty");
    cascade(pieces);
    main.querySelectorAll(".rows").forEach(function (list) { cascade(list.children); });
    main.querySelectorAll(".ladder .fill").forEach(function (f, i) { f.style.setProperty("--i", Math.min(i, 9)); });
    main.querySelectorAll(".figures, .price-now, .panel, .scroll").forEach(function (c) { c.classList.add("topline"); });
    main.querySelectorAll(".figures b").forEach(function (b) {
      if (!b.querySelector(".money")) count(b);
    });
    if (first) {
      first = false;
      var box = main.querySelector(".figures") || main.querySelector(".price-now");
      if (box) setTimeout(function () { dust(box, 54); }, 120);
    } else if (name === "item") {
      var p = main.querySelector(".price-now");
      if (p) setTimeout(function () { dust(p, 30); }, 80);
    }
  }

  // Mo.Ring
  document.addEventListener("pointerdown", function (e) {
    if (calm) return;
    var b = e.target.closest && e.target.closest(".btn, .tabs button");
    if (!b) return;
    var r = b.getBoundingClientRect(), s = document.createElement("span");
    s.className = "ring";
    s.style.left = (e.clientX - r.left) + "px"; s.style.top = (e.clientY - r.top) + "px";
    if (getComputedStyle(b).position === "static") b.style.position = "relative";
    b.style.overflow = "hidden";
    b.appendChild(s);
    setTimeout(function () { s.remove(); }, 480);
  });

  window.MintMotion = { page: page };
})();
