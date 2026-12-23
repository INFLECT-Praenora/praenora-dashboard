import { useEffect, useRef, type HTMLAttributes, type RefObject } from "react";

/**
 * The panel's own element. Whether the focus is in the panel is noted in `focused`, which the panel's
 * plot and gallery share: when what had it goes away, as with a layer that is removed, this has it.
 * Without the focus in the panel, no key would reach it.
 */
export function Root({ focused, element, ...rest }: HTMLAttributes<HTMLDivElement> & { focused: RefObject<boolean>; element?: RefObject<HTMLDivElement | null> }) {
  const own = useRef<HTMLDivElement>(null);
  const root = element ?? own;
  useEffect(() => {
    const keep = () => {
      if (focused.current && document.activeElement === document.body) root.current?.focus({ preventScroll: true });
    };
    keep(); // the card that opened a plot had it, or the button that led back
    const observer = new MutationObserver(keep);
    observer.observe(root.current!, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [focused, root]);
  return (
    <div
      ref={root} tabIndex={-1} {...rest}
      onFocus={() => (focused.current = true)}
      onBlur={(e) => (focused.current = e.relatedTarget !== null && e.currentTarget.contains(e.relatedTarget))}
    />
  );
}
