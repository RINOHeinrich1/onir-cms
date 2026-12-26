import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Sert le skill public depuis son unique source de vérité versionnée. */
export function GET(): NextResponse {
  const markdown = readFileSync(
    join(process.cwd(), "skills", "onirtech-chatbot-bundle", "SKILL.md"),
    "utf8",
  );
  return new NextResponse(markdown, {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
}
