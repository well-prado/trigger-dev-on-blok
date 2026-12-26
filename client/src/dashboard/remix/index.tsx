// The few APIs of Remix the pages call, answered by Inertia. A page's route modules nest in <Outlet/>, each reads its own
// prop, and a navigation asks the server only for the props its routes say changed.
import { router, usePage } from "@inertiajs/react";
import {
  createContext,
  forwardRef,
  use,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type ComponentType,
  type FormHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { SHAPES, type Shape } from "~/data.gen";
import { matchPath, pageOf } from "./paths";

// ---- What a page is made of.
export type Path = { pathname: string; search: string; hash: string };
export type To = string | Partial<Path>;
export type Location = Path & { state: any; key: string };
type Params = Record<string, string | undefined>;
export type UIMatch<D = unknown> = { id: string; pathname: string; params: Params; data: D; handle: any; meta?: MetaDescriptor[] };
export type MetaDescriptor = { title?: string; name?: string; content?: string };
export type UseDataFunctionReturn<T> = T;
export type RemixSerializedType<T> = T;
export const deserializeRemix = <T,>(data: T) => data;
/** Data as a plain JSON answer brings it: with texts where the server had dates. */
export type SerializeFrom<T> = T extends Date ? string : T extends (infer U)[] ? SerializeFrom<U>[] : T extends object ? { [K in keyof T]: SerializeFrom<T[K]> } : T;
export type ShouldRevalidateFunctionArgs = {
  currentUrl: URL;
  currentParams: Params;
  nextUrl: URL;
  nextParams: Params;
  formMethod?: string;
  formAction?: string;
  formData?: FormData;
  defaultShouldRevalidate: boolean;
};
export type RelativeRoutingType = "route" | "path";
export type ShouldRevalidateFunction = (args: ShouldRevalidateFunctionArgs) => boolean;
export type MetaFunction = (args: { data: any; params: Params; matches: UIMatch[] }) => string | MetaDescriptor[];

export type RouteModule = {
  id: string;
  key: string;
  /** Its own part of the page's path. */
  path: string;
  component: ComponentType;
  meta?: MetaFunction;
  shouldRevalidate?: ShouldRevalidateFunction;
};
export type PageDefinition = { path: string; routes: RouteModule[] };

/** The page on screen, for code outside of a component. Set by the page itself. */
export const current: { page: PageDefinition | null; props: Record<string, any>; url: string; version: string } = { page: null, props: {}, url: "/", version: "" };

export const PageContext = createContext<PageDefinition | null>(null);
export const RouteContext = createContext<{ index: number; outlet: ReactNode }>({ index: -1, outlet: null });

const OutletContext = createContext<unknown>(undefined);
export function Outlet({ context }: { context?: unknown }) {
  return <OutletContext.Provider value={context}>{useContext(RouteContext).outlet}</OutletContext.Provider>;
}
export function useOutletContext<T = unknown>(): T {
  return useContext(OutletContext) as T;
}

// ---- Data.
const revived = new WeakMap<object, any>();
const revivedJson = new WeakMap<object, any>();
/** The data of a route as its loader gave it: dates as dates, and `undefined` where JSON has null. The same object gives the same answer, as React wants. */
export function revive(key: string, data: any, dates = true) {
  const shape = SHAPES[key];
  if (!shape || data === null || typeof data !== "object") return data;
  const cache = dates ? revived : revivedJson;
  if (!cache.has(data)) cache.set(data, unlimited(key, reviveBy(data, shape, dates)));
  return cache.get(data);
}
/** JSON has no Infinity, which is how the original says that dashboards have no limit. */
const unlimited = (key: string, data: any) => (key === "organization" ? { ...data, dashboardLimits: { ...data.dashboardLimits, limit: Infinity }, widgetLimitPerDashboard: Infinity } : data);
function reviveBy(value: any, shape: Shape, dates: boolean): any {
  const marks = (shape[""] as string | undefined) ?? "";
  if (value === null || value === undefined) return marks.includes("u") ? undefined : value;
  if (typeof value !== "object") return dates && marks.includes("d") && (typeof value === "string" || typeof value === "number") ? new Date(value) : value;
  const every = shape["*"] as Shape | undefined;
  if (Array.isArray(value)) return every ? value.map((v) => reviveBy(v, every, dates)) : value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => {
    const inside = (shape[k] as Shape | undefined) ?? every;
    return [k, inside ? reviveBy(v, inside, dates) : v];
  }));
}

