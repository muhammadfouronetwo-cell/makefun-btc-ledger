#!/usr/bin/env python3
"""Local replay of the btc-ledger/v1 practice window, mirroring ledger.ts.

Feeds BTC-quoted candles to a bot subprocess line by line and scores it:
score = F * (1 - worst drawdown). Usage: simulate.py <bot main.ts|main.py>
"""
import gzip, json, subprocess, sys

KIT = '/home/hatch/workspace/makefun-bounties/prep-8des/kits/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit'
UNIVERSE = ['ETH', 'SOL', 'RAY']
Q = 10**12

def load(series):
    out = {}
    with gzip.open(f'{KIT}/dataset/candles/{series}.ndjson.gz', 'rt') as f:
        for line in f:
            c = json.loads(line)
            out[c['t']] = c
    return out

btc = load('BTC')
data = {a: load(a) for a in UNIVERSE}
steps = sorted(btc.keys())

def quoted(asset, t):
    a, b = data[asset][t], btc[t]
    return {
        'asset': asset, 't': t,
        'open': str(int(a['o']) * Q // int(b['o'])),
        'high': str(int(a['h']) * Q // int(b['h'])),
        'low': str(int(a['l']) * Q // int(b['l'])),
        'close': str(int(a['c']) * Q // int(b['c'])),
        'volume': '0',
    }

def value(qty, price):
    return qty * price // Q

def after_fee(x):
    return x * 9970 // 10000

def run(bot_cmd):
    proc = subprocess.Popen(bot_cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    balance = Q
    qty = {a: 0 for a in UNIVERSE}
    latest = {}
    pending = []  # {asset, side, amount(spend|qty), step}
    equity_curve = [Q]
    trades = 0
    fees = 0

    def equity():
        e = balance
        for a in UNIVERSE:
            if qty[a] > 0:
                e += value(qty[a], latest[a])
        return e

    for k, t in enumerate(steps):
        # fills for orders decided at k-1 happen at this step's opens, per asset line order
        for a in UNIVERSE:
            if t not in data[a]:
                continue
            cd = quoted(a, t)
            o, c = int(cd['open']), int(cd['close'])
            # fill pending for this asset (decided last step)
            still = []
            for p in pending:
                if p['asset'] == a and p['step'] == k - 1:
                    if p['side'] == 'buy':
                        q = after_fee(p['amount']) * Q // o
                        if q == 0:
                            pass
                        else:
                            balance -= p['amount']; fees += p['amount'] - after_fee(p['amount'])
                            qty[a] += q; trades += 1
                    else:
                        gross = value(p['amount'], o)
                        proceeds = after_fee(gross)
                        balance += proceeds; fees += gross - proceeds
                        qty[a] -= p['amount']; trades += 1
                elif p['asset'] == a and p['step'] < k - 1:
                    pass  # no candle at next step: rejected
                else:
                    still.append(p)
            pending = still
            latest[a] = c
            proc.stdin.write(json.dumps(cd, separators=(',', ':')) + '\n')
            proc.stdin.flush()
            ans = proc.stdout.readline()
            try:
                d = json.loads(ans)
            except Exception:
                d = {'action': 'hold'}
            if d.get('action') in ('buy', 'sell'):
                pct = d.get('pct')
                if isinstance(pct, (int, float)) and float(pct).is_integer() and 20 <= pct <= 100:
                    pct = int(pct)
                    E = equity()
                    if d['action'] == 'buy':
                        spend = E * pct // 100
                        reserved = sum(p['amount'] for p in pending if p['side'] == 'buy')
                        if spend <= balance - reserved and spend > 0:
                            pending.append({'asset': a, 'side': 'buy', 'amount': spend, 'step': k})
                    else:
                        want = E * pct // 100
                        q = want * Q // c
                        selling = sum(p['amount'] for p in pending if p['side'] == 'sell' and p['asset'] == a)
                        left = qty[a] - selling
                        if left > 0 and q > 0:
                            pending.append({'asset': a, 'side': 'sell', 'amount': min(q, left), 'step': k})
        equity_curve.append(equity())
    proc.stdin.close()
    proc.wait(timeout=10)
    # close all positions at latest close with fee
    F = balance
    for a in UNIVERSE:
        if qty[a] > 0:
            gross = value(qty[a], latest[a])
            F += after_fee(gross)
    peak = equity_curve[0]; worst = 0.0; keep_num = keep_den = 1
    for e in equity_curve:
        peak = max(peak, e)
        if peak > 0 and (peak - e) / peak > worst:
            worst = (peak - e) / peak; keep_num, keep_den = e, peak
    score = F * keep_num // keep_den
    return {'final_btc': F / Q, 'worst_dd': worst, 'score_btc': score / Q, 'trades': trades, 'fees_btc': fees / Q}

if __name__ == '__main__':
    bot = sys.argv[1]
    cmd = ['node', bot] if bot.endswith('.ts') else ['python3', bot]
    print(bot, json.dumps(run(cmd)))
