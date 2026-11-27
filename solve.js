// A faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly makefun-diff 1.0.0's answer for { old, new }:
// the makefun-diff/1 patch of the two texts. The rule, from the reference's
// header: lines are cut after every "\n" (a "\r" is part of its line); a last
// line with no "\n" is a line too. The common prefix of lines is kept, then
// the common suffix of what is left. Between them Myers's greedy search runs,
// keeping on each diagonal the path furthest into the old text, the deletion
// winning when deletion and insertion reach the same point, never moving past
// either text's end, pruning no edge diagonal, following every run of equal
// lines as far as it goes. The patch lists hunks of at most 3 kept lines of
// context around each change run, runs at most 6 kept lines apart sharing a
// hunk, deletions before insertions in a run, "%" after a line with no
// trailing newline, and identical texts are the header line alone.
//
// How this is faster than the reference: the reference keeps, per diagonal,
// a linked list of path components (one object per component, per diagonal,
// per edit distance) and walks it to rebuild the script. This module instead
// runs the classic Myers O(ND) search over Int32Arrays — one flat array holds
// a snapshot of the furthest-x vector per edit distance — and backtracks
// through those snapshots to rebuild the identical script. Lines are
// interned once (a Map from line string to a small integer id) so the search
// compares integers, not strings. Nothing is cached between cases: every
// call builds its own tables and throws them away.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const idx = text.indexOf('\n', start);
    if (idx === -1) break;
    lines.push(text.slice(start, idx + 1));
    start = idx + 1;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/**
 * The edit script of the trimmed middle, as runs [[kind, count]] in order,
 * where kind is KEEP, DELETE or INSERT. A and B are Int32Arrays of interned
 * line ids, of lengths n and m, each with one extra slot holding a sentinel
 * id that equals no real line id and no sentinel of the other text, so a
 * snake can run on bare equality. Reproduces the reference's Myers exactly:
 * on diagonal k the furthest x after d edits is the further of the deletion
 * from diagonal k - 1 (x + 1) and the insertion from diagonal k + 1 (x), the
 * deletion winning the tie; a move past the end of either text is no
 * candidate; no edge diagonal is pruned; every snake is followed fully.
 */
function myersRuns(A, B, n, m) {
  // V holds one snapshot per edit distance d: row d starts at d*(d+1)/2 and
  // holds d+1 entries, j = 0..d, for diagonal k = 2j - d. An entry is the
  // furthest x (old lines consumed) on that diagonal after d edits and its
  // snake, or -1 when no path reaches the diagonal at all. The array is
  // sized up front for the edit distances these cases reach, so the search
  // never grows it mid-flight.
  let cap = 8192;
  let V = new Int32Array((cap * (cap + 1)) >> 1);

  // d = 0: the snake from (0, 0).
  let x = 0;
  let y = 0;
  while (A[x] === B[y]) {
    x++;
    y++;
  }
  V[0] = x;
  if (x >= n && y >= m) return [];

  let D = -1;
  let endJ = 0;
  outer: for (let d = 1; d <= n + m; d++) {
    const off = (d * (d + 1)) >> 1;
    const prevOff = ((d - 1) * d) >> 1;
    if (off + d + 1 > V.length) {
      while (cap < d) cap *= 2;
      const NV = new Int32Array((cap * (cap + 1)) >> 1);
      NV.set(V);
      V = NV;
    }
    // The deletion's path for j is the insertion's path of j - 1, so one
    // load per step carries it forward. The last step (j = d) has no
    // insertion's path and is handled after the loop.
    let xd = -1;
    let xx = 0;
    let yy = 0;
    for (let j = 0, k = -d; j < d; j++, k += 2) {
      const xi = V[prevOff + j];
      // A deletion consumes old line xd (valid while xd < n); an insertion
      // consumes new line xi - k - 1 (valid while that is < m).
      const canDel = xd >= 0 && xd < n;
      const canIns = xi >= 0 && xi - k - 1 < m;
      if (canDel && (!canIns || xd + 1 >= xi)) xx = xd + 1;
      else if (canIns) xx = xi;
      else {
        V[off + j] = -1;
        xd = xi;
        continue;
      }
      yy = xx - k;
      while (A[xx] === B[yy]) {
        xx++;
        yy++;
      }
      V[off + j] = xx;
      if (xx >= n && yy >= m) {
        D = d;
        endJ = j;
        break outer;
      }
      xd = xi;
    }
    if (D < 0) {
      // j = d: only a deletion's path exists (diagonal k = d).
      const k = d;
      const canDel = xd >= 0 && xd < n;
      if (canDel) {
        xx = xd + 1;
        yy = xx - k;
        while (A[xx] === B[yy]) {
          xx++;
          yy++;
        }
        V[off + d] = xx;
        if (xx >= n && yy >= m) {
          D = d;
          endJ = d;
          break outer;
        }
      } else V[off + d] = -1;
    }
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (n, m): at each d the move into this point is the same
  // choice the forward pass made, recomputed from the d-1 snapshot; the
  // snake before it runs back to the point after the move.
  const rev = [];
  x = n;
  y = m;
  let j = endJ;
  for (let d = D; d >= 1; d--) {
    const prevOff = ((d - 1) * d) >> 1;
    const k = 2 * j - d;
    const xd = j > 0 ? V[prevOff + j - 1] : -1;
    const xi = j < d ? V[prevOff + j] : -1;
    const canDel = xd >= 0 && xd < n;
    const canIns = xi >= 0 && xi - k - 1 < m;
    let isDel;
    let x0;
    let y0;
    if (canDel && (!canIns || xd + 1 >= xi)) {
      isDel = true;
      x0 = xd + 1;
      y0 = x0 - k;
    } else {
      isDel = false;
      x0 = xi;
      y0 = x0 - k;
    }
    const s = x - x0;
    if (s > 0) rev.push([KEEP, s]);
    rev.push([isDel ? DELETE : INSERT, 1]);
    // The point before the move: deletion came from diagonal k-1, insertion
    // from diagonal k+1; in packed indices j drops by one for a deletion.
    x = isDel ? xd : xi;
    y = isDel ? xd - (k - 1) : xi - (k + 1);
    if (isDel) j--;
  }
  if (x > 0) rev.push([KEEP, x]);

  // Reverse into forward order, merging runs of one kind that touch.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of input.old into input.new, as makefun-diff 1.0.0 returns it. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern each distinct line once, so the search compares small integers.
  // A null-prototype object is the fastest string-keyed table here.
  const ids = Object.create(null);
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  let nextId = 0;
  for (let i = 0; i < n; i++) {
    let id = ids[a[i]];
    if (id === undefined) {
      id = nextId++;
      ids[a[i]] = id;
    }
    A[i] = id;
  }
  for (let i = 0; i < m; i++) {
    let id = ids[b[i]];
    if (id === undefined) {
      id = nextId++;
      ids[b[i]] = id;
    }
    B[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  if (n - prefix - suffix > 0 || m - prefix - suffix > 0) {
    // The middle as its own arrays, each with its sentinel appended, so a
    // snake ends on bare equality at the middle's end.
    const n2 = n - prefix - suffix;
    const m2 = m - prefix - suffix;
    const Am = new Int32Array(n2 + 1);
    Am.set(A.subarray(prefix, n - suffix));
    Am[n2] = nextId;
    const Bm = new Int32Array(m2 + 1);
    Bm.set(B.subarray(prefix, m - suffix));
    Bm[m2] = nextId + 1;
    const mid = myersRuns(Am, Bm, n2, m2);
    for (const r of mid) runs.push(r);
  }
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
