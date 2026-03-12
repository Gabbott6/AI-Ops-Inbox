export type Primitive = string | number | boolean | null | undefined;
export type Child = Primitive | VNode | Child[];
export type Component<P = Record<string, unknown>> = (props: P & { children: Child[] }) => Child;
export type EffectCleanup = void | (() => void);

export interface VNode {
  type: string | Component<any> | symbol;
  props: Record<string, unknown>;
  children: Child[];
}

interface HookBucket {
  values: unknown[];
  deps: Array<unknown[] | undefined>;
  cleanups: Array<(() => void) | undefined>;
}

export const Fragment = Symbol("Fragment");

const buckets = new Map<string, HookBucket>();
const pendingEffects: Array<() => void> = [];

let renderRoot: (() => void) | null = null;
let activePath = "0";
let hookCursor = 0;

export function createElement(type: VNode["type"], props: Record<string, unknown> | null, ...children: Child[]): VNode {
  return {
    type,
    props: props || {},
    children: flatten(children),
  };
}

export function useState<T>(initial: T | (() => T)): [T, (value: T | ((previous: T) => T)) => void] {
  const bucket = ensureBucket(activePath);
  const index = hookCursor;
  if (bucket.values[index] === undefined) {
    bucket.values[index] = typeof initial === "function" ? (initial as () => T)() : initial;
  }

  const setValue = (value: T | ((previous: T) => T)): void => {
    const previous = bucket.values[index] as T;
    bucket.values[index] = typeof value === "function" ? (value as (previous: T) => T)(previous) : value;
    if (renderRoot) {
      renderRoot();
    }
  };

  hookCursor += 1;
  return [bucket.values[index] as T, setValue];
}

export function useEffect(effect: () => EffectCleanup, deps?: unknown[]): void {
  const bucket = ensureBucket(activePath);
  const index = hookCursor;
  const previousDeps = bucket.deps[index];
  const hasChanged =
    deps === undefined ||
    previousDeps === undefined ||
    deps.length !== previousDeps.length ||
    deps.some((value, dependencyIndex) => value !== previousDeps[dependencyIndex]);

  if (hasChanged) {
    pendingEffects.push(() => {
      const cleanup = bucket.cleanups[index];
      if (cleanup) {
        cleanup();
      }
      const nextCleanup = effect();
      bucket.cleanups[index] = typeof nextCleanup === "function" ? nextCleanup : undefined;
      bucket.deps[index] = deps ? [...deps] : undefined;
    });
  }

  hookCursor += 1;
}

export function __setRootRenderer(renderer: () => void): void {
  renderRoot = renderer;
}

export function __flushEffects(): void {
  while (pendingEffects.length > 0) {
    const effect = pendingEffects.shift();
    if (effect) {
      effect();
    }
  }
}

export function __renderNode(node: Child, path: string): Node[] {
  if (node === null || node === undefined || node === false) {
    return [];
  }

  if (Array.isArray(node)) {
    return node.flatMap((child, index) => __renderNode(child, `${path}.${index}`));
  }

  if (typeof node === "string" || typeof node === "number") {
    return [document.createTextNode(String(node))];
  }

  if (node.type === Fragment) {
    return node.children.flatMap((child, index) => __renderNode(child, `${path}.${index}`));
  }

  if (typeof node.type === "function") {
    const previousPath = activePath;
    const previousHookCursor = hookCursor;
    activePath = path;
    hookCursor = 0;
    const rendered = node.type({ ...node.props, children: node.children });
    activePath = previousPath;
    hookCursor = previousHookCursor;
    return __renderNode(rendered, `${path}.0`);
  }

  const element = document.createElement(node.type);
  applyProps(element, node.props);
  node.children.forEach((child, index) => {
    __renderNode(child, `${path}.${index}`).forEach((childNode) => {
      element.appendChild(childNode);
    });
  });
  return [element];
}

function ensureBucket(path: string): HookBucket {
  const existing = buckets.get(path);
  if (existing) {
    return existing;
  }
  const nextBucket: HookBucket = { values: [], deps: [], cleanups: [] };
  buckets.set(path, nextBucket);
  return nextBucket;
}

function flatten(children: Child[]): Child[] {
  const flattened: Child[] = [];
  children.forEach((child) => {
    if (Array.isArray(child)) {
      flattened.push(...flatten(child));
      return;
    }
    flattened.push(child);
  });
  return flattened;
}

function applyProps(element: HTMLElement, props: Record<string, unknown>): void {
  Object.entries(props).forEach(([key, value]) => {
    if (value === null || value === undefined || key === "children" || key === "key") {
      return;
    }

    if (key === "className") {
      element.setAttribute("class", String(value));
      return;
    }

    if (key === "htmlFor") {
      element.setAttribute("for", String(value));
      return;
    }

    if (key === "style") {
      element.setAttribute("style", String(value));
      return;
    }

    if (key === "value") {
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
        element.value = String(value);
        return;
      }
    }

    if (key === "checked" && element instanceof HTMLInputElement) {
      element.checked = Boolean(value);
      return;
    }

    if (key === "disabled") {
      element.toggleAttribute("disabled", Boolean(value));
      return;
    }

    if (key === "hidden") {
      element.hidden = Boolean(value);
      return;
    }

    if (key.startsWith("on") && typeof value === "function") {
      const eventName = key.slice(2).toLowerCase();
      element.addEventListener(eventName, value as EventListener);
      return;
    }

    if (typeof value === "boolean") {
      if (value) {
        element.setAttribute(key, "");
      }
      return;
    }

    element.setAttribute(key, String(value));
  });
}
