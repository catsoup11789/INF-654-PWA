export const historySeeds = [
  ['001', 'Food', 'Should I order pizza or cook tonight?', 'Order the pizza.',
    'The heat death of the universe can wait. Apparently, dinner cannot.', '2026-10-18T09:41:00'],
  ['002', 'Spending', 'Do I really need another pair of shoes?', 'Close the tab.', '', '2026-10-18T08:12:00'],
  ['003', 'Study', 'Should I start my essay or watch one more episode?', 'Write the first sentence.', '', '2026-10-17T21:06:00'],
  ['004', 'Food', 'Noodles or the leftovers in my fridge?', 'Eat the noodles.', '', '2026-10-17T18:32:00'],
  ['005', 'The unknown', 'Should I go out tonight?', 'Stay in. The stars will cope.', '', '2026-10-17T14:09:00'],
].map(([sequence, category, question, answer, commentary, createdAt]) => ({
  id: `void-sample-${sequence}`, sequence, category, question, answer, commentary,
  createdAt: new Date(`${createdAt}Z`).toISOString(),
}));
