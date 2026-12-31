import { NextResponse } from "next/server";
import { NotFoundError } from "@/application/errors";
import { readProjectCreationJournal } from "@/application/use-cases/project-creation/creation-journal-export";
import { getPool } from "@/infrastructure/db/pool";
import {
  authorizeProjectCreation,
  projectCreationError,
  projectCreationHeaders,
} from "../../../_lib/project-creation-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { actor } = await authorizeProjectCreation(request);
    const id = (await context.params).id;
    const journal = await readProjectCreationJournal(getPool(), actor, id);
    if (journal === null) throw new NotFoundError("Parcours introuvable");
    return new NextResponse(JSON.stringify(journal, null, 2), {
      headers: {
        ...projectCreationHeaders,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="journal-creation-${id}.json"`,
      },
    });
  } catch (error) {
    return projectCreationError(error);
  }
}
