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
// The harness id scheme: role, peer, edition, exchange, runtime.
const CELL_ID = /^([SC])-(mh|go)-(16|201|21)(-send|-callresulterror|-reconnect)?(-bun)?$/;
const VERDICT = String.raw`\[\`([a-z-]+)\`\]\(([^)\s]+)\)|\`([a-z-]+)\``;

// The labels of the grid's rows and column headers, and the part of a cell
// id each one stands for. A column header is `<peer> <version>, <runtime>
// <version>`.
const EDITIONS = new Map([
  ["OCPP 1.6J", "16"],
  ["OCPP 2.0.1J", "201"],
  ["OCPP 2.1J", "21"],
]);
const EXCHANGES = new Map([
  ["BootNotification, Reset", ""],
  ["SEND", "-send"],
  ["CALLRESULTERROR", "-callresulterror"],
  ["Reconnect", "-reconnect"],
]);
const ROLES = new Map([
  ["CSMS", "C"],
  ["Station", "S"],
]);
const PEERS = new Map([
  ["Mobility House", "mh"],
  ["ocpp-go", "go"],
]);
const RUNTIMES = new Map([
  ["Node", ""],
  ["Bun", "-bun"],
]);
const cellId = ({ role, peer, edition, exchange, runtime }) =>
  `${role}-${peer}-${edition}${exchange}${runtime}`;

/** The parts of a harness cell id, or `undefined` outside the scheme. */
function cellParts(id) {
  const match = CELL_ID.exec(id);
  if (match === null) return undefined;
  const [, role, peer, edition, exchange = "", runtime = ""] = match;
  return { role, peer, edition, exchange, runtime };
}

/**
 * The grid positions summary.json defines: each edition with the exchanges
 * it records, by both SDK roles, every peer and every runtime it records.
 */
function gridCombinations(cells) {
  const parts = cells.map(({ id }) => cellParts(id)).filter((part) => part !== undefined);
  const unique = (values) => [...new Set(values)];
  const rows = unique(parts.map(({ edition, exchange }) => `${edition}${exchange}`));
  const peers = unique(parts.map(({ peer }) => peer));
  const runtimes = unique(parts.map(({ runtime }) => runtime));
  return rows.flatMap((editionExchange) =>
    [...ROLES.values()].flatMap((role) =>
      peers.flatMap((peer) =>
        runtimes.map((runtime) => `${role}-${peer}-${editionExchange}${runtime}`),
      ),
    ),
  );
}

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

/** The cells of every row of the first table in `lines`, header and separator first. */
function tableLines(lines) {
  return lines
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    );
}

/** The cells of the body rows of the first table in `lines`. */
function tableRows(lines) {
  return tableLines(lines).slice(2);
}

function verdict(match, offset) {
  const [linked, link, bare] = match.slice(offset, offset + 3);
  return { status: linked ?? bare, link };
}

/** The id parts a column header stands for, or `undefined` for an unknown one. */
function gridColumn(header) {
  const [peer, runtime] = header.split(", ").map((label) => label.replace(/ \S+$/, ""));
  const parts = { peer: PEERS.get(peer), runtime: RUNTIMES.get(runtime) };
  return parts.peer === undefined || parts.runtime === undefined ? undefined : parts;
}

/**
 * Each grid cell is `` `id` `` then its verdict, linked or not. Its row
 * labels and column header name the id it must carry; `positions` lists the
 * id of every cell under a known row and column.
 */