function useProps() {
  return usePage().props as Record<string, any>;
}
/** What the server told once, next to a redirect. */
export const useFlash = () => (usePage().flash ?? {}) as Record<string, any>;

export function useTypedLoaderData<T>(key: string): T {
  const data = revive(key, useProps()[key]);
  // The message of what was just done comes once, next to the redirect that brought here.
  const { toast: said, success, error } = useFlash();
  const text = success ?? error;
  const toast = useMemo(() => said ?? (typeof text === "string" ? { message: text, type: success ? "success" : "error", options: { ephemeral: true } } : undefined), [said, text, success]);
  return useMemo(() => (key === "root" && data ? { ...data, toastMessage: toast } : data), [key, data, toast]) as T;
}
export function useLoaderData<T>(key: string): SerializeFrom<T> {
  return revive(key, useProps()[key], false);
}
export function useTypedRouteLoaderData<T>(...args: [key: string, id: string] | [id: string]): T | undefined {
  const page = useContext(PageContext);
  const id = args.length === 2 ? args[1] : args[0];
  const key = args.length === 2 ? args[0] : id === "root" ? "root" : page?.routes.find((r) => r.id === id)?.key;
  const props = useProps();
  return key && key in props ? (revive(key, props[key]) as T) : undefined;
}
export const useRouteLoaderData = useTypedRouteLoaderData;

/** What the last form of the page was refused for, as Conform reads it. */
export function useActionData<T = any>(_key?: string): T | undefined {
  const { errors } = useProps();
  const flash = useFlash();
  const last = useSyncExternalStore(answered.subscribe, answered.get);
  const { pathname } = useLocation();
  return useMemo(() => ((last?.at === pathname ? last.data : undefined) ?? flash.data ?? asSubmission(errors)) as T | undefined, [errors, flash.data, last, pathname]);
}
export const useTypedActionData = useActionData;
/** The fields of the last form: Conform empties a form that was refused without them. */
let lastSent: Record<string, any> = {};
export function asSubmission(errors: Record<string, string | string[]> | undefined) {
  if (!errors || Object.keys(errors).length === 0) return undefined;
  return { status: "error" as const, initialValue: lastSent, error: Object.fromEntries(Object.entries(errors).map(([field, m]) => [field === "form" ? "" : field, Array.isArray(m) ? m : [m]])) };
}

export function useMatches(): UIMatch<any>[] {
  const page = useContext(PageContext);
  const props = useProps();
  const params = useParams();
  return useMemo(
    () => [
      { id: "root", pathname: "/", params, data: revive("root", props.root), handle: undefined },
      ...(page?.routes ?? []).map((r) => ({ id: r.id, pathname: fill(r.path, params), params, data: revive(r.key, props[r.key]), handle: undefined })),
    ],
    [page, props, params],
  );
}

/** A deferred value: until it is here, the Suspense around it shows its fallback. */
const never = new Promise<never>(() => {});
export function Await<T>({ resolve, children }: { resolve: T | Promise<T>; children: ReactNode | ((value: Awaited<T>) => ReactNode); errorElement?: ReactNode }) {
  if (resolve === undefined) throw never;
  // Values come with the page, but a component may wait for several of them at once.
  const value = resolve instanceof Promise ? use(resolve) : resolve;
  return <>{typeof children === "function" ? children(value as Awaited<T>) : children}</>;
}
export const TypedAwait = Await;

