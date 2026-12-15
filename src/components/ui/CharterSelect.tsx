"use client";

import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

export type CharterSelectOption = {
  value: string;
  label: string;
  description?: string;
  icon?: ReactNode;
};

type Props = {
  value: string;
  options: CharterSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  className?: string;
};

const DEFAULT_ICON = (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M9 21v-4h6v4M8 8h.01M16 8h.01M8 12h.01M16 12h.01M8 16h.01M16 16h.01" />
  </svg>
);

/** Sélecteur de la charte ONIR : bouton + liste ancrée (bottom-sheet sur mobile). */
export function CharterSelect({
  value,
  options,
  onChange,
  ariaLabel,
  title,
  disabled = false,
  className,
}: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const labelId = useId();
  const valueId = useId();
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const close = useCallback((): void => {
    setOpen(false);
  }, []);

  const openMenu = (): void => {
    setOpen(true);
    const index = selectedIndex >= 0 ? selectedIndex : 0;
    window.setTimeout(() => optionRefs.current[index]?.focus(), 0);
  };

  useEffect(() => {
    if (!open) return;
    const onDocumentClick = (event: MouseEvent): void => {
      if (!wrapRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("click", onDocumentClick);
    return () => document.removeEventListener("click", onDocumentClick);
  }, [close, open]);

  useEffect(() => {
    if (!disabled) return;
    setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      const activeElement = document.activeElement as HTMLButtonElement | null;
      const currentIndex = optionRefs.current.indexOf(activeElement);
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        buttonRef.current?.focus();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        optionRefs.current[(currentIndex + 1) % options.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        optionRefs.current[currentIndex <= 0 ? options.length - 1 : currentIndex - 1]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        optionRefs.current[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        optionRefs.current[options.length - 1]?.focus();
      } else if (event.key === "Tab") {
        close();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, open, options.length]);

  return (
    <span
      ref={wrapRef}
      className={`sel-wrap${open ? " open" : ""}${className === undefined ? "" : ` ${className}`}`}
      title={title ?? ariaLabel}
    >
      <button
        ref={buttonRef}
        type="button"
        className="sel-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${valueId}`}
        disabled={disabled}
        onClick={(event) => {
          event.stopPropagation();
          if (open) close();
          else openMenu();
        }}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            openMenu();
          }
        }}
      >
        <span className="sel-val" id={valueId}>
          {selected?.label ?? ""}
        </span>
        <svg
          className="chev"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <span className="sel-scrim" onClick={close} aria-hidden="true" />
      <span className="menu sel-menu" role="listbox" aria-labelledby={labelId}>
        <span className="sel-grip" aria-hidden="true" />
        <span className="sel-head">
          <span className="sel-title" id={labelId}>
            {ariaLabel}
          </span>
          <button
            type="button"
            className="sel-close"
            aria-label="Fermer"
            onClick={(event) => {
              event.stopPropagation();
              close();
              buttonRef.current?.focus();
            }}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </span>
        {options.map((option, index) => (
          <button
            key={option.value}
            ref={(node) => {
              optionRefs.current[index] = node;
            }}
            type="button"
            className="menu-item sel-opt"
            role="option"
            aria-selected={option.value === value}
            data-label={option.label}
            onClick={(event) => {
              event.stopPropagation();
              onChange(option.value);
              close();
              buttonRef.current?.focus();
            }}
          >
            <span className="sel-ic">{option.icon ?? DEFAULT_ICON}</span>
            <span className="sel-tx">
              <span className="mi-t">{option.label}</span>
              <span className="mi-d">{option.description ?? ""}</span>
            </span>
            <span className="sel-check">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m4 12.5 5 5L20 6.5" />
              </svg>
            </span>
          </button>
        ))}
      </span>
    </span>
  );
}
