// The preferences of a person are one JSON value that several parts of a page write at once: each write reads it again
// under a lock and changes only its own part. After dashboardPreferences.server.ts of Trigger.dev 4.9.10 (Apache-2.0, see NOTICE).
const MAX_FAVORITES = 50;
const CHOICES = { theme: ["system", "dark", "light", "black", "white"], systemLightTheme: ["light", "white"], systemDarkTheme: ["dark", "black"], chatOpenMode: ["floating", "rightPanel", "fullscreen"] };

const refuse = (message) => Object.assign(new Error(message), { code: "invalid_preference" });
const text = (value, most) => (typeof value === "string" && value.trim() && value.length <= most ? value : undefined);
const flag = (value) => (value === undefined || value === null ? undefined : value === true || ["true", "1", "on"].includes(value));
const full = (value) => (value && Object.keys(value).length > 0 ? value : undefined);
function json(said) {
  try {
    return JSON.parse(said);
  } catch {
    throw refuse("Invalid request data");
  }
}

function setting(prefs, asked) {
  // The account page names one end of the theme that follows the system.
  const change = { light: { systemLightTheme: asked.theme }, dark: { systemDarkTheme: asked.theme } }[asked.end] ?? asked;
  const next = { ...prefs };
  for (const [name, choices] of Object.entries(CHOICES)) {
    if (change[name] === undefined) continue;
    if (!choices.includes(change[name])) throw refuse(name === "chatOpenMode" ? "Invalid mode" : "Invalid theme");
    next[name] = change[name];
  }
  if (change.contrast !== undefined) {
    const contrast = Number(change.contrast);
    if (!Number.isInteger(contrast) || contrast < 0 || contrast > 100) throw refuse("Invalid contrast");
    next.contrast = contrast;
  }
  for (const name of ["iconContrast", "underlineLinks"]) if (change[name] !== undefined) next[name] = flag(change[name]);
  return next;
}

function favorites(menu, change) {
  const kept = menu.favorites ?? [];
  const id = text(change.id, 64);
  const label = text(change.label, 64)?.trim();
  if (!id) throw refuse("Invalid request data");
  if (change.intent === "remove") return { ...menu, favorites: kept.some((f) => f.id !== id) ? kept.filter((f) => f.id !== id) : undefined };
  if (!label) throw refuse("Invalid request data");
  if (change.intent === "rename") return { ...menu, favorites: kept.map((f) => (f.id === id ? { ...f, label } : f)) };
  const url = text(change.url, 2048);
  // An address of this app only: "//host" would leave it.
  if (change.intent !== "add" || !url?.startsWith("/") || url.startsWith("//")) throw refuse("Invalid request data");
  if (kept.some((f) => f.url === url) || kept.length >= MAX_FAVORITES) return menu;
  const icon = /^[a-z0-9-]{1,64}$/.test(change.icon ?? "") ? change.icon : undefined;
  return { ...menu, favorites: [{ id, url, label, icon }, ...kept] };
}

/** What the "Customize sidebar" window sends: null puts a part back as it was, an absent one stays. */
function customized(menu, said) {
  const next = { ...menu };
  if (said.sectionOrder !== undefined) next.sectionOrder = said.sectionOrder?.length ? said.sectionOrder : undefined;
  if (said.sectionItemOrder !== undefined) next.sectionItemOrder = full(said.sectionItemOrder);
  if (said.hiddenItems !== undefined) {
    // It speaks only for the items it showed: the others stay as they were.
    const known = said.knownItemIds && new Set(said.knownItemIds);
    const others = known ? Object.entries(menu.hiddenItems ?? {}).filter(([id]) => !known.has(id)) : [];
    next.hiddenItems = full({ ...Object.fromEntries(others), ...(said.hiddenItems ?? {}) });
  }
  if (said.favorites !== undefined || said.removedFavoriteIds !== undefined) {
    const kept = new Map((menu.favorites ?? []).filter((f) => !said.removedFavoriteIds?.includes(f.id)).map((f) => [f.id, f]));
    const arranged = (said.favorites ?? []).flatMap(({ id, label }) => {
      const found = kept.get(id);
      kept.delete(id);
      return found ? [{ ...found, label: label?.trim() || found.label }] : [];
    });
    const all = [...arranged, ...kept.values()];
    next.favorites = all.length ? all : undefined;
  }
  return next;
}

function sideMenu(menu, change) {
  if (change.customization) return customized(menu, json(change.customization));
  if (change.organizationId && change.listId && change.itemOrder) {
    const order = json(change.itemOrder);
    const organization = menu.organizations?.[change.organizationId];
    return { ...menu, organizations: { ...menu.organizations, [change.organizationId]: { orderedItems: { ...organization?.orderedItems, [change.listId]: order } } } };
  }
  const next = { ...menu };
  const width = Number(change.width);
  if (Number.isInteger(width) && width > 0) next.width = width;
  if (flag(change.isCollapsed) !== undefined) next.isCollapsed = flag(change.isCollapsed);
  if (text(change.sectionId, 64) && flag(change.sectionCollapsed) !== undefined) next.collapsedSections = { ...menu.collapsedSections, [change.sectionId]: flag(change.sectionCollapsed) };
  return next;
}

export default async function execute({ userId, part, change }, ctx) {
  const { rows } = await ctx.sql("SELECT preferences FROM dashboard_people WHERE user_id = $1 FOR UPDATE", [userId]);
  const prefs = rows[0]?.preferences ?? { version: "1", projects: {} };
  const menu = { isCollapsed: false, ...prefs.sideMenu };
  const next = part === "settings" ? setting(prefs, change) : { ...prefs, sideMenu: part === "favorites" ? favorites(menu, change) : sideMenu(menu, change) };
  await ctx.sql("INSERT INTO dashboard_people (user_id, preferences) VALUES ($1, $2::jsonb) ON CONFLICT (user_id) DO UPDATE SET preferences = excluded.preferences, updated_at = now()", [userId, JSON.stringify(next)]);
  return { success: true };
}