// ---- Where we are.
const states = new Map<string, unknown>();
function parse(url: string): Path {
  const u = new URL(url, window.location.origin);
  return { pathname: u.pathname, search: u.search, hash: u.hash };
}
export function useLocation(): Location {
  const { url } = usePage();
  const hash = useSyncExternalStore(onHash, () => window.location.hash);
  return useMemo(() => {
    const path = parse(url);
    return { ...path, hash, state: states.get(path.pathname + path.search) ?? null, key: url };
  }, [url, hash]);
}
function onHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}
const fill = (path: string, params: Params) => path.replace(/:(\w+)\??/g, (_, name) => encodeURIComponent(params[name] ?? "")).replace(/\/+$/, "") || "/";
export function useParams<_T = Params>(): Params {
  const page = useContext(PageContext);
  const { pathname } = useLocation();
  return useMemo(() => (page && matchPath(page.path, pathname)) || {}, [page, pathname]);
}
export const useInRouterContext = () => true;
export const useHydrated = () => true;
export function ClientOnly({ children }: { children: () => ReactNode; fallback?: ReactNode }) {
  return <>{children()}</>;
}

/** `..` goes up one route, as in Remix, not one part of the path. */
function useResolver() {
  const page = useContext(PageContext);
  const { index } = useContext(RouteContext);
  const params = useParams();
  const { pathname, search } = useLocation();
  return useCallback(
    (to: To, relative?: string): Path => {
      const text = typeof to === "string" ? to : `${to.pathname ?? ""}${to.search ?? ""}${to.hash ?? ""}`;
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(text)) return parse(text);
      const [, path = "", rest = ""] = text.match(/^([^?#]*)(.*)$/) ?? [];
      if (path === "") return parse(`${pathname}${rest.startsWith("?") || typeof to !== "string" ? "" : search}${rest}`);
      if (path.startsWith("/")) return parse(path + rest);
      let at = index;
      let base = relative === "path" || !page ? pathname : at >= 0 ? fill(page.routes[at]!.path, params) : "/";
      const parts = path.split("/").filter((p) => p !== ".");
      while (parts[0] === "..") {
        parts.shift();
        if (relative === "path" || !page) base = base.replace(/\/[^/]*$/, "") || "/";
        else {
          at -= 1;
          // Routes that add no path of their own are not a step up.
          while (at > 0 && fill(page.routes[at]!.path, params) === base) at -= 1;
          base = at >= 0 ? fill(page.routes[at]!.path, params) : "/";
        }
      }
      return parse(`${[base.replace(/\/$/, ""), ...parts].join("/") || "/"}${rest}`);
    },
    [page, index, params, pathname, search],
  );
}
export function useResolvedPath(to: To, options?: { relative?: string }): Path {
  const resolve = useResolver();
  return useMemo(() => resolve(to, options?.relative), [resolve, to, options?.relative]);
}
export const useHref = (to: To, options?: { relative?: string }) => {
  const p = useResolvedPath(to, options);
  return p.pathname + p.search + p.hash;
};

// ---- Going somewhere else.
export type Navigation = {
  state: "idle" | "loading" | "submitting";
  location?: Location;
  formMethod?: string;
  formAction?: string;
  formData?: FormData;
};
const IDLE: Navigation = { state: "idle" };
function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      for (const l of [...listeners]) l();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}
const navigation = store<Navigation>(IDLE);
const revalidation = store<"idle" | "loading">("idle");
export const useNavigation = () => useSyncExternalStore(navigation.subscribe, navigation.get);

type Submission = { method: string; action: string; formData?: FormData };
/** The props a move or a write makes old, or null when the next URL is another page. */
function staleProps(next: URL, submission?: Submission): string[] | null {
  const { page } = current;
  const here = new URL(window.location.href);
  if (!page || pageOf(next.pathname) !== page.path) return null;
  const currentParams = matchPath(page.path, here.pathname) ?? {};
  const nextParams = matchPath(page.path, next.pathname) ?? {};
  const routes = page.routes
    .filter((r) => r.key in current.props)
    .filter(
      (r) =>
        !r.shouldRevalidate ||
        r.shouldRevalidate({
          currentUrl: here,
          currentParams,
          nextUrl: next,
          nextParams,
          formMethod: submission?.method.toUpperCase(),
          formAction: submission?.action,
          formData: submission?.formData,
          defaultShouldRevalidate: true,
        }),
    )
    .map((r) => r.key);
  // Who is signed in, with their preferences: a write may change them, a move inside a page does not.
  return submission && submission.action !== "/resources/environment" ? ["root", ...routes] : routes;
}

type NavigateOptions = { replace?: boolean; state?: any; preventScrollReset?: boolean; relative?: string };
export function visit(path: Path, options: NavigateOptions = {}) {
  const url = new URL(path.pathname + path.search + path.hash, window.location.origin);
  states.set(url.pathname + url.search, options.state ?? null);
  const only = staleProps(url);
  if (only?.length === 0) {
    // Nothing the server has to say: only the address changes.
    const go = options.replace ? router.replace.bind(router) : router.push.bind(router);
    go({ url: url.pathname + url.search + url.hash, preserveState: true, preserveScroll: true });
    return;
  }
  const mine: Navigation = { state: "loading", location: { ...path, state: options.state ?? null, key: url.href } };
  navigation.set(mine);
  router.visit(url, {
    replace: options.replace,
    preserveState: true,
    preserveScroll: only !== null || options.preventScrollReset === true,
    ...(only ? { only } : {}),
    onFinish: () => navigation.get() === mine && navigation.set(IDLE),
  });
}

export type NavigateFunction = { (to: To, options?: NavigateOptions): void; (delta: number): void };
export function useNavigate(): NavigateFunction {
  const resolve = useResolver();
  const latest = useRef(resolve);
  latest.current = resolve;
  return useCallback((to: To | number, options?: NavigateOptions) => {
    if (typeof to === "number") return window.history.go(to);
    const text = typeof to === "string" ? to : "";
    if (/^https?:/.test(text) && new URL(text).origin !== window.location.origin) return window.location.assign(text);
    visit(latest.current(to, options?.relative), options);
  }, []) as NavigateFunction;
}

type SearchInit = string | URLSearchParams | Record<string, string | string[]> | [string, string][];
function asSearch(init: SearchInit) {
  if (typeof init === "string" || init instanceof URLSearchParams || Array.isArray(init)) return new URLSearchParams(init);
  return new URLSearchParams(Object.entries(init).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]])));
}
export function useSearchParams(): [URLSearchParams, (next: SearchInit | ((now: URLSearchParams) => SearchInit), options?: NavigateOptions) => void] {
  const { search } = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const set = useCallback(
    (next: SearchInit | ((now: URLSearchParams) => SearchInit), options?: NavigateOptions) =>
      navigate(`?${asSearch(typeof next === "function" ? next(new URLSearchParams(window.location.search)) : next)}`, options),
    [navigate],
  );
  return [params, set];
}

