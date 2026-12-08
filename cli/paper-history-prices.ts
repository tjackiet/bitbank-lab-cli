// paper pnl-history（ADR-012）が各時点の評価に使う価格の取り方。叩くのは public の candlestick と ticker だけ（chaos x09）。
// 日足は UTC 年単位のファイルで配信されるので、1 回の実行の中では (pair, 年) ごとに 1 度だけ取り、日の始まり
// （UTC 0 時）の timestamp で終値を引く。過去の年はディスクにキャッシュされ（cache.ts）、今年の分は毎回取り直す。
import { type Candle, fetchOne } from "./commands/public/candles-fetch.js";
import { yearUtc } from "./date-utils.js";
import type { Result } from "./types.js";

/** pair の、dayStartMs（UTC 0 時）に始まる日足の終値。足が無ければ undefined */
export type CloseOf = (pair: string, dayStartMs: number) => Promise<Result<number | undefined>>;

/** pair の UTC 年（"2026"）の日足 */
export type FetchDailyCandles = (pair: string, year: string) => Promise<Result<Candle[]>>;

export const fetchDailyCandles: FetchDailyCandles = (pair, year) => fetchOne(pair, "1day", year);

export function closeLookup(fetchDaily: FetchDailyCandles = fetchDailyCandles): CloseOf {
  const byKey = new Map<string, Map<number, number>>();
  return async (pair, dayStartMs) => {
    const key = `${pair}:${yearUtc(dayStartMs)}`;
    let closes = byKey.get(key);
    if (!closes) {
      const r = await fetchDaily(pair, yearUtc(dayStartMs));
      if (!r.success) {
        return { success: false, error: `failed to fetch 1day candles for ${pair}: ${r.error}` };
      }
      closes = new Map(r.data.map((c) => [c.timestamp, c.close]));
      byKey.set(key, closes);
    }
    return { success: true, data: closes.get(dayStartMs) };
  };
}

/** 今保有しているペアの評価価格（ticker の last）。1 つでも取れなければ失敗（paper pnl と同じく 0 円で評価しない） */
export async function livePrices(
  pairs: string[],
  fetchTicker: (pair: string) => Promise<Result<number>>,
): Promise<Result<Record<string, number>>> {
  const out: Record<string, number> = {};
  for (const pair of pairs) {
    const r = await fetchTicker(pair);
    if (!r.success)
      return { success: false, error: `failed to fetch ticker for ${pair}: ${r.error}` };
    out[pair] = r.data;
  }
  return { success: true, data: out };
}
