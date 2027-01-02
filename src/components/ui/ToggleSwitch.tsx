"use client";

import { useId } from "react";

/** Interrupteur accessible (role=switch) pour les activations de fonctionnalités. */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  name,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  name?: string;
}) {
  const descriptionId = useId();
  return (
    <div className="ui-toggle-field">
      <div className="ui-toggle-copy">
        <span className="ui-toggle-label">{label}</span>
        {description === undefined ? null : (
          <span className="hint" id={descriptionId}>
            {description}
          </span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-describedby={description === undefined ? undefined : descriptionId}
        name={name}
        className={`ui-toggle-switch${checked ? " is-on" : ""}`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="ui-toggle-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}
