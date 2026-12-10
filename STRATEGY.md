# Strategy

The score is final BTC × (1 − worst drawdown), so this bot trades small and rarely: protecting the equity curve matters more than catching every move.

## Entry
- Per asset, track a fast EMA (6) and slow EMA (32) of closes, plus 8-step momentum.
- Buy 20% of total holdings when the fast EMA is at least 0.15% above the slow EMA, price is above the slow EMA, and momentum is positive.
- At most 3 open positions; total exposure capped at 50% of holdings.

## Exit
- ATR(14) trailing stop at 1.8× ATR below the highest close since entry; once a position is up more than 3 ATR, the stop rises to entry + 1 ATR.
- Trend reversal (fast EMA crossing below slow EMA) closes the position.
- Drawdown guard: if total equity falls more than 3.5% below its peak, positions are cut to stop the drawdown deepening.

## Ledger mirror
The bot mirrors the ledger exactly (integer pBTC accounting, 0.3% fee, fills at next candle open) so its internal equity estimate matches the scorer's.

## Practice result
On the 1–4 Dec practice window, a local replay of the ledger rules gives score 0.9851 (final 1.0017 BTC, worst drawdown 1.66%, 34 trades), against 0.6208 for the momentum baseline.

## 10 Dec tuning (submitted improvement)
More selective entries beat the original on the practice window and on both halves of it separately (H1 0.9960 vs 0.9935, H2 0.9998 vs 0.9894): CONFIRM_STEPS 3→7, STOP_ATR 1.8→1.5, MIN_MOM 0.3%→0.5%. Full-window replay: score 0.9989 (final 1.0104 BTC, worst drawdown 1.13%, 20 trades, fees 0.0121 BTC). Fewer, better-confirmed trades cut fee drag (0.0204→0.0121 BTC) and the worst drawdown, which is what the score multiplies.
