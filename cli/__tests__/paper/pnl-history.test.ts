// 100行超: 日ごとの損益の作り直し（時点の並び・日足の終値での評価・欠けた日の申告・取得の回数）と、
// コマンドとしての流れ（未初期化・--pair の検証・paper pnl と最後の点の一致・年をまたぐ取得）を網羅
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paperInit } from "../../commands/paper/init.js";
import { paperPnl } from "../../commands/paper/pnl.js";
import { paperPnlHistory } from "../../commands/paper/pnl-history.js";
import { utcMidnightsBetween } from "../../date-utils.js";
import type { FetchCandles } from "../../paper-fill.js";
import type { CloseOf, FetchDailyCandles } from "../../paper-history-prices.js";
import { computePnlHistory } from "../../paper-pnl-history.js";
import type { PaperHistoryEntry } from "../../paper-state.js";

const T = (s: string) => Date.parse(s);
const fill = (
  side: "buy" | "sell",
  amount: number,
  price: number,
  fee: number,
  at: string,
  pair = "btc_jpy",
): PaperHistoryEntry => ({
  id: `${pair}-${side}-${at}`,
  pair,
  side,
  type: "market",
  amount,
  fillPrice: price,
  feeQuote: fee,
  filledAt: at,
});
// 日の始まり（UTC 0 時）→ 終値
const closesFrom = (byDay: Record<string, number>, pair = "btc_jpy"): CloseOf => {
  return async (p, dayStartMs) => ({
    success: true,
    data: p === pair ? byDay[new Date(dayStartMs).toISOString().slice(0, 10)] : undefined,
  });
};

const HISTORY = [
  fill("buy", 1, 100, 1, "2026-12-01T10:00:00.000Z"),
  fill("sell", 0.5, 150, 0, "2026-12-02T12:00:00.000Z"),
];
const BASE = {
  history: HISTORY,
  createdAtMs: T("2026-12-01T03:00:00Z"),
  nowMs: T("2026-12-04T06:00:00Z"),
  livePrices: { btc_jpy: 130 },
};

describe("utcMidnightsBetween", () => {
  it("開区間の UTC 0 時を古い順に返す（両端ちょうどは含めない）", () => {
    expect(utcMidnightsBetween(T("2026-12-01T00:00:00Z"), T("2026-12-03T00:00:00Z"))).toEqual([
      T("2026-12-02T00:00:00Z"),
    ]);
    expect(utcMidnightsBetween(T("2026-12-01T23:59:59Z"), T("2026-12-02T00:00:01Z"))).toEqual([
      T("2026-12-02T00:00:00Z"),
    ]);
    expect(utcMidnightsBetween(T("2026-12-01T01:00:00Z"), T("2026-12-01T23:00:00Z"))).toEqual([]);
  });
});

describe("computePnlHistory", () => {
  it("口座を作った時刻・UTC 0 時ごと・今の点を、その時点までの約定と前日の日足の終値で出す", async () => {
    const r = await computePnlHistory({
      ...BASE,
      closeOf: closesFrom({ "2026-12-01": 120, "2026-12-02": 160, "2026-12-03": 90 }),
    });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.omitted).toEqual([]);
    const pts = r.data.points.map((p) => [p.at, p.kind, p.realizedPnl, p.unrealizedPnl]);
    // 手数料 1 は取得単価に入る（101）。12/2 の売りで (150 - 101) × 0.5 = 24.5 が実現
    expect(pts).toEqual([
      ["2026-12-01T03:00:00.000Z", "start", 0, 0],
      ["2026-12-02T00:00:00.000Z", "close", 0, 19],
      ["2026-12-03T00:00:00.000Z", "close", 24.5, 29.5],
      ["2026-12-04T00:00:00.000Z", "close", 24.5, -5.5],
      ["2026-12-04T06:00:00.000Z", "live", 24.5, 14.5],
    ]);
    expect(r.data.points.every((p) => p.totalPnl === p.realizedPnl + p.unrealizedPnl)).toBe(true);
  });

  it("保有しているペアの日足が欠けた時点は 0 円で評価せず、点ごと省いて申告する", async () => {
    const r = await computePnlHistory({
      ...BASE,
      closeOf: closesFrom({ "2026-12-01": 120, "2026-12-03": 90 }),
    });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.points.map((p) => p.at)).not.toContain("2026-12-03T00:00:00.000Z");
    expect(r.data.omitted).toEqual([
      { at: "2026-12-03T00:00:00.000Z", reason: "no 1day candle on 2026-12-02 for btc_jpy" },
    ]);
  });

  it("日をまたいで保有していないペアの日足は取らない", async () => {
    const closeOf = vi.fn<CloseOf>(async () => ({ success: true, data: 1 }));
    const r = await computePnlHistory({
      ...BASE,
      history: [
        fill("buy", 1, 100, 0, "2026-12-01T10:00:00.000Z"),
        fill("sell", 1, 110, 0, "2026-12-01T11:00:00.000Z"),
      ],
      closeOf,
      livePrices: {},
    });
    expect(r.success).toBe(true);
    expect(closeOf).not.toHaveBeenCalled();
    if (r.success) expect(r.data.points.at(-1)?.realizedPnl).toBe(10);
  });

  it("日足の取得が失敗したら全体を失敗にする（欠けた点として隠さない）", async () => {
    const r = await computePnlHistory({
      ...BASE,
      closeOf: async () => ({ success: false, error: "boom" }),
    });
    expect(r.success).toBe(false);
  });
});

