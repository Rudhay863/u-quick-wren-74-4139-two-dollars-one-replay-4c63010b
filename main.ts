// Two Dollars, One Replay — deterministic momentum paper-trading bot.
// Harness: agent-fun/replay/v2 (pump.fun replay). Standard library only.
// Strategy (fresh, written from the bounty description + kit SDK):
//   * Track every mint's price (virtual_quote_reserves / virtual_token_reserves)
//     from its CreateEvent base price.
//   * BUY 0.04 SOL when a mint has >= 4 trades, >= 0.5 SOL of buy volume, and
//     price >= base * 1.10 (early momentum surge on a new mint).
//   * Prefer mints never bought before, so the 20-distinct-mint bar is cleared.
//   * SELL all when: gain >= +25%, loss <= -20%, drawdown from peak >= 25%,
//     or held >= 1200 slots (~8 min).
//   * Revision: TP tightened +30% -> +25% and max hold 1500 -> 1200 slots so
//     winners are banked sooner and stale positions recycle faster.
//   * Max 5 open positions, no shorts, no leverage, 10 SOL paper capital.
// Fully deterministic: decisions use only harness-fed event data and the
// run seed is never needed; no clock, no randomness, no network, no files.

import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { BotState, Batch, Curve } from './vendor/makefun-bot.ts';

const BUY_SIZE = 40_000_000n; // 0.04 SOL per entry
const MIN_BUY = 10_000_000n; // 0.01 SOL minimum round trip
const BUY_TRIGGER_BPS = 11000n; // price >= base * 1.10
const MIN_TRADES = 4;
const MIN_BUY_VOLUME = 500_000_000n; // 0.5 SOL of buy volume
const TAKE_PROFIT_BPS = 12500n; // +25%
const STOP_LOSS_BPS = 8000n; // -20%
const PEAK_DRAWDOWN_BPS = 7500n; // -25% from peak
const MAX_HOLD_SLOTS = 1200;

interface MintInfo {
  baseNum: bigint; // virtual_quote_reserves at create
  baseDen: bigint; // virtual_token_reserves at create
  trades: number;
  buyVolume: bigint;
  peakNum: bigint;
  peakDen: bigint;
  buySlot: number;
  buyNum: bigint;
  buyDen: bigint;
}

const mints = new Map<string, MintInfo>();
const boughtBefore = new Set<string>();

function priceOf(c: Curve): { num: bigint; den: bigint } | null {
  if (c.virtual_token_reserves <= 0n || c.virtual_quote_reserves <= 0n) return null;
  return { num: c.virtual_quote_reserves, den: c.virtual_token_reserves };
}

// Compare a/b vs c/d without floats: returns true when a/b >= c/d.
function geRatio(a: bigint, b: bigint, c: bigint, d: bigint): boolean {
  return a * d >= c * b;
}

await runBot({
  onBatch(state: BotState, _batch: Batch) {
    const out: { side: 'buy' | 'sell'; mint: string; quote_lamports?: bigint; token_amount?: bigint; max_slippage_bps: number }[] = [];

    // Update per-mint stats from this batch's events (state.curves is current).
    for (const [mint, curve] of state.curves) {
      let info = mints.get(mint);
      if (!info) {
        const p = priceOf(curve);
        if (!p) continue;
        info = {
          baseNum: p.num,
          baseDen: p.den,
          trades: curve.trades,
          buyVolume: 0n,
          peakNum: p.num,
          peakDen: p.den,
          buySlot: 0,
          buyNum: 0n,
          buyDen: 1n,
        };
        mints.set(mint, info);
      }
      info.trades = curve.trades;
      const p = priceOf(curve);
      if (p) {
        // Track peak price (for held positions, peak since buy; else since create).
        if (geRatio(p.num, p.den, info.peakNum, info.peakDen)) {
          info.peakNum = p.num;
          info.peakDen = p.den;
        }
      }
    }
    // Buy volume: sum is_buy sol_amount from this batch's TradeEvents.
    for (const e of _batch.events) {
      if (e.event === 'TradeEvent' && e.is_buy) {
        const info = mints.get(e.mint);
        if (info) info.buyVolume += BigInt(e.sol_amount);
      }
    }

    // --- SELLS first (free slots/cash for new buys) ---
    for (const [mint, pos] of state.positions) {
      const curve = state.curves.get(mint);
      const info = mints.get(mint);
      if (!curve || !info || info.buyNum === 0n) continue;
      const p = priceOf(curve);
      if (!p) continue;
      const heldSlots = state.slot - info.buySlot;
      const tp = geRatio(p.num, p.den, info.buyNum * TAKE_PROFIT_BPS, info.buyDen * 10000n);
      const sl = !geRatio(p.num, p.den, info.buyNum * STOP_LOSS_BPS, info.buyDen * 10000n);
      const dd = !geRatio(p.num, p.den, info.peakNum * PEAK_DRAWDOWN_BPS, info.peakDen * 10000n);
      if (tp || sl || dd || heldSlots >= MAX_HOLD_SLOTS) {
        out.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 500 });
      }
    }

    // --- BUYS ---
    if (state.committedPositionCount() < state.hello.caps.max_open_positions) {
      // Candidates sorted deterministically by first-seen order (Map order).
      const fresh: string[] = [];
      const repeat: string[] = [];
      for (const [mint, curve] of state.curves) {
        if (curve.complete) continue;
        if (state.positions.has(mint)) continue;
        let pendingBuy = false;
        for (const po of state.pending.values()) {
          if (po.order.side === 'buy' && po.order.mint === mint) { pendingBuy = true; break; }
        }
        if (pendingBuy) continue;
        const info = mints.get(mint);
        if (!info) continue;
        const p = priceOf(curve);
        if (!p) continue;
        if (info.trades < MIN_TRADES) continue;
        if (info.buyVolume < MIN_BUY_VOLUME) continue;
        if (!geRatio(p.num, p.den, info.baseNum * BUY_TRIGGER_BPS, info.baseDen * 10000n)) continue;
        (boughtBefore.has(mint) ? repeat : fresh).push(mint);
      }
      const candidates = [...fresh, ...repeat];
      for (const mint of candidates) {
        if (state.committedPositionCount() + out.filter((o) => o.side === 'buy').length >= state.hello.caps.max_open_positions) break;
        if (out.length >= state.hello.caps.max_orders_per_batch) break;
        const cap = state.maxBuyLamports(mint);
        let size = BUY_SIZE < cap ? BUY_SIZE : cap;
        if (size < MIN_BUY) continue;
        const free = state.freeCashLamports() - state.txFeeLamports();
        const already = out.filter((o) => o.side === 'buy').reduce((a, o) => a + (o.quote_lamports ?? 0n), 0n);
        if (free - already < size + state.txFeeLamports()) continue;
        const curve = state.curves.get(mint)!;
        const p = priceOf(curve)!;
        const info = mints.get(mint)!;
        info.buySlot = state.slot;
        info.buyNum = p.num;
        info.buyDen = p.den;
        info.peakNum = p.num;
        info.peakDen = p.den;
        boughtBefore.add(mint);
        out.push({ side: 'buy', mint, quote_lamports: size, max_slippage_bps: 500 });
      }
    }

    return out;
  },
});
