/** What moves on screen: a class's animation played again, a token flying from one place to another. */

/** True when the person asked their system for less motion: everything is then shown in its final state at once. */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export const buzz = (ms: number) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Not offered here.
  }
};

/**
 * Plays a class's animation again from its start. Its keyframes carry the class's name: the class goes when that
 * animation ends, not when another one ends inside the node and climbs to it (a strip's bump inside a lit card).
 */
export function bump(node: Element | null | undefined, name = "bump"): void {
  if (!node) return;
  node.classList.remove(name);
  // oxlint-disable-next-line typescript/no-meaningless-void-operator -- reading the width makes the browser lay out, which restarts the animation
  void (node as HTMLElement).offsetWidth;
  node.classList.add(name);
  const ended = (event: Event) => {
    if ((event as AnimationEvent).animationName !== name) return;
    node.removeEventListener("animationend", ended);
    node.classList.remove(name);
  };
  node.addEventListener("animationend", ended);
}

/** Moves a copy of a token from one place to another, then removes it. */
export function fly(text: string, from: Element | null, to: Element | null, { ms = 420, lift = 40, end = 0.9, win = false } = {}) {
  if (calm() || !from || !to) return Promise.resolve();
  const node = document.createElement("span");
  node.className = `token num flying${win ? " win" : ""}`;
  node.textContent = text;
  const [a, b] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
  Object.assign(node.style, { left: `${a.left}px`, top: `${a.top}px` });
  document.body.append(node);
  const box = node.getBoundingClientRect();
  const start = [a.left + a.width / 2 - box.left - box.width / 2, a.top + a.height / 2 - box.top - box.height / 2];
  const stop = [b.left + b.width / 2 - box.left - box.width / 2, b.top + b.height / 2 - box.top - box.height / 2];
  const middle = [(start[0]! + stop[0]!) / 2, Math.min(start[1]!, stop[1]!) + Math.abs(start[1]! - stop[1]!) * 0.35 - lift];
  const at = (point: number[], scale: number) => `translate(${point[0]}px, ${point[1]}px) scale(${scale})`;
  return node
    .animate([{ transform: at(start, 1) }, { transform: at(middle, 1.04), offset: 0.5 }, { transform: at(stop, end) }], {
      duration: ms,
      easing: "cubic-bezier(.45,.05,.4,1)",
      fill: "forwards",
    })
    .finished.then(
      () => node.remove(),
      () => node.remove(),
    );
}
