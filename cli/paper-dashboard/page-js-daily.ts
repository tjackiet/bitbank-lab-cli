// paper dashboard のブラウザ側 JS のうち、日ごとの損益の推移（ADR-012）。page-js.ts が結合する。
// 描くのは paper pnl-history の points の totalPnl をそのまま。約定（paper trade-history の現物の行）は、
// 約定した時刻の位置に下端の印として置き、ツールチップでは前の点からその点までの約定を並べる（数えるだけで計算しない）。
// 信用の約定は pnl-history が信用を含まないので印にしない。
export const DAILY_JS = `
var DAILY_SERIES = [{ key: "totalPnl", name: "現物", n: 1 }];
var POINT_KIND = { start: "口座を作った時点", close: "前日の日足の終値で評価", live: "今の値" };
var TIP_FILLS_MAX = 5;

function spotFills(s) {
  return (s.sections.trades.data || []).filter(function (r) { return !r.positionSide; });
}

function fillText(f) {
  return (SIDE[f.side] || f.side) + " " + f.pair + " " + fmtNum(f.amount) + " @ " + fmtPrice(f.fillPrice, f.pair);
}

function dailyOpts(points, fills) {
  return {
    series: DAILY_SERIES,
    aria: "日ごとの損益の推移（現物）。下端の三角は約定（上向きが買い・下向きが売り）。矢印キーで各時点の値を読めます",
    timeFmt: function (t) { return new Date(t).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" }); },
    marks: fills.map(function (f) { return { t: Date.parse(f.filledAt), side: f.side }; }),
    tipTitle: function (k) { return fmtDateTime(points[k].at) + "（" + (POINT_KIND[points[k].kind] || "") + "）"; },
    tipExtra: function (k) {
      var from = k > 0 ? Date.parse(points[k - 1].at) : -Infinity, to = Date.parse(points[k].at);
      var hit = fills.filter(function (f) { var t = Date.parse(f.filledAt); return t > from && t <= to; });
      var lines = hit.slice(0, TIP_FILLS_MAX).map(fillText);
      if (hit.length > TIP_FILLS_MAX) lines.push("ほか " + (hit.length - TIP_FILLS_MAX) + " 件");
      return lines;
    }
  };
}

function renderDailyTables(host, points, fills) {
  clear(host);
  var rows = points.slice().reverse().map(function (p) {
    return [fmtDateTime(p.at), POINT_KIND[p.kind] || p.kind, pnlCellInt(p.realizedPnl), pnlCellInt(p.unrealizedPnl),
      pnlCellInt(p.totalPnl)];
  });
  host.appendChild(table([["時刻", false], ["評価", false], ["実現損益", true], ["含み損益", true], ["損益計", true]], rows));
  if (fills.length === 0) return;
  host.appendChild(el("h3", "", "約定（現物）"));
  host.appendChild(table([["約定時刻", false], ["ペア", false], ["売買", false], ["種別", false], ["価格", true], ["数量", true]],
    fills.slice().reverse().map(function (f) {
      return [fmtDateTime(f.filledAt), f.pair, SIDE[f.side] || f.side, TYPE[f.type] || f.type,
        fmtPrice(f.fillPrice, f.pair), fmtNum(f.amount)];
    })));
}

function renderDaily(s) {
  var sec = s.sections.history, host = $("daily-chart"), note = $("daily-omitted"), d = sec.data;
  host.parentElement.classList.toggle("stale", !!sec.error);
  clear(note);
  note.hidden = true;
  if (!d) {
    clear(host);
    host.appendChild(emptyNote("まだ取得できていません"));
    clear($("daily-table"));
    return;
  }
  var fills = spotFills(s);
  renderChart(host, d.points, dailyOpts(d.points, fills));
  renderDailyTables($("daily-table"), d.points, fills);
  if (d.omitted.length === 0) return;
  note.hidden = false;
  note.appendChild(icon("warning", "▲"));
  note.appendChild(document.createTextNode("日足が無い日の点を省いています（" +
    d.omitted.map(function (o) { return fmtDateTime(o.at); }).join("、") + "）。"));
}
`;