describe("paper pnl-history (command)", () => {
  let dir: string;
  let statePath: string;
  const noCandles: FetchCandles = async () => ({ success: true, data: [] });
  const ticker = async () => ({ success: true as const, data: 130 });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "paper-pnl-history-"));
    statePath = join(dir, "paper-state.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function setup(createdAt: string, history: PaperHistoryEntry[]): Promise<void> {
    await paperInit({ jpy: "1000000", statePath });
    const raw = JSON.parse(readFileSync(statePath, "utf-8"));
    writeFileSync(statePath, JSON.stringify({ ...raw, createdAt, lastTickAt: createdAt, history }));
  }
  const daily = (closes: Record<string, number>): FetchDailyCandles =>
    vi.fn<FetchDailyCandles>(async () => ({
      success: true,
      data: Object.entries(closes).map(([d, close]) => ({
        open: close,
        high: close,
        low: close,
        close,
        vol: 1,
        timestamp: T(`${d}T00:00:00Z`),
      })),
    }));

  it("未初期化なら init を案内する", async () => {
    const r = await paperPnlHistory({ statePath, fetchCandles: noCandles });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toContain("paper init");
  });

  it("JPY 以外の --pair は tick も回さずに弾く", async () => {
    const fetchCandles = vi.fn(noCandles);
    const r = await paperPnlHistory({ statePath, pair: "eth_btc", fetchCandles });
    expect(r.success).toBe(false);
    expect(fetchCandles).not.toHaveBeenCalled();
  });

  it("最後の点は paper pnl の total と同じ値。日足は (pair, UTC 年) ごとに 1 回だけ取る", async () => {
    await setup("2025-12-30T03:00:00.000Z", [
      fill("buy", 1, 100, 1, "2025-12-30T10:00:00.000Z"),
      fill("sell", 0.5, 150, 0, "2026-01-01T12:00:00.000Z"),
    ]);
    const fetchDailyCandles = daily({ "2025-12-30": 120, "2025-12-31": 125, "2026-01-01": 160 });
    const nowMs = T("2026-01-02T06:00:00Z");
    const r = await paperPnlHistory({
      statePath,
      nowMs,
      fetchCandles: noCandles,
      fetchTicker: ticker,
      fetchDailyCandles,
    });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.points.map((p) => p.kind)).toEqual(["start", "close", "close", "close", "live"]);
    expect(vi.mocked(fetchDailyCandles).mock.calls).toEqual([
      ["btc_jpy", "2025"],
      ["btc_jpy", "2026"],
    ]);
    const pnl = await paperPnl({ statePath, nowMs, fetchCandles: noCandles, fetchTicker: ticker });
    expect(pnl.success).toBe(true);
    if (pnl.success) expect(r.data.points.at(-1)?.totalPnl).toBe(pnl.data.total.totalPnl);
    expect(r.meta?.statePath).toBe(statePath);
    expect(r.partial).toBeUndefined();
  });

  it("点を省いたら partial を立てる", async () => {
    await setup("2026-12-01T03:00:00.000Z", HISTORY);
    const r = await paperPnlHistory({
      statePath,
      nowMs: BASE.nowMs,
      fetchCandles: noCandles,
      fetchTicker: ticker,
      fetchDailyCandles: daily({ "2026-12-01": 120 }),
    });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.partial).toBe(true);
    expect(r.data.omitted.map((o) => o.at)).toEqual([
      "2026-12-03T00:00:00.000Z",
      "2026-12-04T00:00:00.000Z",
    ]);
  });
});
