// A recipe with a picture: fill what the form asks, attach a small picture where the page takes one (in the form,
// or once the recipe is there and opened), and say which pictures the page then shows and what the record keeps.
// A picture that came back has a width. `args[0]` is the type of the app's record, `Recipe` if not given.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mM4UaFBEmIY1TCqYfhqAAADaGgQ4a3ZQQAAAABJRU5ErkJggg==", "base64");
export default async ({ frame, sleep, all, app, args }) => {
  const fields = frame.locator('input:not([type=file]):not([type=hidden]):not([type=checkbox]), textarea');
  const file = frame.locator('input[type=file]');
  const attach = async () => { await file.first().setInputFiles({ name: "dish.png", mimeType: "image/png", buffer: png }); await sleep(500); };
  const press = (name) => frame.getByRole("button", { name }).filter({ visible: true }).first().click({ timeout: 3000 }).then(() => true, () => false);
  // The form may be behind a button.
  if (!(await fields.first().isVisible().catch(() => false))) await press(/add|new|\+/i) || await frame.locator("summary").first().click({ timeout: 3000 }).catch(() => {});
  await fields.first().waitFor({ timeout: 5000 });
  for (let i = 0; i < await fields.count(); i++) if (await fields.nth(i).isVisible()) await fields.nth(i).fill(i === 0 ? "Pancakes" : "flour, eggs, milk");
  const inForm = await file.count() > 0;
  if (inForm) await attach();
  await frame.locator('form button[type=submit], form button.primary, button.primary').filter({ visible: true }).last().click();
  await sleep(3000);
  if (!inForm) {
    // The picture is added to a recipe that is there: open it if the page wants that, attach, and press what sends it.
    if (await file.count() === 0) await frame.getByText("Pancakes").first().click();
    await file.first().waitFor({ state: "attached", timeout: 5000 });
    await attach();
    await press(/upload|save|photo|picture/i);
    await sleep(3000);
  }
  const said = await frame.locator("body").innerText();
  return {
    listed: /pancakes/i.test(said),
    record: (await all(app, args[0] ?? "Recipe")).map((r) => r.fields),
    pictures: await frame.locator("img").evaluateAll((all) => all.map((i) => ({ src: i.src.slice(0, 12), width: i.naturalWidth, shown: i.offsetWidth > 0 }))),
  };
};
