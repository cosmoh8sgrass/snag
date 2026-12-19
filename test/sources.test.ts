import assert from "node:assert/strict";
import { test } from "node:test";
import { chain } from "../src/lib/sources.ts";

test("a number's statements are listed from the number down to its query", () => {
  // As OpenUI lists them: in no useful order.
  const via = ["sale", "top"];
  const formulas = { sale: '@Filter(list.rows, "discount", ">", 0)', top: '@Sort(sale, "saving", "desc")' };
  assert.deepEqual(chain("top.saving", via, formulas), ["top", "sale"]);
});

test("a statement whose name is part of another name is not mistaken for it", () => {
  // "sales.total" reads sales, not sale, though "sale" is inside "sales".
  const formulas = { sales: "@Filter(list.rows)", sale: "@First(sales)" };
  assert.deepEqual(chain("sales.total", ["sale", "sales"], formulas), ["sales", "sale"]);
});
