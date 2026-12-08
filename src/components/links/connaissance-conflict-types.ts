/** Contrat de présentation des conflits dans les formulaires de création. */
export type ConflictedChatbot = {
  id: string;
  label: string;
};

export type ConnaissanceConflict = {
  titre: string;
  existingId: string;
  existingTitre: string;
  existingContenuPreview: string;
  existingChatLinkIds: string[];
  affectedChatbots: ConflictedChatbot[];
};
