import { __flushEffects, __renderNode, __setRootRenderer } from "react";
import type { Child } from "react";

export function createRoot(container: Element): { render: (node: Child) => void } {
  let currentTree: Child = null;

  const rerender = (): void => {
    const nodes = __renderNode(currentTree, "0");
    if ("replaceChildren" in container) {
      container.replaceChildren(...nodes);
    } else {
      while (container.firstChild) {
        container.removeChild(container.firstChild);
      }
      nodes.forEach((node) => container.appendChild(node));
    }
    __flushEffects();
  };

  __setRootRenderer(rerender);

  return {
    render(node: Child): void {
      currentTree = node;
      rerender();
    },
  };
}
