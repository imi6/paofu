type QuoteRow = { tier: string; quote: { unitText: string; amount: string } };

export function groupTierQuotes<T extends QuoteRow>(rows: readonly T[], tier: string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (row.tier !== tier) continue;
    const raw = row.quote.unitText.trim();
    // Only exact per-dollar aliases qualify for the USD calculator.
    const unit = /^(?:刀|USD|美元|美金|\$)$/i.test(raw) ? "USD" : raw;
    const group = groups.get(unit);
    if (group) group.push(row);
    else groups.set(unit, [row]);
  }
  return Array.from(groups, ([unit, offers]) => ({
    unit,
    offers: offers.sort((a, b) => Number(b.quote.amount) - Number(a.quote.amount)),
  }));
}
