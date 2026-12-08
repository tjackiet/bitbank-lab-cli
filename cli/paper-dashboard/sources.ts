// paper dashboard（ADR-011）が呼ぶ取得関数。既存の paper コマンドの関数をそのまま使う（別実装を持たない）。
// どれも内部で lazy tick を回すので、指値の約定・信用の追証や強制決済の判定も CLI を打ったときと同じに進む。
// 叩く API は各コマンドと同じ public の ticker・candlestick・pairs だけ（chaos x09 が検査）。
// 日ごとの損益（ADR-012）の最後の点は、直前の paper pnl が取った ticker の last で評価する。合計のタイルと
// グラフの右端が同じ値になり、ticker も取り直さない（paper pnl が失敗していれば pnl-history が自分で取る）。
import { paperActiveOrders } from "../commands/paper/active-orders.js";
import { paperAssets } from "../commands/paper/assets.js";
import { paperMarginStatus } from "../commands/paper/margin-status.js";
import { defaultFetchTicker, type PaperPnlOutput, paperPnl } from "../commands/paper/pnl.js";
import { paperPnlHistory } from "../commands/paper/pnl-history.js";
import { paperTradeHistory } from "../commands/paper/trade-history.js";
import { memoDailyCandles } from "./daily-candles.js";
import type { DashboardSources } from "./store.js";

export function paperSources(statePath?: string): DashboardSources {
  let lastPnl: PaperPnlOutput | null = null;
  const fetchDailyCandles = memoDailyCandles();
  const fetchTicker = async (pair: string) => {
    const price = lastPnl?.perPair[pair]?.currentPrice;
    return price ? { success: true as const, data: price } : defaultFetchTicker(pair);
  };
  return {
    assets: () => paperAssets({ statePath }),
    orders: () => paperActiveOrders({ statePath }),
    pnl: async () => {
      const r = await paperPnl({ statePath });
      lastPnl = r.success ? r.data : null;
      return r;
    },
    margin: () => paperMarginStatus({ statePath }),
    history: () => paperPnlHistory({ statePath, fetchDailyCandles, fetchTicker }),
    trades: () => paperTradeHistory({ statePath }),
  };
}
