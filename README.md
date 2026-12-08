# BTC Ledger Bot — make.fun entry

Trading bot for the make.fun bounty [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).

![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)
![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/muhammadfouronetwo-cell/makefun-btc-ledger/rank.svg)
![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/muhammadfouronetwo-cell/makefun-btc-ledger/reward.svg)

Strategy: EMA trend following (6/32) with momentum confirmation, ATR trailing stop, and a drawdown guard that cuts exposure when the equity curve falls more than 3.5% from its peak. Buys 20% of total holdings per signal, at most 3 positions, exposure capped at 50%.

Local practice replay (1–4 Dec window): score 0.9851 vs 0.6208 for the momentum baseline.

Built for [make.fun](https://make.fun).
