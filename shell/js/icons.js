// The icons of the shell: one set, drawn alike on a grid of 16. Each is for something that has a usual sign. What has
// none keeps its word.

const DRAWN = {
  // Every list of forges, here and in the Molten app: client/ui/index.html.
  forges: "M8 1.500 14.500 4.800 8 8.100 1.500 4.800zM1.500 8 8 11.300 14.500 8M1.500 11.200 8 14.500l6.500-3.300",
  search: "M10.5 10.5 14 14M12 7A5 5 0 1 1 2 7a5 5 0 0 1 10 0z",
  home: "M2 7.500 8 2.500l6 5M3.500 6.500v7h9v-7M6.500 13.500V9.500h3v4",
  inbox: "M2 9.500 4 3h8l2 6.500V13H2zM2 9.500h3.500L6.500 11h3l1-1.500H14",
  feedback: "M2 2.500h12V11H7.500L4 14v-3H2z",
  close: "M4 4l8 8M12 4l-8 8",
};

/** An icon by its name. What it means is for the button around it to say, in `aria-label` and `title`. */
export function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": "true", class: "icon", "data-icon": name })) svg.setAttribute(key, value);
  const path = document.createElementNS(NS, "path");
  for (const [key, value] of Object.entries({ d: DRAWN[name], fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(key, value);
  svg.append(path);
  return svg;
}