/** Asks again for what the page shows. */
export function revalidate(submission?: Submission): Promise<void> {
  const only = staleProps(new URL(window.location.href), submission) ?? [];
  if (only.length === 0) return Promise.resolve();
  revalidation.set("loading");
  return new Promise((done) =>
    router.reload({
      only,
      onFinish: () => {
        revalidation.set("idle");
        done();
      },
    }),
  );
}
export function useRevalidator() {
  const state = useSyncExternalStore(revalidation.subscribe, revalidation.get);
  return useMemo(() => ({ state, revalidate: () => revalidate() }), [state]);
}

export type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  to: To;
  replace?: boolean;
  state?: any;
  relative?: string;
  reloadDocument?: boolean;
  preventScrollReset?: boolean;
  prefetch?: "none" | "intent" | "render" | "viewport";
};
export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { to, replace, state, relative, reloadDocument, preventScrollReset, prefetch: _prefetch, onClick, target, ...rest },
  ref,
) {
  const outside = typeof to === "string" && /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(to);
  const path = useResolvedPath(outside ? "" : to, { relative });
  const href = outside ? (to as string) : path.pathname + path.search + path.hash;
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || outside || reloadDocument || event.button !== 0 || (target && target !== "_self")) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    visit(path, { replace: replace ?? href === window.location.pathname + window.location.search + window.location.hash, state, preventScrollReset });
  };
  return <a {...rest} ref={ref} href={href} target={target} onClick={click} />;
});
type NavState = { isActive: boolean; isPending: boolean };
export const NavLink = forwardRef<
  HTMLAnchorElement,
  Omit<LinkProps, "className" | "children"> & { end?: boolean; className?: string | ((s: NavState) => string | undefined); children?: ReactNode | ((s: NavState) => ReactNode) }
