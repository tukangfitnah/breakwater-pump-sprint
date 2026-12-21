// Breakwater entrypoint: hand the strategy to the vendored make.fun shim,
// which speaks the agent-fun/replay/v2 protocol with the grader harness.
import { runBot } from './vendor/makefun-bot.ts';
import { buildBreakwater } from './strategy.ts';

await runBot(buildBreakwater());
