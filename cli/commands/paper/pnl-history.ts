// paper pnl-history（ADR-012）。現物の損益を日ごとの時点で作り直して返す。計算は cli/paper-pnl-history.ts。
// ここでは lazy tick・state の読み込み・JPY ペアへの絞り込み・日足と ticker の取得だけを行う。
// 叩く API は public の candlestick（1day の年ファイル）と ticker だけ（cli/paper-history-prices.ts。chaos x09）。
// 常駐するダッシュボードは fetchDailyCandles で日足の使い回しを差し込む。

import { type FetchCandles, type GetPairs, runTick } from "../../paper-fill.js";
import { closeLookup, type FetchDailyCandles, livePrices } from "../../paper-history-prices.js";
import { computePositions } from "../../paper-pnl.js";
import {
  computePnlHistory,
  type OmittedPoint,
  type PnlHistoryPoint,
} from "../../paper-pnl-history.js";
import { BALANCE_EPS } from "../../paper-precision.js";
import { withStatePath } from "../../paper-result.js";
import { defaultStatePath, loadState } from "../../paper-state.js";
import type { Result } from "../../types.js";
import { defaultFetchTicker, type FetchTicker } from "./pnl.js";

export type PaperPnlHistoryArgs = {
  pair?: string;
  statePath?: string;
  fetchCandles?: FetchCandles;
  getPairs?: GetPairs;
  fetchTicker?: FetchTicker;
  fetchDailyCandles?: FetchDailyCandles;
  nowMs?: number;
  feeRate?: number;
};

export type PaperPnlHistoryOutput = {
  interval: "1day";
  points: PnlHistoryPoint[];
  omitted: OmittedPoint[];
  assumptions: { boundary: string; valuation: string; scope: string };
};

const ASSUMPTIONS: PaperPnlHistoryOutput["assumptions"] = {
  boundary: "Daily points are at 00:00 UTC (09:00 JST), the same boundary as bitbank 1day candles",
  valuation:
    "Holdings at each 00:00 UTC point are valued at the previous day's 1day close; the last point uses ticker last, as paper pnl does",
  scope: "Spot JPY pairs only. Margin P&L is not included (see paper pnl)",
};

export async function paperPnlHistory(
  args: PaperPnlHistoryArgs = {},
): Promise<Result<PaperPnlHistoryOutput>> {
  if (args.pair && !args.pair.endsWith("_jpy")) {
    return { success: false, error: `--pair must be a JPY pair: ${args.pair}` };
  }
  const path = args.statePath ?? defaultStatePath();
  const nowMs = args.nowMs ?? Date.now();
  const tick = await runTick({
    statePath: path,
    fetchCandles: args.fetchCandles,
    getPairs: args.getPairs,
    nowMs,
    feeRate: args.feeRate,
  });
  if (!tick.success) return tick;
  const sr = await loadState(path);
  if (!sr.success) return sr;
  if (!sr.data) {
    return {
      success: false,
      error: "paper state not initialized. Run 'bitbank paper init --jpy=<amount>' first.",
    };
  }
  const history = sr.data.history.filter((h) => h.pair.endsWith("_jpy"));
  if (history.length < sr.data.history.length) {
    process.stderr.write("Warning: non-JPY pairs excluded from P&L history\n");
  }
  const pos = computePositions(history);
  if (!pos.success) return pos;
  const held = Object.entries(pos.data)
    .filter(
      ([pair, p]) => (!args.pair || pair === args.pair) && Math.abs(p.position) >= BALANCE_EPS,
    )
    .map(([pair]) => pair);
  const live = await livePrices(held, args.fetchTicker ?? defaultFetchTicker);
  if (!live.success) return live;
  const r = await computePnlHistory({
    history,
    createdAtMs: Date.parse(sr.data.createdAt),
    nowMs,
    closeOf: closeLookup(args.fetchDailyCandles),
    livePrices: live.data,
    pairFilter: args.pair,
  });
  if (!r.success) return r;
  const data: PaperPnlHistoryOutput = { interval: "1day", ...r.data, assumptions: ASSUMPTIONS };
  return withStatePath(
    { success: true, data, partial: r.data.omitted.length > 0 || undefined },
    path,
  );
}