function gridEntries(lines) {
  const entries = [];
  const problems = [];
  const positions = [];
  const cell = new RegExp(String.raw`^\`([^\`]+)\` (?:${VERDICT})$`);
  const [header = [], , ...body] = tableLines(lines);
  // The first three columns label the row.
  const columns = header.slice(3).map((text) => {
    const parts = gridColumn(text);
    if (parts === undefined) problems.push(`unknown grid column: ${text}`);
    return parts;
  });
  for (const row of body) {
    const [edition, exchange, role] = [EDITIONS, EXCHANGES, ROLES].map((labels, index) =>
      labels.get(row[index]),
    );
    if ([edition, exchange, role].includes(undefined)) {
      problems.push(`unknown grid row: ${row.slice(0, 3).join(" | ")}`);
      continue;
    }
    row.slice(3).forEach((text, index) => {
      if (index >= columns.length) {
        problems.push(`grid cell outside every column: ${text}`);
        return;
      }
      if (columns[index] === undefined) return;
      const position = cellId({ edition, exchange, role, ...columns[index] });
      positions.push(position);
      const match = cell.exec(text);
      if (match === null) {
        problems.push(`unreadable grid cell: ${text}`);
        return;
      }
      if (match[1] !== position) problems.push(`cell ${match[1]} sits where ${position} belongs`);
      entries.push({ id: match[1], ...verdict(match, 2) });
    });
  }
  return { entries, problems, positions };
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
 * the summary does not hold may show `not-tested` with no link, and every
 * combination the summary defines must sit in its place.
 */
function mismatches(markdown, cells, table) {
  const grid = table === "grid";
  const lines = section(markdown, grid ? GRID_HEADING : CELLS_HEADING);
  if (lines === undefined) return [`no section ${grid ? GRID_HEADING : CELLS_HEADING}`];
  const { entries, problems, positions } = grid ? gridEntries(lines) : cellsEntries(lines);
  if (entries.length === 0) return [...problems, "no cell parsed"];
  const expected = new Map(cells.map((cell) => [cell.id, cell]));
  const seen = new Set();
  for (const { id, status, link } of entries) {
    if (seen.has(id)) problems.push(`duplicate cell ${id}`);
    seen.add(id);
    const recorded = expected.get(id);
    if (recorded === undefined) {
      // In the grid, its position already checks the id.
      const untested = grid && status === "not-tested" && link === undefined;
      if (!untested) problems.push(`extra cell ${id}: ${status}`);
      continue;
    }
    if (status !== recorded.status) {
      problems.push(`cell ${id}: ${status}, summary.json says ${recorded.status}`);
    }
    const evidence = `evidence/sdk/${recorded.evidence}`;
    if (link !== evidence) problems.push(`cell ${id}: links ${link}, expected ${evidence}`);
  }
  for (const id of expected.keys()) if (!seen.has(id)) problems.push(`missing cell ${id}`);
  if (grid) {
    const combinations = gridCombinations(cells);
    const placed = new Set(positions);
    for (const id of combinations) {
      if (!placed.has(id)) problems.push(`missing grid combination ${id}`);
    }
    for (const id of placed) {
      if (!combinations.includes(id)) problems.push(`unexpected grid combination ${id}`);
    }
  }
  return problems;
}

// Synthetic summary and tables for the failure modes.
const fake = [
  { id: "C-mh-16", status: "pass", evidence: "16-C-mh-16.json" },
  { id: "S-go-21", status: "unsupported-by-peer", evidence: "21-S-go-21.json" },
];
const good = [
  ["C-mh-16", "pass", "16-C-mh-16.json"],
  ["S-go-21", "unsupported-by-peer", "21-S-go-21.json"],
];
const gridCell = (id, status, evidence) =>
  evidence === undefined
    ? `\`${id}\` \`${status}\``
    : `\`${id}\` [\`${status}\`](evidence/sdk/${evidence})`;
const cellsRow = (id, status, evidence) =>
  `| \`${id}\` | [\`${status}\`](evidence/sdk/${evidence}) |`;

const label = (labels, part) => [...labels].find(([, value]) => value === part)[0];
const row = (edition, exchange, role) => ({ edition, exchange, role });
const column = (peer, runtime) => ({ peer, runtime });
// The combinations `fake` defines: two editions, both roles, two peers, Node.
const ROWS = [row("16", "", "C"), row("16", "", "S"), row("21", "", "C"), row("21", "", "S")];
const COLUMNS = [column("mh", ""), column("go", "")];

/**
 * A grid of `rows` by `columns`: a cell shows its entry, or `not-tested`
 * without one. `place` sets the text of the cell at an id's position;
 * `undefined` leaves the cell out of its row.
 */
function gridDocument({ entries = good, rows = ROWS, columns = COLUMNS, place = {} } = {}) {
  const linked = new Map(entries.map((entry) => [entry[0], gridCell(...entry)]));
  const text = (id) => (id in place ? place[id] : (linked.get(id) ?? gridCell(id, "not-tested")));
  const headers = columns.map(
    ({ peer, runtime }) => `${label(PEERS, peer)} 1.0, ${label(RUNTIMES, runtime)} 1.0`,
  );
  const body = rows.map((parts) => {
    const labels = [
      label(EDITIONS, parts.edition),
      label(EXCHANGES, parts.exchange),
      label(ROLES, parts.role),
    ];
    const cells = columns.map((columnParts) => text(cellId({ ...parts, ...columnParts })));
    return `| ${[...labels, ...cells.filter((cell) => cell !== undefined)].join(" | ")} |`;
  });
  return [
    "# Interoperability",
    "",
    GRID_HEADING,
    "",
    `| ${["Edition", "Exchange", "SDK role", ...headers].join(" | ")} |`,
    `| ${["---", "---", "---", ...headers.map(() => "---")].join(" | ")} |`,
    ...body,
    "",
    CELLS_HEADING,
    "",
    "Not this table.",
  ].join("\n");
}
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

const tables = {
  grid: (entries) => gridDocument({ entries }),
  cells: (entries) => cellsDocument(...entries.map((entry) => cellsRow(...entry))),
};

describe.each(["grid", "cells"])("the %s table", (table) => {
  const check = (entries) => mismatches(tables[table](entries), fake, table);

  test("matches a summary it shows exactly", () => {
    assert.deepEqual(check(good), []);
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

  test("fails on a wrong evidence link", () => {
    assert.deepEqual(check([["C-mh-16", "pass", "16-S-go-16.json"], good[1]]), [
      "cell C-mh-16: links evidence/sdk/16-S-go-16.json, expected evidence/sdk/16-C-mh-16.json",
    ]);
  });

  test("fails without its heading", () => {
    const heading = table === "grid" ? GRID_HEADING : CELLS_HEADING;
    const markdown = tables[table](good).replace(heading, "### Renamed");
    assert.deepEqual(mismatches(markdown, fake, table), [`no section ${heading}`]);
  });
});

describe("the cells table", () => {
  const check = (entries) => mismatches(tables.cells(entries), fake, "cells");

  test("fails on a missing cell", () => {
    assert.deepEqual(check(good.slice(0, 1)), ["missing cell S-go-21"]);
  });

  test("fails on a duplicate cell", () => {
    assert.deepEqual(check([...good, good[0]]), ["duplicate cell C-mh-16"]);
  });

  test("fails when no cell parses", () => {
    assert.deepEqual(check([]), ["no cell parsed"]);
  });
});

describe("the interop grid", () => {
  const check = (options, cells = fake) => mismatches(gridDocument(options), cells, "grid");
  const swap = (a, b, entries = good) => {
    const linked = new Map(entries.map((entry) => [entry[0], gridCell(...entry)]));
    const text = (id) => linked.get(id) ?? gridCell(id, "not-tested");
    return { entries, place: { [a]: text(b), [b]: text(a) } };
  };

  test("fails on a missing cell", () => {
    assert.deepEqual(check({ place: { "S-go-21": undefined } }), [
      "missing cell S-go-21",
      "missing grid combination S-go-21",
    ]);
  });

  test("fails on a duplicate cell", () => {
    assert.deepEqual(check({ rows: [...ROWS, ROWS[0]] }), [
      "duplicate cell C-mh-16",
      "duplicate cell C-go-16",
    ]);
  });

  test("fails when no cell parses", () => {
    assert.deepEqual(check({ rows: [] }), ["no cell parsed"]);
  });

  test("fails when a grid cell sits under another peer or runtime", () => {
    assert.deepEqual(check(swap("C-mh-16", "C-go-16")), [
      "cell C-go-16 sits where C-mh-16 belongs",
      "cell C-mh-16 sits where C-go-16 belongs",
    ]);
    const bun = ["C-mh-16-bun", "pass", "16-C-mh-16-bun.json"];
    const cells = [...fake, { id: bun[0], status: bun[1], evidence: bun[2] }];
    const columns = [...COLUMNS, column("mh", "-bun"), column("go", "-bun")];
    assert.deepEqual(check({ ...swap("C-mh-16", "C-mh-16-bun", [...good, bun]), columns }, cells), [
      "cell C-mh-16-bun sits where C-mh-16 belongs",
      "cell C-mh-16 sits where C-mh-16-bun belongs",
    ]);
  });

  test("fails when a grid cell sits in another row", () => {
    assert.deepEqual(check(swap("C-mh-16", "S-mh-16")), [
      "cell S-mh-16 sits where C-mh-16 belongs",
      "cell C-mh-16 sits where S-mh-16 belongs",
    ]);
    assert.deepEqual(check(swap("S-go-16", "S-go-21")), [
      "cell S-go-21 sits where S-go-16 belongs",
      "cell S-go-16 sits where S-go-21 belongs",
    ]);
  });

  test("fails when a grid combination is missing", () => {
    assert.deepEqual(check({ place: { "C-go-21": undefined } }), [
      "missing grid combination C-go-21",
    ]);
    assert.deepEqual(check({ rows: ROWS.filter((parts) => parts !== ROWS[1]) }), [
      "missing grid combination S-mh-16",
      "missing grid combination S-go-16",
    ]);
    assert.deepEqual(check({ columns: COLUMNS.slice(0, 1) }), [
      "missing cell S-go-21",
      "missing grid combination C-go-16",
      "missing grid combination S-go-16",
      "missing grid combination C-go-21",
      "missing grid combination S-go-21",
    ]);
  });

  test("fails on a grid combination summary.json does not define", () => {
    assert.deepEqual(check({ rows: [...ROWS, row("16", "-send", "C")] }), [
      "unexpected grid combination C-mh-16-send",
      "unexpected grid combination C-go-16-send",
    ]);
    assert.deepEqual(check({ columns: [...COLUMNS, column("go", "-bun")] }), [
      "unexpected grid combination C-go-16-bun",
      "unexpected grid combination S-go-16-bun",
      "unexpected grid combination C-go-21-bun",
      "unexpected grid combination S-go-21-bun",
    ]);
  });

  test("places a reconnect cell in a reconnect row of its edition", () => {
    const reconnect = ["S-go-16-reconnect", "pass", "16-S-go-16-reconnect.json"];
    const cells = [...fake, { id: reconnect[0], status: reconnect[1], evidence: reconnect[2] }];
    const entries = [...good, reconnect];
    const rows = [...ROWS, row("16", "-reconnect", "C"), row("16", "-reconnect", "S")];
    assert.ok(gridDocument({ entries, rows }).includes("| OCPP 1.6J | Reconnect | Station |"));
    assert.deepEqual(check({ entries, rows }, cells), []);
    assert.deepEqual(check({ entries }, cells), [
      "missing cell S-go-16-reconnect",
      "missing grid combination C-mh-16-reconnect",
      "missing grid combination C-go-16-reconnect",
      "missing grid combination S-mh-16-reconnect",
      "missing grid combination S-go-16-reconnect",
    ]);
  });

  test("fails on a row or column label it does not know", () => {
    const rowLabels = "| OCPP 1.6J | BootNotification, Reset | CSMS |";
    const unknownRow = gridDocument().replace(
      rowLabels,
      "| OCPP 9J | BootNotification, Reset | CSMS |",
    );
    assert.deepEqual(mismatches(unknownRow, fake, "grid"), [
      "unknown grid row: OCPP 9J | BootNotification, Reset | CSMS",
      "missing cell C-mh-16",
      "missing grid combination C-mh-16",
      "missing grid combination C-go-16",
    ]);
    const unknownColumn = gridDocument().replace("ocpp-go 1.0, Node 1.0", "ocpp-go 1.0");
    assert.deepEqual(mismatches(unknownColumn, fake, "grid"), [
      "unknown grid column: ocpp-go 1.0",
      "missing cell S-go-21",
      "missing grid combination C-go-16",
      "missing grid combination S-go-16",
      "missing grid combination C-go-21",
      "missing grid combination S-go-21",
    ]);
  });

  test("fails on a cell outside every column", () => {
    const last = "`C-go-16` `not-tested` |";
    const markdown = gridDocument().replace(last, `${last} \`C-mh-16-bun\` \`not-tested\` |`);
    assert.deepEqual(mismatches(markdown, fake, "grid"), [
      "grid cell outside every column: `C-mh-16-bun` `not-tested`",
    ]);
  });
});

describe("the not-tested cells of the grid", () => {
  test("are accepted without a link when the summary does not hold them", () => {
    assert.ok(gridDocument().includes(gridCell("C-go-16", "not-tested")));
    assert.deepEqual(mismatches(gridDocument(), fake, "grid"), []);
  });

  test("fail with a link", () => {
    const place = { "C-go-16": gridCell("C-go-16", "not-tested", "16-C-go-16.json") };
    assert.deepEqual(mismatches(gridDocument({ place }), fake, "grid"), [
      "extra cell C-go-16: not-tested",
    ]);
  });

  test("fail for a cell the summary holds", () => {
    const place = { "C-mh-16": gridCell("C-mh-16", "not-tested") };
    assert.deepEqual(mismatches(gridDocument({ place }), fake, "grid"), [
      "cell C-mh-16: not-tested, summary.json says pass",
      "cell C-mh-16: links undefined, expected evidence/sdk/16-C-mh-16.json",
    ]);
  });

  test("fail with an id outside the harness scheme", () => {
    const place = { "C-go-16": gridCell("C-xx-16", "not-tested") };
    assert.deepEqual(mismatches(gridDocument({ place }), fake, "grid"), [
      "cell C-xx-16 sits where C-go-16 belongs",
    ]);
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

  test("puts in its interop grid each combination summary.json defines, in its place, with its verdict", () => {
    assert.deepEqual(mismatches(readme, summary.cells, "grid"), []);
  });

  test("shows in its cells table the verdict summary.json records for each cell", () => {
    assert.deepEqual(mismatches(readme, summary.cells, "cells"), []);
  });
});
