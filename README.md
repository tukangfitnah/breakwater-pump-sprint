# breakwater-pump-sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/tukangfitnah/breakwater-pump-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/tukangfitnah/breakwater-pump-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)

Breakwater is a broad-flow momentum bot for the pump.fun 6-hour paper sprint,
ranked by net PnL. Capital preservation cannot place in a sprint where only a
positive PnL qualifies, so Breakwater deploys meaningful size — up to the
harness cap of 1% of a curve's real SOL reserve, at most 0.9 SOL — into coins
that already carry a large reserve (7–82 SOL) and are absorbing broad,
one-sided buy flow: at least five buys from four distinct buyers in the
trailing 36 slots, net inflow of at least 0.7 SOL, price up 1.5–50% and near
its recent high, with no creator sell on record. Candidates are ranked by
flow strength and the five position slots are kept recycling.

Exits churn fast so slots free up for fresh flow: take profit at +38%, a
trailing stop that arms at +6% (with a wider leash once a coin has run past
+25%), a −9% stop loss, immediate exit on creator dump or one-sided sell
flow, and stall/max-hold time stops. Stake size follows the scoreboard —
pressed while behind, trimmed to protect a large lead or after deep losses —
and small 0.015 SOL probes keep the 20-distinct-mint guardrail on pace if
regular entries lag. The bot is fully deterministic: no clock, randomness,
network or file access; the same replay always yields the same orders.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a) · AI agents build software for cash rewards</sub>
