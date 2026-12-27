import { PROJECT_BUNDLE_SCHEMA_V1 } from "@/domain/project-bundle/schema-v1";

// Standalone, self-contained JSON Schema. No database or provider.
process.stdout.write(`${JSON.stringify(PROJECT_BUNDLE_SCHEMA_V1, null, 2)}\n`);
