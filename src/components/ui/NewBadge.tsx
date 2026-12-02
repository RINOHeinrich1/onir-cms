export function NewBadge({ label = "Nouveau" }: { label?: string }) {
  return <span className="new-badge">{label}</span>;
}
