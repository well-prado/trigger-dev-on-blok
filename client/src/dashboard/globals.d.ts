import type { JSX as ReactJSX } from "react";
import "@total-typescript/ts-reset";

/** The original is written for React 18, where `JSX` is a global. */
declare global {
  namespace JSX {
    type Element = ReactJSX.Element;
    type ElementType = ReactJSX.ElementType;
    interface IntrinsicElements extends ReactJSX.IntrinsicElements {}
  }
}

declare module "picomatch/posix.js" {
  export { default } from "picomatch";
}
