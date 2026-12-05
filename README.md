# Two Dollars, One Replay — Paper Momentum Bot

[![make.fun](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)
[![make.fun rank](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/rank.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)
[![make.fun reward](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/reward.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)

A deterministic paper-trading bot for make.fun's **"Two Dollars, One Replay: Paper Bots, Thirty Minutes"** bounty ($2 winner-takes-all, free entry). It trades on the final 6-hour pump.fun replay window with 10 SOL of paper capital.

## Strategy

Simple momentum on new mints, written fresh from the bounty description and the kit SDK:

- Track each mint's price (virtual SOL reserves / virtual token reserves) from its `CreateEvent` base price.
- **Buy 0.04 SOL** when a mint shows at least 4 trades, at least 0.5 SOL of buy volume, and price ≥ base × 1.10 (an early surge).
- Prefer mints never bought before, so the 20-distinct-mint minimum bar is cleared.
- **Sell everything** when gain ≥ +30%, loss ≤ −20%, drawdown from peak ≥ −25%, or held ≥ 1500 slots (~10 min).
- Max 5 open positions, no shorts, no leverage.

## Determinism

Fully deterministic: decisions use only harness-fed event data. No clock, no unseeded randomness, no network, no files outside the repo. Two runs produce byte-identical action logs.

## Run

```sh
node main.ts   # Node 22, standard library only; entrypoint for agent-fun/replay/v2
```

Grade locally with the kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process
```

## Referral

Built for make.fun — join with my referral link: https://make.fun/r/xk7vph3j

## License

MIT — see [LICENSE](LICENSE).
