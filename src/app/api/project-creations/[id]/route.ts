import { NextResponse } from "next/server";
import { getProjectCreation } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { projectCreationDependencies } from "@/infrastructure/project-creation/container";
import {
  authorizeProjectCreation,
  projectCreationError,
  projectCreationHeaders,
} from "../../_lib/project-creation-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { actor } = await authorizeProjectCreation(request);
    const state = await getProjectCreation(
      projectCreationDependencies(),
      actor,
      (await context.params).id,
    );
    return NextResponse.json(state, { headers: projectCreationHeaders });
  } catch (error) {
    return projectCreationError(error);
  }
}
