import { NextResponse } from "next/server";
import { NotFoundError } from "@/application/errors";
import { readProjectCreationJournal } from "@/application/use-cases/project-creation/creation-journal-export";
import { readProjectHistory } from "@/application/use-cases/project-creation/project-history";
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
    const query = new URL(request.url).searchParams;
    if (query.has("history")) {
      const history = await readProjectHistory(getPool(), actor, id, query.get("before"));
      if (!history) throw new NotFoundError("Parcours introuvable");
      return NextResponse.json(history, { headers: projectCreationHeaders });
    }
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
