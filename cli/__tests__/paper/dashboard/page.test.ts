// 100行超: ブラウザ側 JS の構文・要素 id・CSS クラスの対応と、書式・日ごとのグラフの補助関数（vm で評価）を網羅
import { createContext, Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { PAGE_CSS } from "../../../paper-dashboard/page-css.js";
import { PAGE_HTML } from "../../../paper-dashboard/page-html.js";
import { PAGE_JS } from "../../../paper-dashboard/page-js.js";
import { DAILY_JS } from "../../../paper-dashboard/page-js-daily.js";
import { UTIL_JS } from "../../../paper-dashboard/page-js-util.js";

// ブラウザ側の書式の補助（UTIL_JS）を vm で評価して関数を取り出す（document は呼ばれるまで参照しない）
function loadUtil(): {
  fmtPrice: (v: unknown, pair: string) => string;
  fmtNum: (v: unknown) => string;
  fmtPnl: (v: unknown) => string;
  fmtPnlInt: (v: unknown) => string;
  signClassInt: (v: unknown) => string;
} {
  const ctx = createContext({});
  new Script(UTIL_JS).runInContext(ctx);
  return ctx as never;
}

describe("paper dashboard page", () => {
  it("ブラウザ側 JS は構文として正しい（TS の文字列に入れた素の JS をビルドせずに配るため）", () => {
    expect(() => new Script(PAGE_JS)).not.toThrow();
  });

  it("JS が参照する要素 id はすべて HTML にある", () => {
    const ids = [...PAGE_JS.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of new Set(ids)) expect(PAGE_HTML, id).toContain(`id="${id}"`);
  });

  it("state 由来の文字列を HTML として解釈させない（innerHTML / outerHTML / insertAdjacentHTML / document.write を使わない）", () => {
    expect(PAGE_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("CSP（inline を許さない）に合わせ、HTML にインラインの script / style / イベント属性を置かない", () => {
    expect(PAGE_HTML).not.toMatch(/<script>|<style|\sstyle="|\son\w+="/);
    expect(PAGE_HTML).toContain('<script src="/app.js" defer></script>');
    expect(PAGE_HTML).toContain('<link rel="stylesheet" href="/app.css">');
    // JS からも style 属性は文字列で書かない（CSP が拒否する。CSSOM の el.style.x は許される）
    expect(PAGE_JS).not.toMatch(/setAttribute\(\s*"style"/);
  });

  it("仮想資金であることと約定の前提を画面に明記する", () => {
    expect(PAGE_HTML).toContain("PAPER（仮想資金）");
    expect(PAGE_HTML).toContain("実口座の損益ではありません");
    expect(PAGE_HTML).toContain("スリッページなし");
    expect(PAGE_HTML).toContain("閲覧専用");
  });

  it("JPY 建ての価格は小数 4 桁まで（平均取得単価の長い小数を出さず、刻みのある価格は丸めない）", () => {
    const { fmtPrice } = loadUtil();
    expect(fmtPrice(231153.66666666666, "eth_jpy")).toBe("231,153.6667");
    expect(fmtPrice(7640415.000000001, "btc_jpy")).toBe("7,640,415");
    // 刻みが小数 3〜4 桁のペア（xrp_jpy / trx_jpy 等）の価格はそのまま出る
    expect(fmtPrice(85.123, "xrp_jpy")).toBe("85.123");
    expect(fmtPrice(15.1234, "trx_jpy")).toBe("15.1234");
    expect(fmtPrice(null, "btc_jpy")).toBe("—");
  });

  it("BTC 建ての価格は刻み（小数 8 桁）どおりに出す", () => {
    const { fmtPrice, fmtNum } = loadUtil();
    expect(fmtPrice(0.03123456, "eth_btc")).toBe("0.03123456");
    // 数量は従来どおり 8 桁
    expect(fmtNum(0.00012345)).toBe("0.00012345");
  });

  it("損益計（タイル・推移）は円単位（小数なし）、銘柄ごとの明細は小数 2 桁のまま", () => {
    const { fmtPnlInt, fmtPnl, signClassInt } = loadUtil();
    expect(fmtPnlInt(-976771.09)).toBe("-976,771 円");
    expect(fmtPnlInt(-4388.73)).toBe("-4,389 円");
    expect(fmtPnlInt(1234.5)).toBe("+1,235 円");
    // 0 に丸まる値は符号も色も付けない
    expect(fmtPnlInt(-0.4)).toBe("0 円");
    expect(signClassInt(-0.4)).toBe("");
    expect(signClassInt(-4388.73)).toBe("neg");
    // 丸めは 0 から遠い側。表示と色が食い違わない
    expect(fmtPnlInt(-0.5)).toBe("-1 円");
    expect(signClassInt(-0.5)).toBe("neg");
    expect(fmtPnlInt(null)).toBe("—");
    expect(fmtPnl(-976771.09)).toBe("-976,771.09 円");
  });

  it("日ごとのグラフ: 約定は時刻の位置に印として置き、ツールチップには前の点からその点までの約定を並べる", () => {
    const ctx = createContext({});
    new Script(UTIL_JS + DAILY_JS).runInContext(ctx);
    const { dailyOpts } = ctx as unknown as {
      dailyOpts: (
        points: { at: string; kind: string }[],
        fills: {
          filledAt: string;
          side: string;
          pair: string;
          amount: number;
          fillPrice: number;
        }[],
      ) => { marks: { t: number; side: string }[]; tipExtra: (k: number) => string[] };
    };
    const points = [
      { at: "2026-12-01T00:00:00.000Z", kind: "start" },
      { at: "2026-12-02T00:00:00.000Z", kind: "close" },
      { at: "2026-12-03T00:00:00.000Z", kind: "close" },
    ];
    const f = (at: string, side = "buy") => ({
      filledAt: at,
      side,
      pair: "btc_jpy",
      amount: 0.1,
      fillPrice: 9000000,
    });
    const fills = [
      f("2026-12-01T10:00:00.000Z"),
      ...Array.from({ length: 6 }, (_, i) => f(`2026-12-02T0${i + 1}:00:00.000Z`, "sell")),
    ];
    const o = dailyOpts(points, fills);
    expect(o.marks[0]).toEqual({ t: Date.parse("2026-12-01T10:00:00.000Z"), side: "buy" });
    expect(o.tipExtra(0)).toEqual([]);
    expect(o.tipExtra(1)).toEqual(["買い btc_jpy 0.1 @ 9,000,000"]);
    // 1 つの点に 5 件を超える約定があれば残りは件数だけ
    expect(o.tipExtra(2)).toHaveLength(6);
    expect(o.tipExtra(2).at(-1)).toBe("ほか 1 件");
  });

  it("JS が使う CSS のクラス（系列色・メーター）が定義されている", () => {
    for (const cls of [
      ".k-1",
      ".k-2",
      ".ln-1",
      ".ln-2",
      ".dot-1",
      ".dot-2",
      ".meter-fill.warn",
      ".meter-fill.crit",
      ".mark",
      ".t-extra",
    ]) {
      expect(PAGE_CSS, cls).toContain(cls);
    }
  });
});
