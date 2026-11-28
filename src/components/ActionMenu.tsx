import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface ActionMenuItem {
  label: string;
  icon?: LucideIcon;
  tone?: "danger";
  disabled?: boolean;
  onSelect: () => void;
}

interface ActionMenuProps {
  label: string;
  items: ActionMenuItem[];
}

export function ActionMenu({ label, items }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 8, right: 8 });
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function placePanel() {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const rect = trigger.getBoundingClientRect();
      const height = panel.getBoundingClientRect().height;
      const top = rect.bottom + height + 8 > window.innerHeight
        ? Math.max(8, rect.top - height - 6)
        : rect.bottom + 6;
      setPosition({ top, right: Math.max(8, window.innerWidth - rect.right) });
    }

    function closeOnOutside(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node) ||
          (triggerRef.current?.contains(target) ?? false) ||
          (panelRef.current?.contains(target) ?? false)) return;
      setOpen(false);
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }

    placePanel();
    const firstAction = panelRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    firstAction?.focus();
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", placePanel);
    window.addEventListener("scroll", placePanel, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", placePanel);
      window.removeEventListener("scroll", placePanel, true);
    };
  }, [open]);

  return (
    <>
      <button
        aria-controls={id}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={"More actions for " + label}
        className="icon-button action-menu-trigger"
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        type="button"
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div
          aria-label={label + " actions"}
          className="action-menu-panel"
          id={id}
          ref={panelRef}
          style={{ top: position.top, right: position.right }}
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                className={"action-menu-item" + (item.tone === "danger" ? " action-menu-item--danger" : "")}
                disabled={item.disabled}
                key={item.label}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                type="button"
              >
                {Icon && <Icon size={15} aria-hidden="true" />}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
