import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vite-plus/test";

// The interop cells of docs/interop/README.md are typed by hand; this test
// holds them to the committed evidence, so a stale table fails CI instead of
// being rewritten by it. The cells expected are read from summary.json at run
// time: the harness owns the cell list, not this test.
const readme = readFileSync(new URL("../../docs/interop/README.md", import.meta.url), "utf8");
const summary = JSON.parse(
  readFileSync(new URL("../../docs/interop/evidence/sdk/summary.json", import.meta.url), "utf8"),
);

const GRID_HEADING = "### Interop grid";
const CELLS_HEADING = "### Cells";
const CELL_ID = /^[SC]-(?:mh|go)-(?:16|201|21)(?:-send|-callresulterror)?(?:-bun)?$/;
const VERDICT = String.raw`\[\`([a-z-]+)\`\]\(([^)\s]+)\)|\`([a-z-]+)\``;

/** The lines of the section under `heading`, up to the next heading of its level or above. */
function section(markdown, heading) {
  const lines = markdown.split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) return undefined;
  const level = heading.indexOf(" ");
  const end = lines.findIndex(
    (line, index) => index > start && /^#+ /.test(line) && line.indexOf(" ") <= level,
  );
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** The cells of the body rows of the first table in `lines`. */
function tableRows(lines) {
  const table = lines.filter((line) => line.startsWith("|"));
  // Header and separator rows first.
  return table.slice(2).map((line) =>
    line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim()),
  );
}

function verdict(match, offset) {
  const [linked, link, bare] = match.slice(offset, offset + 3);
  return { status: linked ?? bare, link };
}

