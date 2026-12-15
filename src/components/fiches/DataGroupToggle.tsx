"use client";

import { useRouter, useSearchParams } from "next/navigation";

export function DataGroupToggle({ grouped }: { grouped: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  return (
    <label className="inbox-group-toggle app-users-group-toggle">
      <input
        type="checkbox"
        checked={grouped}
        onChange={(event) => {
          const params = new URLSearchParams(searchParams.toString());
          if (event.target.checked) params.delete("grouper");
          else params.set("grouper", "0");
          const suffix = params.toString();
          router.replace(`/donnees${suffix === "" ? "" : `?${suffix}`}`, { scroll: false });
        }}
      />
      <span className="inbox-group-toggle-track" aria-hidden="true" />
      <span>Grouper par chatbot</span>
    </label>
  );
}
