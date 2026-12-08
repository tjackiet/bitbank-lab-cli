// paper の現物の損益を、日ごとの時点で作り直す（ADR-012）。計算は paper pnl と同じ computePnl で、
// 各時点までの約定だけを渡し、評価価格をその時点の価格に差し替える。
// 時点は 3 種類: 口座を作った時刻（start）・その後の UTC 0 時ごと（close。前日の日足の終値で評価）・今（live。ticker の last）。
// UTC 0 時で区切るのはローソク足の日足と同じ境界だから（JST 0 時の価格は 1 時間足が要り、日数分の取得になる）。
// 保有しているペアの日足が欠けた時点は、0 円で評価せずに点ごと省き、omitted で申告する。
import { utcMidnightsBetween } from "./date-utils.js";
import type { CloseOf } from "./paper-history-prices.js";
import { computePnl, computePositions } from "./paper-pnl.js";
import { BALANCE_EPS } from "./paper-precision.js";
import type { PaperHistoryEntry } from "./paper-state.js";
import type { Result } from "./types.js";

export const DAY_MS = 86_400_000;

export type PnlHistoryPoint = {
  at: string;
  kind: "start" | "close" | "live";
  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
};

export type OmittedPoint = { at: string; reason: string };

export type PnlHistoryInput = {
  history: PaperHistoryEntry[];
  createdAtMs: number;
  nowMs: number;
  closeOf: CloseOf;
  /** 今の評価価格（ticker の last）。今保有しているペアの分が要る */
  livePrices: Record<string, number>;
  pairFilter?: string;
};

type Total = Omit<PnlHistoryPoint, "at" | "kind">;
type PriceOf = (pair: string) => Promise<Result<number | undefined>>;
type Checkpoint = { atMs: number; kind: PnlHistoryPoint["kind"]; priceOf: PriceOf; day?: number };

const iso = (ms: number) => new Date(ms).toISOString();

/** atMs までの約定で損益を出す。保有しているのに価格が無いペアがあれば、そのペアを返す */
async function totalAt(
  input: PnlHistoryInput,
  c: Checkpoint,
): Promise<Result<Total | { missing: string }>> {
  const history = input.history.filter((h) => Date.parse(h.filledAt) <= c.atMs);
  const pos = computePositions(history);
  if (!pos.success) return pos;
  const prices: Record<string, number> = {};
  for (const [pair, p] of Object.entries(pos.data)) {
    if (input.pairFilter && pair !== input.pairFilter) continue;
    if (Math.abs(p.position) < BALANCE_EPS) continue;
    const r = await c.priceOf(pair);
    if (!r.success) return r;
    if (r.data === undefined) return { success: true, data: { missing: pair } };
    prices[pair] = r.data;
  }
  const pnl = computePnl({ history, tickerByPair: prices, pairFilter: input.pairFilter });
  if (!pnl.success) return pnl;
  return { success: true, data: pnl.data.total };
}

function checkpoints(input: PnlHistoryInput): Checkpoint[] {
  const close = (b: number): Checkpoint => {
    const day = b - DAY_MS;
    return { atMs: b, kind: "close", priceOf: (pair) => input.closeOf(pair, day), day };
  };
  const live: PriceOf = async (pair) => ({ success: true, data: input.livePrices[pair] });
  // 口座を作った時点では約定が無いので 0。価格は要らない（約定があれば価格が無いので省かれる）
  const none: PriceOf = async () => ({ success: true, data: undefined });
  return [
    { atMs: input.createdAtMs, kind: "start", priceOf: none },
    ...utcMidnightsBetween(input.createdAtMs, input.nowMs).map(close),
    { atMs: input.nowMs, kind: "live", priceOf: live },
  ];
}

export async function computePnlHistory(
  input: PnlHistoryInput,
): Promise<Result<{ points: PnlHistoryPoint[]; omitted: OmittedPoint[] }>> {
  const points: PnlHistoryPoint[] = [];
  const omitted: OmittedPoint[] = [];
  for (const c of checkpoints(input)) {
    const r = await totalAt(input, c);
    if (!r.success) return r;
    if (!("missing" in r.data)) {
      points.push({ at: iso(c.atMs), kind: c.kind, ...r.data });
      continue;
    }
    const what = c.day === undefined ? "price" : `1day candle on ${iso(c.day).slice(0, 10)}`;
    omitted.push({ at: iso(c.atMs), reason: `no ${what} for ${r.data.missing}` });
  }
  return { success: true, data: { points, omitted } };
}
