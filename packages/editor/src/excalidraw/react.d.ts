// The part of React that render.ts uses. React ships no types, and theirs would be a dependency
// only for these two functions.
declare module "react" {
  export type ReactNode = { readonly type: unknown } | null;
  export function createElement(type: unknown, props?: object | null, ...children: ReactNode[]): ReactNode;
}

declare module "react-dom/client" {
  import type { ReactNode } from "react";

  export function createRoot(container: Element): { render(node: ReactNode): void; unmount(): void };
}
