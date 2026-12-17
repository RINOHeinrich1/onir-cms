import type {
  ClassificationClass,
  ClassificationMethod,
} from "@/domain/classification/classification";

export type CreateClassificationClassInput = {
  label: string;
  description?: string;
  aliases?: readonly string[];
};

export type ClassificationRepository = {
  list(organizationId: string): Promise<ClassificationClass[]>;
  findById(organizationId: string, id: string): Promise<ClassificationClass | null>;
  findByLabelOrAlias(organizationId: string, label: string): Promise<ClassificationClass | null>;
  create(
    organizationId: string,
    input: CreateClassificationClassInput,
  ): Promise<ClassificationClass>;
  assignToFiche(
    organizationId: string,
    ficheId: string,
    classId: string,
    method: ClassificationMethod,
    options?: {
      confidence?: number | null;
      ficheRevision?: string | null;
      oldClassId?: string | null;
    },
  ): Promise<void>;
};
