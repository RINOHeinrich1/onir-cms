"use client";

import { useMemo, useState } from "react";
import type { ChatLinkOption } from "@/components/ui/chat-link-options";

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Liste verticale recherchable de chatbots avec interrupteurs. */
export function ChatLinkPicker({
  options,
  value,
  onChange,
  disabled = false,
}: {
  options: readonly ChatLinkOption[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = normalize(query.trim());
    if (needle === "") return options;
    return options.filter((option) => normalize(option.label).includes(needle));
  }, [options, query]);

  function toggle(id: string): void {
    if (disabled) return;
    onChange(value.includes(id) ? value.filter((entry) => entry !== id) : [...value, id]);
  }

  return (
    <div className="chat-link-picker">
      <div className="chat-link-picker-head">
        <input
          type="search"
          value={query}
          placeholder="Rechercher un chatbot…"
          aria-label="Rechercher un chatbot"
          onChange={(event) => setQuery(event.target.value)}
          disabled={disabled}
        />
        <span className="hint">
          {value.length} sélectionné{value.length > 1 ? "s" : ""}
        </span>
      </div>
      <div className="chat-link-picker-list">
        {filtered.length === 0 ? (
          <p className="hint">Aucun chatbot trouvé.</p>
        ) : (
          filtered.map((option) => (
            <label className="chat-link-picker-row" key={option.id}>
              <input
                type="checkbox"
                className="chatbot-tool-toggle-input"
                checked={value.includes(option.id)}
                disabled={disabled}
                onChange={() => toggle(option.id)}
              />
              <span className="chatbot-tool-toggle-track" aria-hidden="true" />
              <span className="chatbot-tool-toggle-text">{option.label}</span>
            </label>
          ))
        )}
      </div>
    </div>
  );
}
