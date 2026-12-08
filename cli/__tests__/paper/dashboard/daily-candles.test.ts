import { describe, expect, it, vi } from "vitest";
import type { Candle } from "../../../commands/public/candles-fetch.js";
import { memoDailyCandles } from "../../../paper-dashboard/daily-candles.js";
import type { FetchDailyCandles } from "../../../paper-history-prices.js";

const T = (s: string) => Date.parse(s);
const candle = (day: string): Candle => ({
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  vol: 1,
  timestamp: T(`${day}T00:00:00Z`),
});

describe("memoDailyCandles（常駐中の日足の使い回し）", () => {
  it("前日の足が載っていれば次の UTC 0 時まで使い回し、日が替わったら取り直す", async () => {
    let now = T("2026-12-08T03:00:00Z");
    const fetch = vi.fn<FetchDailyCandles>(async () => ({
      success: true,
      data: [candle("2026-12-07"), candle("2026-12-08")],
    }));
    const memo = memoDailyCandles(fetch, () => now);
    await memo("btc_jpy", "2026");
    now = T("2026-12-08T23:59:59Z");
    await memo("btc_jpy", "2026");
    expect(fetch).toHaveBeenCalledTimes(1);
    now = T("2026-12-09T00:00:01Z");
    await memo("btc_jpy", "2026");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("0 時の直後で前日の足がまだ無ければ使い回さない（次の取得で取り直す）", async () => {
    const fetch = vi.fn<FetchDailyCandles>(async () => ({
      success: true,
      data: [candle("2026-12-06")],
    }));
    const memo = memoDailyCandles(fetch, () => T("2026-12-08T00:00:30Z"));
    await memo("btc_jpy", "2026");
    await memo("btc_jpy", "2026");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("前日を含まない年（過去の年）は日が替わるまで使い回す。ペアと年ごとに別に持つ", async () => {
    const fetch = vi.fn<FetchDailyCandles>(async () => ({ success: true, data: [] }));
    const memo = memoDailyCandles(fetch, () => T("2026-12-08T03:00:00Z"));
    await memo("btc_jpy", "2025");
    await memo("btc_jpy", "2025");
    await memo("eth_jpy", "2025");
    expect(fetch.mock.calls).toEqual([
      ["btc_jpy", "2025"],
      ["eth_jpy", "2025"],
    ]);
  });

  it("取得の失敗は使い回さない", async () => {
    const fetch = vi.fn<FetchDailyCandles>(async () => ({ success: false, error: "boom" }));
    const memo = memoDailyCandles(fetch, () => T("2026-12-08T03:00:00Z"));
    expect((await memo("btc_jpy", "2026")).success).toBe(false);
    await memo("btc_jpy", "2026");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
