// paper pnl-history（ADR-012）の params / output（agents カタログの単一ソース）。
// 現物の損益を、口座を作った時刻・その後の UTC 0 時ごと・今の各時点で作り直した点の並び。
import { p, type SchemaDef } from "./types.js";

const s = { type: "string" };
const n = { type: "number" };

export const paperPnlHistorySchemas: Record<string, SchemaDef> = {
  "pnl-history": {
    category: "paper",
    params: {
      pair: p("string", "Rebuild a single JPY pair (default: every JPY pair traded)"),
    },
    output: {
      type: "object",
      description:
        "Spot P&L points, oldest first. The same calculation as paper pnl, given only the fills up to each point. " +
        "partial is true when a point was omitted (a held pair had no 1day candle for that day)",
      properties: {
        interval: { type: "string", enum: ["1day"] },
        points: {
          type: "array",
          items: {
            type: "object",
            properties: {
              at: s,
              kind: {
                type: "string",
                enum: ["start", "close", "live"],
                description:
                  "start = account creation (no fills yet), close = 00:00 UTC valued at the previous day's 1day close, live = now valued at ticker last",
              },
              realizedPnl: n,
              unrealizedPnl: n,
              totalPnl: n,
            },
          },
        },
        omitted: {
          type: "array",
          items: { type: "object", properties: { at: s, reason: s } },
        },
        assumptions: {
          type: "object",
          properties: { boundary: s, valuation: s, scope: s },
        },
      },
    },
  },
};
