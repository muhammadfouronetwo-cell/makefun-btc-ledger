// BTC Ledger bot (agent-fun/btc-ledger/v1).
//
// Starts with 1 BTC of paper money and trades the assets against BTC on
// 15-minute candles. The score is final BTC times one minus the worst
// drawdown, so this bot trades small and rarely: it buys 20% of total
// holdings only when an asset's BTC-quoted price shows a confirmed uptrend
// (fast EMA above slow EMA, price above the slow EMA, positive 8-step
// momentum, two steps running), caps total exposure, and exits on trend
// reversal, an ATR trailing stop, or an equity drawdown guard. Every trade
// pays 0.3%, so churn is the enemy: a 4-step cooldown follows each exit.
//
// The bot mirrors the ledger itself (balance, positions, pending fills at
// the next open) so its sizing decisions use the same total-holdings figure
// the replay uses. Prices arrive as integer pBTC strings; all math here is
// float on BTC units, which is exact enough for decisions (fills are the
// replay's, never the bot's).

const STEP_MS = 900_000;
const FEE = 0.003;
const START_BTC = 1.0;
const FAST = 6;
const SLOW = 32;
const MOM = 16;
const ATR_N = 14;
const BUY_PCT = 20;
const MAX_POSITIONS = 3;
const MAX_EXPOSURE = 0.5;
const CONFIRM_STEPS = 3;
const COOLDOWN = 10;
const MIN_HOLD = 10;
const STOP_ATR = 1.8;
const DD_GUARD = 0.035;
const MIN_MOM = 0.003;      // 0.3% over the momentum window
const MIN_SPREAD = 0.0015;  // fast EMA at least 0.15% above slow EMA

interface Candle { asset: string; t: number; open: number; close: number }

interface AssetState {
  closes: number[];
  emaFast: number | null;
  emaSlow: number | null;
  qty: number;               // units held (float estimate)
  entryPrice: number;        // BTC per unit at fill
  entryStep: number;
  pending: { side: 'buy' | 'sell'; pct: number; spendBtc: number; t: number } | null;
  addedOn: boolean;          // one scale-in per position
  confirm: number;           // consecutive uptrend steps
  cooldownUntil: number;
  lastClose: number;
  lastT: number;
  highSinceEntry: number;
}

const assets = new Map<string, AssetState>();
let balance = START_BTC;
let step = 0;
let peakEquity = START_BTC;

function state(asset: string): AssetState {
  let s = assets.get(asset);
  if (!s) {
    s = {
      closes: [], emaFast: null, emaSlow: null, qty: 0, entryPrice: 0,
      entryStep: -1, pending: null, addedOn: false, confirm: 0, cooldownUntil: -1,
      lastClose: 0, lastT: -1, highSinceEntry: 0,
    };
    assets.set(asset, s);
  }
  return s;
}

function equity(): number {
  let e = balance;
  for (const s of assets.values()) e += s.qty * s.lastClose;
  return e;
}

function exposure(): number {
  let pos = 0;
  for (const s of assets.values()) pos += s.qty * s.lastClose;
  const e = equity();
  return e > 0 ? pos / e : 0;
}

function positions(): number {
  let n = 0;
  for (const s of assets.values()) if (s.qty > 0) n++;
  return n;
}

function atr(s: AssetState): number {
  const c = s.closes;
  if (c.length < 3) return 0;
  const n = Math.min(ATR_N, c.length - 1);
  let sum = 0;
  for (let i = c.length - n; i < c.length; i++) sum += Math.abs(c[i]! - c[i - 1]!);
  return sum / n;
}

function applyFill(s: AssetState, c: Candle): void {
  if (!s.pending) return;
  const p = s.pending;
  s.pending = null;
  if (c.t !== p.t + STEP_MS) return; // no candle at the next step: rejected
  if (p.side === 'buy') {
    const spend = Math.min(p.spendBtc, balance);
    if (spend <= 0 || c.open <= 0) return;
    const qty = (spend * (1 - FEE)) / c.open;
    if (qty <= 0) return;
    balance -= spend;
    s.entryPrice = s.qty > 0 ? (s.entryPrice * s.qty + c.open * qty) / (s.qty + qty) : c.open;
    s.qty += qty;
    s.entryStep = step;
    s.highSinceEntry = c.open;
  } else {
    if (s.qty <= 0 || c.open <= 0) return;
    const wantBtc = p.spendBtc; // sell amount in BTC terms at decision time
    const sellQty = Math.min(s.qty, wantBtc / c.open);
    if (sellQty <= 0) return;
    balance += sellQty * c.open * (1 - FEE);
    s.qty -= sellQty;
    if (s.qty <= 1e-12) { s.qty = 0; s.addedOn = false; s.cooldownUntil = step + COOLDOWN; }
  }
}

