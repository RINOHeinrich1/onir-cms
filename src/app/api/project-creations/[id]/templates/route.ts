import { NextResponse } from "next/server";
import { listProjectCreationTemplateOptions } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { projectCreationDependencies } from "@/infrastructure/project-creation/container";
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
    const { actor, session } = await authorizeProjectCreation(request);
    const params = new URL(request.url).searchParams;
    const cursor = params.get("cursor");
    const versions = params.get("versions");
    const result = await listProjectCreationTemplateOptions(
      projectCreationDependencies(),
      actor,
      (await context.params).id,
      cursor,
      versions,
    );
    return NextResponse.json(result, { headers: projectCreationHeaders });
  } catch (error) {
    return projectCreationError(error);
  }
}
