"use client";

import {
  type ChangeEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

type NativeSelectProps = Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  "children" | "multiple" | "size"
>;

export type UiSelectProps = NativeSelectProps & {
  children?: ReactNode;
};

type ParsedOption = {
  value: string;
  label: string;
  disabled: boolean;
};

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && "props" in node) {
    return textOf((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

function parseOptions(children: ReactNode): ParsedOption[] {
  const options: ParsedOption[] = [];
  const visit = (nodes: ReactNode): void => {
    if (nodes === null || nodes === undefined || typeof nodes === "boolean") return;
    if (Array.isArray(nodes)) {
      for (const node of nodes) visit(node);
      return;
    }
    if (typeof nodes !== "object" || nodes === null || !("type" in nodes)) return;
    const element = nodes as React.ReactElement<{
      children?: ReactNode;
      value?: string | number;
      disabled?: boolean;
    }>;
    if (element.type === "option") {
      const label = textOf(element.props.children).trim();
      const value = element.props.value === undefined ? label : String(element.props.value);
      options.push({ value, label, disabled: element.props.disabled === true });
      return;
    }
    if (element.type === "optgroup") {
      visit(element.props.children);
    }
  };
  visit(children);
  return options;
}

/**
 * Remplacement du <select> natif par le sélecteur exact de la charte ONIR.
 * Conserve la sémantique de formulaire via un <select> natif masqué.
 */
export function UiSelect({
  children,
  value,
  defaultValue,
  onChange,
  disabled = false,
  required = false,
  name,
  id,
  className,
  style,
  title,
  form,
  ...rest
}: UiSelectProps) {
  const options = useMemo(() => parseOptions(children), [children]);
  const initial = String(defaultValue ?? value ?? options[0]?.value ?? "");
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(initial);
  const currentValue = isControlled ? String(value ?? "") : internalValue;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const nativeRef = useRef<HTMLSelectElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const labelId = useId();
  const selectedIndex = options.findIndex((option) => option.value === currentValue);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const close = useCallback((): void => {
    setOpen(false);
  }, []);

  const openMenu = (): void => {
    if (disabled) return;
    setOpen(true);
    const index = selectedIndex >= 0 ? selectedIndex : 0;
    window.setTimeout(() => optionRefs.current[index]?.focus(), 0);
  };

  useEffect(() => {
    if (nativeRef.current !== null) nativeRef.current.value = currentValue;
  }, [currentValue]);

  useEffect(() => {
    if (open) return;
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

  const pick = (next: string): void => {
    if (!isControlled) setInternalValue(next);
    if (nativeRef.current !== null) nativeRef.current.value = next;
    onChange?.({
      target: { value: next, name: name ?? "" },
      currentTarget: { value: next, name: name ?? "" },
    } as ChangeEvent<HTMLSelectElement>);
    close();
    buttonRef.current?.focus();
  };

  const ariaLabel = typeof rest["aria-label"] === "string" ? rest["aria-label"] : title;

  return (
    <span
      ref={wrapRef}
      className={`sel-wrap${open ? " open" : ""}${className === undefined ? "" : ` ${className}`}`}
      style={style}
      title={title}
    >
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className="sel-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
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
        <span className="sel-val">{selected?.label ?? ""}</span>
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
      <select
        {...rest}
        ref={nativeRef}
        name={name}
        form={form}
        required={required}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="charter-select-native"
        defaultValue={initial}
        onChange={() => undefined}
      >
        {children}
      </select>
      <span className="sel-scrim" onClick={close} aria-hidden="true" />
      <span className="menu sel-menu" role="listbox" aria-labelledby={labelId}>
        <span className="sel-grip" aria-hidden="true" />
        <span className="sel-head">
          <span className="sel-title" id={labelId}>
            {ariaLabel ?? "Sélectionner une option"}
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
            aria-selected={option.value === currentValue}
            data-label={option.label}
            disabled={option.disabled}
            onClick={(event) => {
              event.stopPropagation();
              pick(option.value);
            }}
          >
            <span className="sel-ic">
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
                <path d="M8 6h13M8 12h13M8 18h13" />
                <circle cx="4" cy="6" r="1.3" fill="currentColor" stroke="none" />
                <circle cx="4" cy="12" r="1.3" fill="currentColor" stroke="none" />
                <circle cx="4" cy="18" r="1.3" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span className="sel-tx">
              <span className="mi-t">{option.label}</span>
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