/** Each grid cell is `` `id` `` then its verdict, linked or not. */
function gridEntries(lines) {
  const entries = [];
  const problems = [];
  const cell = new RegExp(String.raw`^\`([^\`]+)\` (?:${VERDICT})$`);
  for (const row of tableRows(lines)) {
    for (const text of row) {
      if (!/^`[SC]-/.test(text)) continue;
      const match = cell.exec(text);
      if (match === null) problems.push(`unreadable grid cell: ${text}`);
      else entries.push({ id: match[1], ...verdict(match, 2) });
    }
  }
  return { entries, problems };
}

/** The § Cells table: the id in the first column, the verdict in the last. */
function cellsEntries(lines) {
  const entries = [];
  const problems = [];
  const status = new RegExp(String.raw`^(?:${VERDICT})$`);
  for (const row of tableRows(lines)) {
    const id = /^`([^`]+)`$/.exec(row[0] ?? "");
    const match = status.exec(row.at(-1) ?? "");
    if (id === null || match === null) problems.push(`unreadable cells row: ${row.join(" | ")}`);
    else entries.push({ id: id[1], ...verdict(match, 1) });
  }
  return { entries, problems };
}

/**
 * Every difference between a table and the summary. In the grid only, a cell
 * the summary does not hold may show `not-tested` with no link.
 */
function mismatches(markdown, cells, table) {
  const grid = table === "grid";
  const lines = section(markdown, grid ? GRID_HEADING : CELLS_HEADING);
  if (lines === undefined) return [`no section ${grid ? GRID_HEADING : CELLS_HEADING}`];
  const { entries, problems } = grid ? gridEntries(lines) : cellsEntries(lines);
  if (entries.length === 0) return [...problems, "no cell parsed"];
  const expected = new Map(cells.map((cell) => [cell.id, cell]));
  const seen = new Set();
  for (const { id, status, link } of entries) {
    if (seen.has(id)) problems.push(`duplicate cell ${id}`);
    seen.add(id);
    const recorded = expected.get(id);
    if (recorded === undefined) {
      const untested = grid && status === "not-tested" && link === undefined;
      if (!untested) problems.push(`extra cell ${id}: ${status}`);
      else if (!CELL_ID.test(id)) problems.push(`malformed cell id ${id}`);
      continue;
    }
    if (status !== recorded.status) {
      problems.push(`cell ${id}: ${status}, summary.json says ${recorded.status}`);
    }
    const evidence = `evidence/sdk/${recorded.evidence}`;
    if (link !== evidence) problems.push(`cell ${id}: links ${link}, expected ${evidence}`);
  }
  for (const id of expected.keys()) if (!seen.has(id)) problems.push(`missing cell ${id}`);
  return problems;
}

// Synthetic summary and tables for the failure modes.
const fake = [
  { id: "C-mh-16", status: "pass", evidence: "16-C-mh-16.json" },
  { id: "S-go-21", status: "unsupported-by-peer", evidence: "21-S-go-21.json" },
];
const gridDocument = (...cells) =>
  [
    "# Interoperability",
    "",
    GRID_HEADING,
    "",
    "| Edition | Node, mh | Node, go |",
    "| ------- | -------- | -------- |",
    ...cells.map((row) => `| 1.6J | ${row} |`),
    "",
    CELLS_HEADING,
    "",
    "Not this table.",
  ].join("\n");
const cellsDocument = (...rows) =>
  [
    "# Interoperability",
    "",
    "### Cells",
    "",
    "| Cell | Status |",
    "| ---- | ------ |",
    ...rows,
    "",
    "## Next",
  ].join("\n");
const gridCell = (id, status, evidence) =>
  evidence === undefined
    ? `\`${id}\` \`${status}\``
    : `\`${id}\` [\`${status}\`](evidence/sdk/${evidence})`;
const cellsRow = (id, status, evidence) =>
  `| \`${id}\` | [\`${status}\`](evidence/sdk/${evidence}) |`;

const tables = {
  grid: (entries) => gridDocument(...entries.map((entry) => gridCell(...entry))),
  cells: (entries) => cellsDocument(...entries.map((entry) => cellsRow(...entry))),
};
const good = [
  ["C-mh-16", "pass", "16-C-mh-16.json"],
  ["S-go-21", "unsupported-by-peer", "21-S-go-21.json"],
];

describe.each(["grid", "cells"])("the %s table", (table) => {
  const check = (entries) => mismatches(tables[table](entries), fake, table);

  test("matches a summary it shows exactly", () => {
    assert.deepEqual(check(good), []);
  });

  test("fails on a missing cell", () => {
    assert.deepEqual(check(good.slice(0, 1)), ["missing cell S-go-21"]);
  });

  test("fails on an extra cell", () => {
    assert.deepEqual(check([...good, ["S-mh-21", "pass", "21-S-mh-21.json"]]), [
      "extra cell S-mh-21: pass",
    ]);
  });

  test("fails on another verdict", () => {
    assert.deepEqual(check([["C-mh-16", "fail", "16-C-mh-16.json"], good[1]]), [
      "cell C-mh-16: fail, summary.json says pass",
    ]);
  });

  test("fails on a duplicate cell", () => {
    assert.deepEqual(check([...good, good[0]]), ["duplicate cell C-mh-16"]);
  });

  test("fails on a wrong evidence link", () => {
    assert.deepEqual(check([["C-mh-16", "pass", "16-S-go-16.json"], good[1]]), [
      "cell C-mh-16: links evidence/sdk/16-S-go-16.json, expected evidence/sdk/16-C-mh-16.json",
    ]);
  });

  test("fails when no cell parses", () => {
    assert.deepEqual(check([]), ["no cell parsed"]);
  });

  test("fails without its heading", () => {
    const heading = table === "grid" ? GRID_HEADING : CELLS_HEADING;
    const markdown = tables[table](good).replace(heading, "### Renamed");
    assert.deepEqual(mismatches(markdown, fake, table), [`no section ${heading}`]);
  });
});

describe("the not-tested cells of the grid", () => {
  test("are accepted without a link when the summary does not hold them", () => {
    const markdown = gridDocument(
      gridCell(...good[0]),
      gridCell(...good[1]),
      gridCell("C-go-16", "not-tested"),
    );
    assert.deepEqual(mismatches(markdown, fake, "grid"), []);
  });

  test("fail with a link", () => {
    const markdown = gridDocument(
      gridCell(...good[0]),
      gridCell(...good[1]),
      gridCell("C-go-16", "not-tested", "16-C-go-16.json"),
    );
    assert.deepEqual(mismatches(markdown, fake, "grid"), ["extra cell C-go-16: not-tested"]);
  });

  test("fail for a cell the summary holds", () => {
    const markdown = gridDocument(gridCell("C-mh-16", "not-tested"), gridCell(...good[1]));
    assert.deepEqual(mismatches(markdown, fake, "grid"), [
      "cell C-mh-16: not-tested, summary.json says pass",
      "cell C-mh-16: links undefined, expected evidence/sdk/16-C-mh-16.json",
    ]);
  });

  test("fail with an id outside the harness scheme", () => {
    const markdown = gridDocument(
      gridCell(...good[0]),
      gridCell(...good[1]),
      gridCell("C-xx-16", "not-tested"),
    );
    assert.deepEqual(mismatches(markdown, fake, "grid"), ["malformed cell id C-xx-16"]);
  });

  test("are refused in the cells table", () => {
    const markdown = cellsDocument(
      ...good.map((entry) => cellsRow(...entry)),
      "| `C-go-16` | `not-tested` |",
    );
    assert.deepEqual(mismatches(markdown, fake, "cells"), ["extra cell C-go-16: not-tested"]);
  });
});

describe("docs/interop/README.md", () => {
  test("has cells in summary.json", () => {
    assert.ok(summary.cells.length > 0);
  });

  test("shows in its interop grid the verdict summary.json records for each cell", () => {
    assert.deepEqual(mismatches(readme, summary.cells, "grid"), []);
  });

  test("shows in its cells table the verdict summary.json records for each cell", () => {
    assert.deepEqual(mismatches(readme, summary.cells, "cells"), []);
  });
});
