import { useEffect, useRef, type ReactNode } from "react";
import { Menu, X } from "lucide-react";
import { useLocation } from "react-router-dom";

export function Drawer({
  label,
  breakpoint,
  children,
}: {
  label: string;
  breakpoint: number;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { key } = useLocation();
  useEffect(() => {
    const panel = dialog.current!;
    const desktop = matchMedia("(min-width: " + (breakpoint + 1) + "px)");
    const close = () => panel.close();
    desktop.addEventListener("change", close);
    return () => {
      desktop.removeEventListener("change", close);
      close();
      document.body.classList.remove("drawerOpen");
    };
  }, [key]);
  return (
    <>
      <button
        ref={trigger}
        className="drawerToggle"
        aria-haspopup="dialog"
        aria-label="Open navigation"
        onClick={() => {
          dialog.current?.showModal();
          document.body.classList.add("drawerOpen");
        }}
      >
        <Menu size={21} />
        <span>Menu</span>
      </button>
      <dialog
        ref={dialog}
        aria-label={label}
        className="drawer"
        onClose={() => {
          document.body.classList.remove("drawerOpen");
          trigger.current?.focus();
        }}
        onClick={(e) => {
          const panel = e.currentTarget;
          if (
            (e.target as Element).closest("a,button") ||
            e.clientX > panel.getBoundingClientRect().right
          )
            panel.close();
        }}
      >
        <button
          aria-label="Close navigation"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
        {children}
      </dialog>
    </>
  );
}
