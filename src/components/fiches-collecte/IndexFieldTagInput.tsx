"use client";

import { useId, useRef, useState } from "react";

export type IndexFieldOption = { key: string; label: string; type: string };

/** Controlled selection: only existing compatible fields can be added. */
export function IndexFieldTagInput({
  options,
  value,
  onChange,
  max,
  disabled = false,
}: {
  options: IndexFieldOption[];
  value: string[];
  onChange: (next: string[]) => void;
  max?: number | undefined;
  disabled?: boolean;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const atLimit = max !== undefined && value.length >= max;
  const needle = query.trim().toLocaleLowerCase("fr");
  const suggestions = options.filter(
    (option) =>
      !value.includes(option.key) &&
      `${option.label} ${option.key}`.toLocaleLowerCase("fr").includes(needle),
  );
  const expanded = open && !disabled && !atLimit;
  const activeIndex = Math.min(active, Math.max(0, suggestions.length - 1));
  function add(key: string): void {
    if (disabled || atLimit || value.includes(key) || !options.some((o) => o.key === key)) return;
    onChange([...value, key]);
    setQuery("");
    setActive(0);
    setOpen(false);
    inputRef.current?.focus();
  }
  function remove(key: string): void {
    if (disabled) return;
    onChange(value.filter((entry) => entry !== key));
    setActive(0);
    inputRef.current?.focus();
  }
  return (
    <div className="fiche-scope-field">
      <label className="fiche-scope-label" htmlFor={id}>
        Champs d’index
      </label>
      <div className="fiche-scope-control">
        <div className="fiche-scope-tags">
          {value.map((key) => {
            const option = options.find((entry) => entry.key === key);
            const label = option?.label ?? key;
            return (
              <span key={key} className="fiche-scope-tag">
                {label}
                {option === undefined ? " (incompatible)" : ""}
                <button
                  type="button"
                  aria-label={`Retirer ${label}`}
                  onClick={() => remove(key)}
                  disabled={disabled}
                >
                  ×
                </button>
              </span>
            );
          })}
          <input
            id={id}
            ref={inputRef}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            aria-activedescendant={
              expanded && suggestions.length > 0 ? `${listId}-${activeIndex}` : undefined
            }
            value={query}
            disabled={disabled}
            readOnly={atLimit}
            placeholder={atLimit ? `Maximum : ${max} champs` : "Rechercher un champ…"}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false);
              else if (event.key === "Backspace" && query === "" && value.length > 0) {
                event.preventDefault();
                remove(value[value.length - 1] ?? "");
              } else if (!atLimit && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                setOpen(true);
                setActive(
                  expanded
                    ? Math.max(
                        0,
                        Math.min(
                          suggestions.length - 1,
                          activeIndex + (event.key === "ArrowDown" ? 1 : -1),
                        ),
                      )
                    : 0,
                );
              } else if (event.key === "Enter") {
                event.preventDefault();
                const option = suggestions[activeIndex];
                if (expanded && option !== undefined) add(option.key);
              }
            }}
          />
        </div>
        {expanded ? (
          <div
            id={listId}
            className="fiche-scope-suggestions"
            role="listbox"
            aria-label="Champs disponibles"
          >
            {suggestions.length === 0 ? (
              <p className="fiche-scope-empty">Aucun champ disponible.</p>
            ) : (
              suggestions.map((option, index) => (
                <div key={option.key} className="fiche-scope-suggestion">
                  <button
                    id={`${listId}-${index}`}
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    tabIndex={-1}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => add(option.key)}
                    className={index === activeIndex ? "active" : undefined}
                  >
                    <span>{option.label}</span>
                    <small>
                      {option.key} · {option.type}
                    </small>
                  </button>
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
      <span className="hint">Sélectionnez les champs du modèle à utiliser pour la recherche.</span>
    </div>
  );
}
