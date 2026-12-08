// 100行超: 損益の推移の線グラフ（軸・目盛り・0 の基準線・線・終点ラベル）と、ホバー / キーボードの読み取りを 1 つの描画関数にまとめる。
// 座標の変換（x / y）を描画とホバーで共有するため、分けると同じ計算を 2 か所に持つことになる。
//
// paper dashboard（ADR-011）のブラウザ側 JS のうち、損益の推移のグラフ。page-js.ts が結合する。
// 起動してからの推移（paper pnl の total.totalPnl と margin.total.totalPnl を並べた点。合算しない）と、日ごとの推移
// （paper pnl-history の points。ADR-012）の 2 枚がこの描画を共有する。違いは opts で渡す:
//   series（描く系列）・timeFmt（時刻の目盛り）・aria・tipTitle（ツールチップの見出し。省略時は時刻）・
//   marks（下端に置く約定の印 { t, side }。省略可）・tipExtra（ツールチップに足す行。省略可）
// 縦軸は 1 本（どの系列も円）。0 を必ず範囲に含め、基準線を引く。
export const CHART_JS = `
var SVGNS = "http://www.w3.org/2000/svg";
var SERIES = [
  { key: "spot", name: "現物", n: 1 },
  { key: "margin", name: "信用", n: 2 }
];
var LIVE_OPTS = {
  series: SERIES,
  aria: "起動してからの損益の推移。矢印キーで各時点の値を読めます",
  timeFmt: function (t) {
    return new Date(t).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", hour12: false });
  }
};
var COMPACT = new Intl.NumberFormat("ja-JP", { notation: "compact", maximumFractionDigits: 1 });

function svg(tag, attrs, text) {
  var e = document.createElementNS(SVGNS, tag);
  Object.keys(attrs).forEach(function (k) { e.setAttribute(k, String(attrs[k])); });
  if (text !== undefined) e.textContent = text;
  return e;
}

function niceStep(range, count) {
  var raw = range / count;
  var mag = Math.pow(10, Math.floor(Math.log10(raw)));
  var n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

function renderChart(host, points, opts) {
  clear(host);
  if (points.length === 0) {
    host.appendChild(emptyNote("まだ点がありません（最初の取得の後に表示されます）"));
    return;
  }
  var active = opts.series.filter(function (s) {
    return points.some(function (p) { return isNum(p[s.key]); });
  });
  if (active.length > 1) {
    var lg = el("div", "legend");
    active.forEach(function (s) {
      var item = el("span");
      item.appendChild(el("span", "key k-" + s.n));
      item.appendChild(document.createTextNode(s.name));
      lg.appendChild(item);
    });
    host.appendChild(lg);
  }
  var W = Math.max(host.clientWidth, 320), H = 260;
  var marks = opts.marks || [];
  // 印を置くときは下に 16px の帯を空ける（時刻の目盛りと重ねない）
  var m = { l: 72, r: 112, t: 12, b: marks.length ? 44 : 28 };
  var vals = [];
  points.forEach(function (p) { active.forEach(function (s) { if (isNum(p[s.key])) vals.push(p[s.key]); }); });
  var lo = Math.min(0, Math.min.apply(null, vals)), hi = Math.max(0, Math.max.apply(null, vals));
  if (lo === hi) { lo -= 1; hi += 1; }
  var step = niceStep(hi - lo, 4);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  var t0 = Date.parse(points[0].at), t1 = Date.parse(points[points.length - 1].at);
  if (t1 <= t0) t1 = t0 + 60000;
  var x = function (t) { return m.l + ((t - t0) / (t1 - t0)) * (W - m.l - m.r); };
  var y = function (v) { return m.t + ((hi - v) / (hi - lo)) * (H - m.t - m.b); };
  var maxAbs = Math.max(Math.abs(lo), Math.abs(hi));
  var label = function (v) { return maxAbs >= 10000 ? COMPACT.format(v) : NUM.format(v); };
  var root = svg("svg", { viewBox: "0 0 " + W + " " + H, tabindex: 0, role: "img", "aria-label": opts.aria });
  // 目盛りは整数の段数で回す（小数の足し込みで 0 が 0 にならないのを避ける）
  var steps = Math.round((hi - lo) / step);
  for (var g = 0; g <= steps; g++) {
    var v = Math.abs(lo + g * step) < step / 1e6 ? 0 : lo + g * step;
    root.appendChild(svg("line", { class: v === 0 ? "axis" : "grid", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }));
    root.appendChild(svg("text", { class: "tick", x: m.l - 8, y: y(v) + 4, "text-anchor": "end" }, label(v)));
  }
  // 時刻の目盛りは幅に合わせて数を決める（狭い画面で重ならないように 1 本あたり 72px 以上空ける）
  var xt = Math.max(1, Math.min(5, points.length, Math.floor((W - m.l - m.r) / 72) + 1));
  for (var i = 0; i < xt; i++) {
    var t = xt === 1 ? t0 : t0 + ((t1 - t0) * i) / (xt - 1);
    root.appendChild(svg("text", { class: "tick", x: x(t), y: H - 8, "text-anchor": "middle" }, opts.timeFmt(t)));
  }
  // 約定の印。買いは上向き・売りは下向きの三角で、色に頼らず形で分ける
  marks.forEach(function (mk) {
    if (mk.t < t0 || mk.t > t1) return;
    var px = x(mk.t), cy = H - m.b + 12, dy = mk.side === "buy" ? 5 : -5;
    root.appendChild(svg("path", { class: "mark mark-" + mk.side,
      d: "M" + (px - 5) + " " + (cy + dy) + " L" + (px + 5) + " " + (cy + dy) + " L" + px + " " + (cy - dy) + " Z" }));
  });
  // 終点ラベルが重なるほど近いときは出さない（凡例とツールチップ・表で読める）
  var ends = active.map(function (s) {
    var lastP = points.filter(function (p) { return isNum(p[s.key]); }).pop();
    return y(lastP[s.key]);
  });
  var labelEnds = ends.length < 2 || Math.abs(ends[0] - ends[1]) >= 16;
  active.forEach(function (s) {
    var d = "", pen = false, last = null;
    points.forEach(function (p) {
      if (!isNum(p[s.key])) { pen = false; return; }
      d += (pen ? " L" : " M") + x(Date.parse(p.at)).toFixed(1) + " " + y(p[s.key]).toFixed(1);
      pen = true;
      last = p;
    });
    root.appendChild(svg("path", { class: "ln ln-" + s.n, d: d.trim() }));
    var lx = x(Date.parse(last.at)), ly = y(last[s.key]);
    root.appendChild(svg("circle", { class: "dot dot-" + s.n, cx: lx, cy: ly, r: 4 }));
    if (labelEnds) {
      root.appendChild(svg("text", { class: "end-label", x: lx + 8, y: ly + 4 }, s.name + " " + fmtPnlInt(last[s.key])));
    }
  });
  var cross = svg("line", { class: "cross", y1: m.t, y2: H - m.b, x1: 0, x2: 0, visibility: "hidden" });
  root.appendChild(cross);
  host.appendChild(root);
  var tip = $("tooltip"), idx = points.length - 1;
  var show = function (k, cx, cy) {
    idx = k;
    var px = x(Date.parse(points[k].at));
    cross.setAttribute("x1", px);
    cross.setAttribute("x2", px);
    cross.setAttribute("visibility", "visible");
    clear(tip);
    tip.appendChild(el("div", "t-name", opts.tipTitle ? opts.tipTitle(k) : fmtDateTime(points[k].at)));
    active.forEach(function (s) {
      var row = el("div", "t-row");
      row.appendChild(el("span", "key k-" + s.n));
      row.appendChild(el("strong", "", fmtPnlInt(points[k][s.key])));
      row.appendChild(el("span", "t-name", s.name));
      tip.appendChild(row);
    });
    (opts.tipExtra ? opts.tipExtra(k) : []).forEach(function (line) { tip.appendChild(el("div", "t-extra", line)); });
    tip.hidden = false;
    tip.style.left = Math.min(cx + 12, window.innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = Math.min(cy + 12, window.innerHeight - tip.offsetHeight - 8) + "px";
  };
  var hide = function () { cross.setAttribute("visibility", "hidden"); tip.hidden = true; };
  var nearest = function (clientX) {
    var px = clientX - root.getBoundingClientRect().left, best = 0;
    points.forEach(function (p, k) {
      if (Math.abs(x(Date.parse(p.at)) - px) < Math.abs(x(Date.parse(points[best].at)) - px)) best = k;
    });
    return best;
  };
  var atPoint = function (k) {
    var r = root.getBoundingClientRect();
    show(k, r.left + x(Date.parse(points[k].at)), r.top + m.t);
  };
  root.addEventListener("pointermove", function (ev) { show(nearest(ev.clientX), ev.clientX, ev.clientY); });
  root.addEventListener("pointerleave", hide);
  root.addEventListener("blur", hide);
  root.addEventListener("focus", function () { atPoint(idx); });
  root.addEventListener("keydown", function (ev) {
    if (ev.key === "ArrowLeft") atPoint(Math.max(0, idx - 1));
    else if (ev.key === "ArrowRight") atPoint(Math.min(points.length - 1, idx + 1));
    else return;
    ev.preventDefault();
  });
}

function renderSeriesTable(host, points) {
  clear(host);
  if (points.length === 0) { host.appendChild(emptyNote("まだ点がありません")); return; }
  var rows = points.slice().reverse().map(function (p) {
    return [fmtDateTime(p.at), pnlCellInt(p.spot), isNum(p.margin) ? pnlCellInt(p.margin) : "—"];
  });
  host.appendChild(table([["時刻", false], ["現物の損益計", true], ["信用の損益計", true]], rows));
}
`;