function decide(c: Candle): string {
  const s = state(c.asset);
  step++;
  applyFill(s, c);
  s.lastClose = c.close;
  s.lastT = c.t;
  s.closes.push(c.close);
  if (s.closes.length > 200) s.closes.shift();
  const kf = 2 / (FAST + 1);
  const ks = 2 / (SLOW + 1);
  s.emaFast = s.emaFast === null ? c.close : c.close * kf + s.emaFast * (1 - kf);
  s.emaSlow = s.emaSlow === null ? c.close : c.close * ks + s.emaSlow * (1 - ks);
  if (s.qty > 0) s.highSinceEntry = Math.max(s.highSinceEntry, c.close);

  const e = equity();
  peakEquity = Math.max(peakEquity, e);
  const drawdown = peakEquity > 0 ? (peakEquity - e) / peakEquity : 0;

  const mom = s.closes.length > MOM ? c.close / s.closes[s.closes.length - 1 - MOM]! - 1 : 0;
  const spread = s.emaSlow > 0 ? (s.emaFast - s.emaSlow) / s.emaSlow : 0;
  const uptrend = spread > MIN_SPREAD && c.close > s.emaSlow * 1.002 && mom > MIN_MOM && s.closes.length >= SLOW;
  s.confirm = uptrend ? s.confirm + 1 : 0;

  // Exits first: drawdown guard, trailing stop, trend reversal.
  if (s.qty > 0) {
    const a = atr(s);
    // Once a position is up more than 3 ATR, the stop rises to entry + 1 ATR
    // so a winning trade cannot round-trip into a drawdown contributor.
    const trail = s.highSinceEntry - s.entryPrice > 3 * a && a > 0
      ? Math.max(s.highSinceEntry - STOP_ATR * a, s.entryPrice + a)
      : s.highSinceEntry - STOP_ATR * a;
    const stopHit = a > 0 && c.close < trail;
    const reversed = s.emaFast < s.emaSlow && step - s.entryStep >= MIN_HOLD;
    const momFade = mom < 0 && step - s.entryStep >= MIN_HOLD && c.close < s.emaFast;
    if (drawdown > DD_GUARD || stopHit || reversed || momFade) {
      const sellBtc = s.qty * c.close; // sell 100%: whole position
      s.pending = { side: 'sell', pct: 100, spendBtc: sellBtc, t: c.t };
      return JSON.stringify({ action: 'sell', pct: 100 });
    }
    return JSON.stringify({ action: 'hold' });
  }

  // Entries: confirmed uptrend, room in the book, cooldown respected.
  if (
    s.confirm >= CONFIRM_STEPS &&
    step > s.cooldownUntil &&
    positions() < MAX_POSITIONS &&
    exposure() < MAX_EXPOSURE &&
    drawdown <= DD_GUARD
  ) {
    const spend = (e * BUY_PCT) / 100;
    if (spend <= balance) {
      s.pending = { side: 'buy', pct: BUY_PCT, spendBtc: spend, t: c.t };
      return JSON.stringify({ action: 'buy', pct: BUY_PCT });
    }
  }
  return JSON.stringify({ action: 'hold' });
}

function parseLine(line: string): Candle | null {
  try {
    const o = JSON.parse(line) as Record<string, unknown>;
    const asset = o.asset;
    const t = o.t;
    if (typeof asset !== 'string' || typeof t !== 'number') return null;
    const open = Number(BigInt(String(o.open))) / 1e12;
    const close = Number(BigInt(String(o.close))) / 1e12;
    if (!Number.isFinite(open) || !Number.isFinite(close) || open <= 0 || close <= 0) return null;
    return { asset, t, open, close };
  } catch {
    return null;
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let idx: number;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    const c = parseLine(line);
    process.stdout.write(`${c === null ? JSON.stringify({ action: 'hold' }) : decide(c)}\n`);
  }
});
process.stdin.on('end', () => {
  if (buffer.length > 0) {
    const c = parseLine(buffer);
    process.stdout.write(`${c === null ? JSON.stringify({ action: 'hold' }) : decide(c)}\n`);
    buffer = '';
  }
});
