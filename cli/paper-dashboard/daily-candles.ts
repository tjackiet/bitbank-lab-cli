// paper dashboard が paper pnl-history（ADR-012 決定 7）に渡す日足の取得。常駐中は取得のたびに今年の日足の年ファイルを
// 取り直すことになるので、次の UTC 0 時まで使い回す。使うのは過去の日の終値だけで、それは日が替わるまで変わらない
// （今日の足は進行中で値が動くが、pnl-history は今日の分を ticker で評価するので読まない）。
// 0 時の直後で前日の足がまだ配信されていなければ使い回さず、次の取得で取り直す（省かれた点がそのまま残らないように）。
import { yearUtc } from "../date-utils.js";
import { type FetchDailyCandles, fetchDailyCandles } from "../paper-history-prices.js";
import { DAY_MS } from "../paper-pnl-history.js";

export function memoDailyCandles(
  fetch: FetchDailyCandles = fetchDailyCandles,
  now: () => number = Date.now,
): FetchDailyCandles {
  const memo = new Map<string, { data: Awaited<ReturnType<FetchDailyCandles>>; until: number }>();
  return async (pair, year) => {
    const key = `${pair}:${year}`;
    const t = now();
    const hit = memo.get(key);
    if (hit && t < hit.until) return hit.data;
    const r = await fetch(pair, year);
    if (!r.success) return r;
    const todayStart = Math.floor(t / DAY_MS) * DAY_MS;
    const yesterday = todayStart - DAY_MS;
    const ready = year !== yearUtc(yesterday) || r.data.some((c) => c.timestamp === yesterday);
    memo.set(key, { data: r, until: ready ? todayStart + DAY_MS : 0 });
    return r;
  };
}
