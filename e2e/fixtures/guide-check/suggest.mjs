// drop in a suggestion that is plainly urgent, and say what the page and the records say afterwards
export default async ({ frame, sleep, all }) => {
  const before = (await all("quicksilver_system", "Run")).filter((r) => r.fields.thread === "quicksilver.decide").length;
  await frame.locator('textarea, input[type=text], input:not([type])').first().fill("The smoke alarm in the hallway is beeping and the gas smell is back. Someone must call the landlord today.");
  await frame.locator('button.primary, button[type=submit]').first().click();
  await sleep(12000);
  const runs = (await all("quicksilver_system", "Run")).filter((r) => r.fields.thread === "quicksilver.decide");
  return { decideRuns: runs.length - before, last: runs.sort((a, b) => a.fields.created - b.fields.created).at(-1)?.fields && { status: runs.at(-1).fields.status, app: runs.at(-1).fields.app, reply: runs.at(-1).fields.reply.slice(0, 300) } };
};
