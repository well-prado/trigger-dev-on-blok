import { Head } from "@inertiajs/react";
import { LogoType } from "~/components/LogoType";
import "~/tailwind.css";

// Every failed or missing page renders here (blok.json `inertia.errorPage`). When the app does not answer at all, the
// server's own notice shows instead: its colors are the CSS properties --blok-notice-bg, -text, -accent, and so on.
const TITLES: Record<number, string> = {
  401: "Sign in to see this page",
  403: "You do not have access to this page",
  404: "404: Page not found",
  429: "Too many tries in a row",
};
const BUTTON = "rounded bg-indigo-600 px-3 py-1.5 text-sm text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500";

type Props = { status: number; error?: string; message?: string; login?: string };

export default function Error({ status, message, login }: Props) {
  const title = TITLES[status] ?? `${status}: Server error`;
  const said = status === 404 ? "It does not exist, or your account cannot see it." : message;
  return (
    <main className="flex h-full flex-col items-center justify-center gap-6 bg-background-dimmed p-6 text-center">
      <Head title={title} />
      <LogoType className="w-40 text-text-bright" />
      <h1 className="text-2xl font-semibold text-text-bright">{title}</h1>
      {said && <p className="max-w-md text-sm text-text-dimmed">{said}</p>}
      {login ? (
        <a className={BUTTON} href={login}>Sign in</a>
      ) : status >= 500 || status === 429 ? (
        <button className={BUTTON} type="button" onClick={() => window.location.reload()}>Try again</button>
      ) : (
        <a className={BUTTON} href="/">Go to homepage</a>
      )}
    </main>
  );
}
