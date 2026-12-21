// Breakwater: a broad-flow momentum bot for the pump.fun 6-hour paper sprint.
//
// The sprint is ranked by raw net PnL and only a positive PnL qualifies, so
// capital preservation cannot place: earlier editions were won by bots that
// traded hundreds of fills across dozens of mints and accepted double-digit
// drawdown. Breakwater therefore deploys meaningful size (up to the harness
// cap of 1% of a curve's real SOL reserve, at most 0.9 SOL) into coins that
// already carry a large reserve and are absorbing broad, one-sided buy flow,
// then churns out fast on trailing, flow-reversal, stall or creator-dump
// exits so the five position slots keep recycling into fresh flow.
//
// Everything is a pure function of the event stream: no clock, no randomness,
// no network, no files. The same replay always produces the same orders.

import type { BotState, Batch, OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000;
const WINDOW_SLOTS = 54_000; // about six hours at 400 ms per slot
const TAPE_SLOTS = 140; // how long trade flow is remembered per mint
const FLOW_SLOTS = 36; // entry flow is measured over this trailing window

const MIN_RESERVE_SOL = 7; // below this the 1% order cap is too small to matter
const MAX_RESERVE_SOL = 82; // stay clear of the graduation cliff
const MAX_STAKE_SOL = 0.9;
const MIN_STAKE_SOL = 0.06;
const PROBE_STAKE_SOL = 0.015; // guardrail pace-keeper, still above the 0.01 floor

const TAKE_PROFIT = 0.38; // gross price gain that banks the whole position
const TRAIL_ARM = 0.06; // trailing stop arms after this gross gain
const TRAIL_GIVEBACK = 0.07; // and exits this far below the peak price
const STOP_LOSS = -0.09; // gross price loss that cuts the position
const STALL_SLOTS = 260; // held this long without progress means dead flow
const MAX_HOLD_SLOTS = 950;

interface TapePrint {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Coin {
  creator: string;
  creatorSold: boolean;
  tape: TapePrint[];
  lastSlot: number;
  cooldownUntil: number;
  blacklisted: boolean;
}

interface OpenTrade {
  entrySlot: number;
  peakPrice: number;
  probe: boolean;
  buyCost: number; // lamports spent this cycle, fees included
  sellProceeds: number; // lamports received this cycle, fees deducted
  qualifyingBuy: boolean;
}

export function buildBreakwater() {
  const coins = new Map<string, Coin>();
  const open = new Map<string, OpenTrade>();
  const pendingSellUntil = new Map<string, number>();
  const completedMints = new Set<string>();
  let startSlot = -1;
  let realised = 0; // lamports, from closed cycles

  function coin(mint: string): Coin {
    let c = coins.get(mint);
    if (!c) {
      c = { creator: '', creatorSold: false, tape: [], lastSlot: -1, cooldownUntil: -1, blacklisted: false };
      coins.set(mint, c);
    }
    return c;
  }

  function priceOf(state: BotState, mint: string): number {
    const curve = state.curves.get(mint);
    if (!curve || curve.virtual_token_reserves === 0n) return 0;
    return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
  }

  function flow(c: Coin, now: number, slots: number) {
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let sells = 0;
    const buyers = new Set<string>();
    let firstPrice = 0;
    let highPrice = 0;
    for (const p of c.tape) {
      if (p.slot < now - slots) continue;
      if (firstPrice === 0) firstPrice = p.price;
      if (p.price > highPrice) highPrice = p.price;
      if (p.buy) {
        buySol += p.sol;
        buys += 1;
        buyers.add(p.user);
      } else {
        sellSol += p.sol;
        sells += 1;
      }
    }
    return { buySol, sellSol, buys, sells, buyers: buyers.size, firstPrice, highPrice };
  }

  function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const now = batch.slot;
    if (startSlot < 0) startSlot = now;
    const touched = new Set<string>();

    for (const e of batch.events) {
      const c = coin(e.mint);
      c.lastSlot = now;
      touched.add(e.mint);
      if (e.event === 'CreateEvent') {
        c.creator = e.creator;
      } else if (e.event === 'TradeEvent') {
        if (c.creator === '') c.creator = e.creator;
        if (!e.is_buy && e.user === c.creator) c.creatorSold = true;
        const vt = Number(BigInt(e.virtual_token_reserves));
        const price = vt > 0 ? Number(BigInt(e.virtual_sol_reserves)) / vt : 0;
        c.tape.push({ slot: e.slot, buy: e.is_buy, sol: Number(BigInt(e.sol_amount)) / SOL, user: e.user, price });
        while (c.tape.length > 0 && c.tape[0].slot < now - TAPE_SLOTS) c.tape.shift();
      }
    }

    // Fold fills into per-cycle accounting so realised PnL and the
    // distinct-mint guardrail pace are known without trusting estimates.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      let trade = open.get(f.mint);
      if (!trade) {
        trade = { entrySlot: now, peakPrice: 0, probe: false, buyCost: 0, sellProceeds: 0, qualifyingBuy: false };
        open.set(f.mint, trade);
      }
      const quote = Number(BigInt(f.quote_lamports));
      const fees = Number(BigInt(f.fee_lamports)) + Number(BigInt(f.tx_fee_lamports));
      if (f.side === 'buy') {
        trade.buyCost += quote + fees;
        if (quote >= 0.01 * SOL) trade.qualifyingBuy = true;
      } else {
        trade.sellProceeds += quote - fees;
      }
    }
    for (const [mint, trade] of open) {
      const held = state.positions.has(mint);
      const pending = [...state.pending.values()].some((p) => p.order.mint === mint);
      if (!held && !pending && trade.buyCost > 0) {
        realised += trade.sellProceeds - trade.buyCost;
        if (trade.qualifyingBuy && trade.sellProceeds > 0) completedMints.add(mint);
        const c = coin(mint);
        const won = trade.sellProceeds > trade.buyCost;
        c.cooldownUntil = now + (won ? 50 : 320);
        if (c.creatorSold) c.blacklisted = true;
        open.delete(mint);
        pendingSellUntil.delete(mint);
      }
    }

    const orders: OrderInput[] = [];
    const maxOrders = state.hello.caps.max_orders_per_batch;
    let freeCash = Number(state.freeCashLamports());
    const txFee = Number(state.txFeeLamports());

    // Mark open positions and decide exits first: freeing a slot and cash in
    // the same batch is worth more than any single new entry.
    let unrealised = 0;
    for (const [mint, holding] of state.positions) {
      const price = priceOf(state, mint);
      const value = Number(holding.token_amount) * price * 0.9875;
      unrealised += value - Number(holding.cost_lamports);
    }
    const totalPnlSol = (realised + unrealised) / SOL;

    for (const [mint, holding] of state.positions) {
      if (orders.length >= maxOrders) break;
      if ((pendingSellUntil.get(mint) ?? -1) > now) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const price = priceOf(state, mint);
      if (price <= 0) continue;
      const entryPrice = Number(holding.cost_lamports) / Math.max(1, Number(holding.token_amount));
      const gain = price / entryPrice - 1;
      let trade = open.get(mint);
      if (!trade) {
        trade = { entrySlot: now, peakPrice: price, probe: false, buyCost: 0, sellProceeds: 0, qualifyingBuy: false };
        open.set(mint, trade);
      }
      if (price > trade.peakPrice) trade.peakPrice = price;
      const heldSlots = now - trade.entrySlot;
      const c = coin(mint);
      const recent = flow(c, now, 16);
      const reserveSol = Number(curve.real_quote_reserves) / SOL;

      let exit = false;
      let urgent = false;
      if (c.creatorSold && gain < 0.12) { exit = true; urgent = true; }
      else if (gain >= TAKE_PROFIT) exit = true;
      else if (gain <= STOP_LOSS) { exit = true; urgent = true; }
      else if (
        trade.peakPrice > entryPrice * (1 + TRAIL_ARM) &&
        // A coin that has already run far gets a wider leash: the winners of
        // this sprint are the few positions that multiply, and a tight trail
        // would bank them at a fraction of their move.
        price <= trade.peakPrice * (1 - (trade.peakPrice > entryPrice * 1.25 ? 0.11 : TRAIL_GIVEBACK))
      ) exit = true;
      else if (recent.sellSol > 0.6 && recent.sellSol > recent.buySol * 1.6 && gain < 0.03) { exit = true; urgent = true; }
      else if (heldSlots > STALL_SLOTS && gain < 0.02) exit = true;
      else if (heldSlots > MAX_HOLD_SLOTS) exit = true;
      else if (reserveSol >= 83.5 && gain < 0.05) exit = true;
      else if (trade.probe && heldSlots > 130) exit = true;

      if (exit) {
        orders.push({
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: urgent ? 3000 : 1500,
        });
        pendingSellUntil.set(mint, now + 5);
        freeCash -= txFee;
      }
    }

    // Entry stake scale follows the scoreboard: press while the window is
    // young or we are behind, protect a large lead, shrink after deep losses
    // so the 50% drawdown guardrail is never the binding constraint.
    let stakeScale = 1;
    if (totalPnlSol > 3) stakeScale = 0.55;
    else if (totalPnlSol > 1.8) stakeScale = 0.8;
    else if (totalPnlSol < -2.2) stakeScale = 0.45;
    else if (totalPnlSol < -1.2) stakeScale = 0.7;
    const entriesOpen = totalPnlSol > -4.2 && now - startSlot < WINDOW_SLOTS - 600;

    let slotsFree = state.hello.caps.max_open_positions - state.committedPositionCount();
    // Sells sent this batch will free their slots within the latency window;
    // counting them now would over-commit, so they are not added back.

    interface Candidate { mint: string; score: number; stake: number; probe: boolean }
    const candidates: Candidate[] = [];
    if (entriesOpen && slotsFree > 0) {
      for (const mint of touched) {
        if (state.positions.has(mint) || open.has(mint)) continue;
        if ([...state.pending.values()].some((p) => p.order.mint === mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const c = coin(mint);
        if (c.blacklisted || c.creatorSold || now < c.cooldownUntil) continue;
        const reserveSol = Number(curve.real_quote_reserves) / SOL;
        const capSol = Number(state.maxBuyLamports(mint)) / SOL;
        const price = priceOf(state, mint);
        if (price <= 0) continue;
        const f = flow(c, now, FLOW_SLOTS);
        const net = f.buySol - f.sellSol;
        const ratio = f.buys + f.sells > 0 ? f.buys / (f.buys + f.sells) : 0;
        const momentum = f.firstPrice > 0 ? price / f.firstPrice - 1 : 0;
        const offHigh = f.highPrice > 0 ? 1 - price / f.highPrice : 1;

        const strong =
          reserveSol >= MIN_RESERVE_SOL && reserveSol <= MAX_RESERVE_SOL &&
          capSol >= MIN_STAKE_SOL &&
          f.buys >= 5 && f.buyers >= 4 && ratio >= 0.58 &&
          net >= 0.7 && momentum >= 0.015 && momentum <= 0.5 && offHigh <= 0.09;
        if (strong) {
          const stake = Math.min(capSol * 0.98, MAX_STAKE_SOL * stakeScale, (freeCash / SOL) * 0.3);
          if (stake >= MIN_STAKE_SOL) {
            const score = net * (0.5 + ratio) * (1 + Math.min(momentum, 0.4)) * Math.min(1, reserveSol / 40);
            candidates.push({ mint, score, stake, probe: false });
            continue;
          }
        }

        // Guardrail pace: if completed plus open qualifying mints lag the
        // pace needed for 20 by the end, a small probe on any live coin is
        // cheaper than failing the guardrail outright.
        const elapsed = Math.min(1, (now - startSlot) / WINDOW_SLOTS);
        const paceNeeded = 27 * elapsed;
        const paceHave = completedMints.size + open.size;
        if (
          elapsed > 0.2 && paceHave < paceNeeded &&
          reserveSol >= 1.6 && reserveSol <= MAX_RESERVE_SOL && capSol >= PROBE_STAKE_SOL &&
          f.buys >= 3 && net > 0 && momentum > -0.05
        ) {
          candidates.push({ mint, score: net * 0.01, stake: PROBE_STAKE_SOL, probe: true });
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    for (const cand of candidates) {
      if (orders.length >= maxOrders || slotsFree <= 0) break;
      const lamports = Math.floor(cand.stake * SOL);
      if (lamports + txFee > freeCash) continue;
      orders.push({ side: 'buy', mint: cand.mint, quote_lamports: lamports, max_slippage_bps: 800 });
      freeCash -= lamports + txFee;
      slotsFree -= 1;
      open.set(cand.mint, {
        entrySlot: now,
        peakPrice: priceOf(state, cand.mint),
        probe: cand.probe,
        buyCost: 0,
        sellProceeds: 0,
        qualifyingBuy: false,
      });
    }

    // Bound memory on a six-hour stream of thousands of mints.
    if (coins.size > 7000) {
      for (const [mint, c] of coins) {
        if (now - c.lastSlot > 1200 && !state.positions.has(mint) && !open.has(mint)) coins.delete(mint);
      }
    }

    return orders;
  }

  return { onBatch };
}
