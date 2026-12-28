// A bill that needs somebody's yes: add one on the page, see it ask in Requests, have Bo approve it there, and say
// what the bill's record says before and after. `args[0]` is the type of the app's record, `Bill` if not given.
export default async ({ frame, sleep, all, move, until, forge, app, args }) => {
  const record = args[0] ?? "Bill";
  const fields = frame.locator('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea');
  if (!(await fields.first().isVisible().catch(() => false))) await frame.getByRole("button", { name: /add|new|\+/i }).first().click();
  await fields.first().waitFor({ timeout: 5000 });
  for (let i = 0; i < await fields.count(); i++) {
    const field = fields.nth(i);
    if (!(await field.isVisible())) continue;
    await field.fill((await field.getAttribute("type")) === "number" || /amount|much|cost|price/i.test(`${await field.getAttribute("name")} ${await field.getAttribute("id")} ${await field.getAttribute("placeholder")}`) ? "240" : "Green Roofing");
  }
  await frame.locator('form button[type=submit], form button.primary, button.primary').filter({ visible: true }).first().click();
  await sleep(3000);
  const bill = (await all(app, record)).at(-1);
  const requests = `requests_${forge}`;
  let asked = (await all(requests, "Request")).filter((r) => r.fields.from_app === app);
  let pressed = false;
  if (asked.length === 0) {
    // some apps ask only when a person says so
    const ask = frame.getByRole("button", { name: /ask|approv|request/i }).first();
    if (await ask.isVisible().catch(() => false)) {
      pressed = true;
      await ask.click();
      await sleep(4000);
      asked = (await all(requests, "Request")).filter((r) => r.fields.from_app === app);
    }
  }
  const out = { pressed, bill: bill?.fields, asked: asked.map((r) => ({ id: r.id, kind: r.fields.kind, title: r.fields.title, about: r.fields.about, voters: r.fields.voters, status: r.fields.status })) };
  if (asked.length === 0 || !bill) return out;
  process.env.MOLTEN_AS = "p-bo";
  const answered = await move("Request", asked.at(-1).id, "answer", { choice: asked.at(-1).fields.choices[0] }, requests);
  delete process.env.MOLTEN_AS;
  out.answered = { http: answered.http, status: answered.fields?.status, why: answered.message };
  await sleep(4000);
  out.told = (await all(requests, "Request")).find((r) => r.id === asked.at(-1).id).fields;
  out.told = { told: out.told.told, trouble: out.told.trouble, outcome: out.told.outcome };
  out.after = (await all(app, record)).find((r) => r.id === bill.id).fields;
  out.page = (await frame.locator("body").innerText()).slice(0, 600);
  return out;
};
