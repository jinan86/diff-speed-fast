![make.fun bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)
![rank](https://make.fun/badge/diff-speed-01-run-20261126/jinan86/diff-speed-fast/rank.svg)
![reward](https://make.fun/badge/diff-speed-01-run-20261126/jinan86/diff-speed-fast/reward.svg)

# diff-speed-fast

A faster drop-in for makefun-diff 1.0.0, built for the
[make.fun bounty "Diff two texts faster, 27 November 2026"](https://make.fun/bounty/diff-speed-01-run-20261126).

`solve.js` exports `run(input)`, which returns exactly makefun-diff 1.0.0's
answer for `{ old, new }`: the `makefun-diff/1` patch of the two texts — the
same common prefix, then common suffix, then Myers's greedy search with the
deletion winning ties, no edge-diagonal pruning, full snakes, and the same
hunk format (3 lines of context, runs at most 6 kept lines apart sharing a
hunk, `%` after a line with no trailing newline).

## How it is faster

The reference keeps, per diagonal, a linked list of path components — one
object per component, per diagonal, per edit distance — and walks it to
rebuild the script. This module instead runs the classic Myers O(ND) search
over `Int32Array`s: one flat array holds a snapshot of the furthest-x vector
per edit distance, and the identical script is rebuilt by backtracking
through those snapshots. Lines are interned once (a string-keyed table to a
small integer id) so the search compares integers, not strings. Nothing is
cached between cases: every call builds its own tables and throws them away.

`main.ts` is the program the harness runs: it reads `/input/cases.json`,
answers each case alone with `run()`, and writes `/output/answers.json`. It
turns V8's incremental marking off before importing `solve.js`, as the house
baseline does.

## Local check

On the kit's practice set (4 cases, 20,000–40,000 lines each) this entry
answers all 4 cases exactly as makefun-diff 1.0.0 does, and runs about
three times faster than the house baseline in-process (about twice as fast
end to end through `main.ts`, net of the do-nothing control):

```
node cli/makefun.mjs grade-local --kit . --bot . --driver process
# scores {"cases_passed":4,"cases_total":4,"passed":1}
```