>(function NavLink({ end, className, children, ...rest }, ref) {
  const { pathname } = useResolvedPath(rest.to, rest);
  const here = useLocation().pathname;
  const next = useNavigation().location?.pathname;
  const under = (at?: string) => at !== undefined && (at === pathname || (!end && at.startsWith(`${pathname}/`)));
  const state = { isActive: under(here), isPending: under(next) };
  return (
    <Link {...rest} ref={ref} aria-current={state.isActive ? "page" : undefined} className={typeof className === "function" ? className(state) : className}>
      {typeof children === "function" ? children(state) : children}
    </Link>
  );
});

// ---- Forms.
type SubmitTarget = HTMLFormElement | HTMLButtonElement | HTMLInputElement | FormData | URLSearchParams | Record<string, any> | null;
type SubmitOptions = { method?: string; action?: string; encType?: string; replace?: boolean; navigate?: boolean; preventScrollReset?: boolean };
type Write = { method: string; action: string | null; body: Record<string, any>; formData: FormData };

/** A form's fields as the object their names draw: `variables[0].key`, and a name sent twice is a list. */
export function fieldsOf(data: Iterable<[string, any]>): Record<string, any> {
  const root: Record<string, any> = {};
  for (const [name, value] of data) {
    const parts = name.replace(/\[(\d*)\]/g, ".$1").split(".");
    if (parts.some((p) => p === "__proto__" || p === "constructor" || p === "prototype")) continue;
    let at: any = root;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) {
        if (Array.isArray(at) && part === "") at.push(value);
        else at[part] = part in at ? [at[part], value].flat() : value;
      } else at = at[part] ??= /^\d*$/.test(parts[i + 1]!) ? [] : {};
    });
  }
  return root;
}
function read(target: SubmitTarget, options: SubmitOptions, submitter?: HTMLElement | null): Write {
  let form: HTMLFormElement | null = null;
  let button = submitter as HTMLButtonElement | null | undefined;
  if (target instanceof HTMLFormElement) form = target;
  else if (target instanceof HTMLButtonElement || target instanceof HTMLInputElement) {
    form = target.form;
    button = target as HTMLButtonElement;
  }
  const method = (options.method ?? button?.getAttribute("formmethod") ?? form?.getAttribute("method") ?? "get").toLowerCase();
  const action = options.action ?? button?.getAttribute("formaction") ?? form?.getAttribute("action") ?? null;
  let formData = new FormData();
  let body: Record<string, any> | undefined;
  if (form) {
    formData = new FormData(form, button?.form === form && button?.type !== "button" ? button : undefined);
  } else if (target instanceof FormData) formData = target;
  else if (target instanceof URLSearchParams) for (const [k, v] of target) formData.append(k, v);
  else if (target) {
    if (/json/.test(options.encType ?? "")) body = target as Record<string, any>;
    for (const [k, v] of Object.entries(target)) if (v !== undefined) formData.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  return { method, action, body: body ?? fieldsOf(formData as unknown as Iterable<[string, any]>), formData };
}

function send(write: Write, action: Path, options: SubmitOptions = {}) {
  if (write.method === "get") {
    visit({ ...action, search: `?${new URLSearchParams([...write.formData].map(([k, v]) => [k, String(v)]))}` }, options);
    return;
  }
  lastSent = write.body;
  const url = action.pathname + action.search;
  const mine: Navigation = { state: "submitting", location: { ...action, state: null, key: url }, formMethod: write.method.toUpperCase(), formAction: action.pathname, formData: write.formData };
  navigation.set(mine);
  // Signing in and Slack answer as Inertia does, with a redirect.
  if (!/^\/(login|logout)|\/alerts\/new$/.test(action.pathname)) {
    void sendAsJson(write, url, mine, options);
    return;
  }
  router.visit(url, {
    method: write.method as "post",
    data: write.body,
    replace: options.replace,
    preserveState: true,
    preserveScroll: options.preventScrollReset ?? "errors",
    onFinish: () => navigation.get() === mine && navigation.set(IDLE),
  });
}
/** What the last form of this address was answered. */
const answered = store<{ at: string; data: unknown } | null>(null);
/** The screens' own actions answer in JSON what to say, where to go next, and what they refuse by field. */
async function sendAsJson(write: Write, url: string, mine: Navigation, options: SubmitOptions) {
  const at = window.location.pathname;
  answered.set(null);
  try {
    const { ok, answer } = await post(url, write);
    if (ok) {
      if (answer?.toast) say(answer.toast);
      // The CLI and an agent wait for their answer outside of the app: on this machine, or at an address of their own (cursor://).
      if (/^(?!javascript:|data:)[a-z][a-z0-9+.-]*:/i.test(answer?.redirectTo ?? "")) return window.location.assign(answer!.redirectTo!);
      if (answer?.redirectTo) return visit(parse(answer.redirectTo), { replace: options.replace });
      answered.set({ at, data: answer });
      await revalidate({ method: write.method, action: url.split("?")[0]!, formData: write.formData });
    } else {
      const refused = refusal(answer, write);
      answered.set({ at, data: refused });
      if (typeof refused.error === "object" && "" in refused.error) say({ message: refused.message, type: "error" });
    }
  } catch {
    say({ message: "The server did not answer. Try again.", type: "error" });
  } finally {
    if (navigation.get() === mine) navigation.set(IDLE);
  }
}
type Answer = { toast?: Toast; redirectTo?: string; problem?: any } | undefined;
async function post(url: string, write: Write, signal?: AbortSignal): Promise<{ ok: boolean; answer: Answer }> {
  const res = await fetch(url, {
    method: write.method.toUpperCase(),
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(write.body),
    signal,
  });
  if (res.status === 401) window.location.assign(`/login?redirectTo=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  const answer = res.headers.get("content-type")?.includes("json") ? ((await res.json()) as Answer) : undefined;
  // An organization asks for a code before this action: the person gives it and comes back to the page they were on.
  const refused = answer as { error?: string; message?: string } | undefined;
  if (res.status === 403 && refused?.error === "mfa_needed") {
    const first = new URL(refused.message!, window.location.origin);
    if (first.searchParams.has("redirectTo")) first.searchParams.set("redirectTo", window.location.pathname + window.location.search);
    return { ok: true, answer: { redirectTo: first.pathname + first.search } };
  }
  // A step that finds the field an error belongs to says it in the answer: a `fail` has no place for it in JSON.
  return answer?.problem ? { ok: false, answer: answer.problem } : { ok: res.ok, answer };
}
type Toast = { message: string; type?: "success" | "error"; options?: { ephemeral?: boolean } };
const say = (toast: Toast) => router.flash("toast", { type: "success", ...toast, options: { ephemeral: true, ...toast.options } });

export type SubmitFunction = (target: SubmitTarget, options?: SubmitOptions) => void;
export function useSubmit(): SubmitFunction {
  const resolve = useResolver();
  const latest = useRef(resolve);
  latest.current = resolve;
  return useCallback((target, options = {}) => {
    const write = read(target, options);
    send(write, latest.current(write.action ?? ""), options);
  }, []);
}

export type FormProps = Omit<FormHTMLAttributes<HTMLFormElement>, "action"> & { action?: string; replace?: boolean; reloadDocument?: boolean; preventScrollReset?: boolean; navigate?: boolean; fetcherKey?: string };
function useFormSubmit(props: FormProps, go: (write: Write, action: Path) => void) {
  const resolve = useResolver();
  return (event: React.SubmitEvent<HTMLFormElement>) => {
    props.onSubmit?.(event);
    if (event.defaultPrevented || props.reloadDocument) return;
    event.preventDefault();
    const submitter = (event.nativeEvent as unknown as SubmitEvent).submitter;
    const write = read(event.currentTarget, { method: submitter?.getAttribute("formmethod") ?? props.method, action: submitter?.getAttribute("formaction") ?? props.action }, submitter);
    go(write, resolve(write.action ?? ""));
  };
}
export const Form = forwardRef<HTMLFormElement, FormProps>(function Form(props, ref) {
  const onSubmit = useFormSubmit(props, (write, action) => send(write, action, props));
  const { replace: _r, reloadDocument: _d, preventScrollReset: _p, navigate: _n, fetcherKey: _k, ...rest } = props;
  return <form {...rest} ref={ref} onSubmit={onSubmit} />;
});

// ---- Asking for something without leaving the page.
type FetcherState<T> = { state: "idle" | "loading" | "submitting"; data: T | undefined; formData?: FormData; formAction?: string; formMethod?: string; json?: any };
export type FetcherWithComponents<T> = FetcherState<T> & {
  key: string;
  load(href: string): void;
  submit: SubmitFunction;
  Form: ComponentType<FormProps & { ref?: any }>;
};
type Fetcher = { key: string; route?: string; state: ReturnType<typeof store<FetcherState<any>>>; abort?: AbortController; users: number };
const fetchers = new Map<string, Fetcher>();
const active = store<Fetcher[]>([]);
let made = 0;

async function get(url: string, signal: AbortSignal, route?: string): Promise<{ ok: boolean; answer: Answer }> {
  // The data of a page rather than of a resource: its prop, asked for as Inertia asks for a page.
  const page = route && !url.startsWith("/resources/") ? { "x-inertia": "true", "x-inertia-version": current.version } : undefined;
  const res = await fetch(url, { headers: { accept: "application/json", ...page }, signal });
  const answer: any = res.headers.get("content-type")?.includes("json") ? await res.json() : undefined;
  return { ok: res.ok, answer: page ? answer?.props?.[route!] : answer };
}

async function ask(fetcher: Fetcher, url: string, write?: Write) {
  fetcher.abort?.abort();
  const abort = (fetcher.abort = new AbortController());
  const before = fetcher.state.get().data;
  const sent = write && { formData: write.formData, formAction: url.split("?")[0], formMethod: write.method.toUpperCase(), json: write.body };
  fetcher.state.set({ state: write ? "submitting" : "loading", data: before, ...sent });
  const settle = (data: unknown) => fetcher.abort === abort && fetcher.state.set({ state: "idle", data });
  try {
    const { ok, answer } = write ? await post(url, write, abort.signal) : await get(url, abort.signal, fetcher.route);
    if (abort.signal.aborted) return;
    if (!ok) return settle(write ? refusal(answer, write) : before);
    const data = fetcher.route ? revive(fetcher.route, answer) : answer;
    if (!write) return settle(data);
    if (answer?.toast) say(answer.toast);
    if (answer?.redirectTo) {
      visit(parse(answer.redirectTo));
      return settle(data);
    }
    if (fetcher.abort === abort) fetcher.state.set({ state: "loading", data, ...sent });
    await revalidate({ method: write.method, action: url.split("?")[0]!, formData: write.formData });
    settle(data);
  } catch (error) {
    if (!abort.signal.aborted) settle(write ? refusal({ message: "The server did not answer. Try again." }, write) : before);
  }
}
/** What a refused write leaves for the form to show: BLOK's error, by field, as Conform reads it. */
function refusal(answer: any, { body }: Write) {
  // Some routes answer a refusal with everything their page reads, and why in `error`: it needs no form.
  if (typeof answer?.error === "string" && answer.message === undefined) return answer;
  const message = answer?.message ?? answer?.error?.message ?? (typeof answer?.error === "string" ? answer.error : "Something went wrong");
  const fields = answer?.fields ?? answer?.error?.fields;
  const byField = Array.isArray(fields)
    ? Object.fromEntries(fields.map((f: any) => [f.field ?? f.path ?? "", [f.message]]))
    : fields && typeof fields === "object"
      ? Object.fromEntries(Object.entries(fields).map(([k, m]) => [k, Array.isArray(m) ? m : [String(m)]]))
      : { "": [message] };
  return { ...(answer?.formAction && { formAction: answer.formAction }), status: "error", initialValue: body, success: false, error: byField, errors: byField, message };
}

export function useTypedFetcher<T = any>(...args: [route?: string, options?: { key?: string }] | [options?: { key?: string }]): FetcherWithComponents<T> {
  const route = typeof args[0] === "string" ? args[0] : undefined;
  const options = (typeof args[0] === "string" ? args[1] : args[0]) as { key?: string } | undefined;
  const [own] = useState(() => `fetcher-${(made += 1)}`);
  const key = options?.key ?? own;
  let fetcher = fetchers.get(key);
  if (!fetcher) fetchers.set(key, (fetcher = { key, route, state: store<FetcherState<any>>({ state: "idle", data: undefined }), users: 0 }));
  const mine = fetcher;
  mine.route ??= route;
  useEffect(() => {
    fetchers.set(key, mine);
    mine.users += 1;
    active.set([...fetchers.values()]);
    const off = mine.state.subscribe(() => active.set([...fetchers.values()]));
    return () => {
      off();
      mine.users -= 1;
      if (mine.users === 0) fetchers.delete(key);
      queueMicrotask(() => active.set([...fetchers.values()]));
    };
  }, [key, mine]);
  const state = useSyncExternalStore(mine.state.subscribe, mine.state.get);
  const resolve = useResolver();
  const latest = useRef(resolve);
  latest.current = resolve;
  const calls = useMemo(() => {
    const href = (p: Path) => p.pathname + p.search;
    const go = (write: Write, action: Path) =>
      void (write.method === "get" ? ask(mine, `${action.pathname}?${new URLSearchParams([...write.formData].map(([k, v]) => [k, String(v)]))}`) : ask(mine, href(action), write));
    return {
      load: (to: string) => void ask(mine, href(latest.current(to))),
      submit: ((target, options = {}) => {
        const write = read(target, options);
        go(write, latest.current(write.action ?? ""));
      }) as SubmitFunction,
      Form: forwardRef<HTMLFormElement, FormProps>(function FetcherForm(props, ref) {
        const onSubmit = useFormSubmit(props, go);
        const { replace: _r, reloadDocument: _d, preventScrollReset: _p, navigate: _n, fetcherKey: _k, ...rest } = props;
        return <form {...rest} ref={ref} onSubmit={onSubmit} />;
      }),
    };
  }, [mine]);
  return useMemo(() => ({ ...state, ...calls, key }), [state, calls, key]);
}
export const useFetcher = useTypedFetcher;
export function useFetchers() {
  const all = useSyncExternalStore(active.subscribe, active.get);
  return all.map((f) => ({ ...f.state.get(), key: f.key }));
}
