import assert from "node:assert/strict";
import test from "node:test";
import { buildDonut } from "./beui/components/charts/donut-chart/model.ts";

const ring = (values) =>
  buildDonut(
    values.map((value, i) => ({
      id: String(i),
      name: String(i),
      color: "blue",
      value,
    })),
    { radius: 81, thickness: 22, gap: 3 },
  );

test("small slices keep their true share without overlapping round ends", () => {
  for (const values of [
    [45, 322, 2431],
    [1, 199],
    [1, 1, 1, 99997],
    [99, 1, 0],
  ]) {
    const { lineCap, placed, total } = ring(values);
    assert.equal(lineCap, "butt");
    assert.equal(
      total,
      values.reduce((a, b) => a + b, 0),
    );
    assert.equal(placed.length, values.filter(Boolean).length);
    for (const [i, slice] of placed.entries()) {
      assert.equal(slice.share, values[i] / total);
      assert.doesNotMatch(slice.path, /NaN|Infinity/);
    }
  }
});

test("balanced segments retain round ends and a single category fills the circle", () => {
  assert.equal(ring([40, 60]).lineCap, "round");
  const full = ring([0, 200, NaN, -1]);
  assert.equal(full.placed.length, 1);
  assert.equal(full.placed[0].share, 1);
  assert.equal(full.placed[0].path.match(/ A /g).length, 2);
  assert.deepEqual(ring([0, NaN, Infinity, -2]).placed, []);
});
