// CSV dataset statistics — computed in code by the Data agent.
// Ported from the original Muse app (server/src/actions.ts): the Data agent
// never asks the model to invent numbers when a CSV is attached.

export function parseCsv(csv: string): { headers: string[]; rows: string[][] } {
  const lines = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return { headers: [], rows: [] };
  const splitLine = (line: string) => line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
  const headers = splitLine(lines[0] ?? "");
  const rows = lines.slice(1).map(splitLine);
  return { headers, rows };
}

export function computeDatasetStats(csv: string): Record<string, unknown> {
  const { headers, rows } = parseCsv(csv);
  const numericCols: { name: string; values: number[] }[] = [];
  headers.forEach((h, idx) => {
    const values: number[] = [];
    for (const row of rows) {
      const raw = row[idx];
      if (raw == null || raw === "") continue;
      const n = Number(raw.replace(/%$/, ""));
      if (Number.isFinite(n)) values.push(n);
    }
    if (rows.length > 0 && values.length >= rows.length * 0.8) {
      numericCols.push({ name: h, values });
    }
  });
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const subjectStats = numericCols.map((col) => {
    const sorted = [...col.values].sort((a, b) => a - b);
    const sum = col.values.reduce((a, b) => a + b, 0);
    const mean = col.values.length ? sum / col.values.length : 0;
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 0
        ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
        : (sorted[mid] ?? 0);
    const passCount = col.values.filter((v) => v >= 40).length;
    return {
      subject: col.name,
      mean: round1(mean),
      median: round1(median),
      min: sorted[0] ?? 0,
      max: sorted[sorted.length - 1] ?? 0,
      passRatePct: col.values.length > 0 ? Math.round((passCount / col.values.length) * 100) : 0,
    };
  });

  const markCols = numericCols.filter(
    (c) => c.values.every((v) => v >= 0 && v <= 100) && !/attendance/i.test(c.name),
  );
  let topper: { name: string; total: number } | null = null;
  const totals: number[] = [];
  const nameIdx = 0;
  rows.forEach((row) => {
    let total = 0;
    let counted = 0;
    markCols.forEach((col) => {
      const idx = headers.indexOf(col.name);
      const n = Number((row[idx] ?? "").replace(/%$/, ""));
      if (Number.isFinite(n)) {
        total += n;
        counted += 1;
      }
    });
    if (counted === markCols.length && markCols.length > 0) {
      totals.push(total);
      const name = row[nameIdx] ?? "Student";
      if (!topper || total > topper.total) topper = { name, total };
    }
  });
  const avgTotal =
    totals.length > 0 ? round1(totals.reduce((a, b) => a + b, 0) / totals.length) : null;

  const figures: { label: string; value: string; note: string }[] = [
    { label: "Students", value: String(rows.length), note: "Rows parsed from the attached dataset" },
    {
      label: "Numeric columns analysed",
      value: String(numericCols.length),
      note: numericCols.map((c) => c.name).join(", "),
    },
  ];
  if (topper) {
    const t = topper as { name: string; total: number };
    figures.push({
      label: "Highest total",
      value: `${t.name} — ${t.total}`,
      note: `Across ${markCols.length} subjects (0-100 scale)`,
    });
  }
  if (avgTotal != null) {
    figures.push({
      label: "Average total",
      value: String(avgTotal),
      note: `Mean of per-student totals across ${totals.length} students`,
    });
  }
  for (const s of subjectStats.slice(0, 6)) {
    figures.push({
      label: `${s.subject} average`,
      value: String(s.mean),
      note: `Median ${s.median}, range ${s.min}-${s.max}, pass rate ${s.passRatePct}% (pass mark 40)`,
    });
  }

  return {
    kind: "dataset",
    rowCount: rows.length,
    columns: headers,
    figures,
    tables: [
      {
        title: "Subject statistics (computed from the dataset)",
        columns: ["Subject", "Mean", "Median", "Min", "Max", "Pass %"],
        rows: subjectStats.map((s) => [
          s.subject,
          String(s.mean),
          String(s.median),
          String(s.min),
          String(s.max),
          `${s.passRatePct}%`,
        ]),
      },
    ],
    charts: [
      {
        title: "Average marks by subject",
        type: "bar",
        unit: "marks",
        data: subjectStats.map((s) => ({ label: s.subject, value: s.mean })),
      },
      {
        title: "Pass rate by subject",
        type: "bar",
        unit: "% of students at 40+",
        data: subjectStats.map((s) => ({ label: s.subject, value: s.passRatePct })),
      },
    ],
    notes: [
      `Parsed ${rows.length} rows and ${headers.length} columns directly from the attached CSV.`,
      "Pass mark assumed to be 40 where a pass rate is shown.",
    ],
  };
}
