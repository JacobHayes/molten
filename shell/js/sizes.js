// The sizes of a widget. The home screen is a grid, and a widget takes one cell of it (`small`), two beside each other
// (`medium`) or two by two (`large`): shell.css has the grid and how tall a row of it is. Its page says which of these it
// is made for (docs/building-apps.md, "A widget"), the steward notes that in the forge's record, and each person picks among them.

export const SIZES = ["small", "medium", "large"];
/** What a widget is made for that does not say. */
const UNSAID = ["medium"];

/** The sizes that a widget is made for, and the one it has for `who`. */
export function sizesFor(forge, who, app, page) {
  const offered = forge.fields.widgets?.[app]?.[page] ?? UNSAID;
  const picked = forge.fields.sizes?.[who]?.[`${app}/${page}`];
  return { offered: SIZES.filter((size) => offered.includes(size)), size: offered.includes(picked) ? picked : offered[0] };
}

/** One that is shown inside a page has the width of that page, so it is no small one unless it is made for nothing else. */
export const sizeInside = (forge, app, page) => {
  const { offered, size } = sizesFor(forge, null, app, page);
  return size === "small" ? offered[1] ?? size : size;
};
/** How tall the room of one is that is shown inside a page, in CSS pixels: about what it has under its title at home. */
export const heightInside = (size) => (size === "large" ? 364 : 156);
