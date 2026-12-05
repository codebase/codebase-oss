import type { TemplateDefinition } from "./templateData";

type TemplateMessageReader = {
  (key: string, values?: Record<string, string | number>): string;
  raw: (key: string) => unknown;
};

export interface LocalizedTemplateCopy {
  title: string;
  description: string;
  longDescription: string;
  categoryLabel: string;
  features: string[];
}

export function getTemplateCopy(
  template: TemplateDefinition,
  messages: TemplateMessageReader,
): LocalizedTemplateCopy {
  const baseKey = `items.${template.id}`;
  const rawFeatures = messages.raw(`${baseKey}.features`);

  return {
    title: messages(`${baseKey}.title`),
    description: messages(`${baseKey}.description`),
    longDescription: messages(`${baseKey}.longDescription`),
    categoryLabel: messages(`categories.${template.category}`),
    features: Array.isArray(rawFeatures)
      ? rawFeatures.filter(
          (feature): feature is string => typeof feature === "string",
        )
      : template.features,
  };
}

export function getTemplateAuthor(
  template: TemplateDefinition,
  messages: TemplateMessageReader,
): string {
  return template.author === "Codebase Team"
    ? messages("author.codebaseTeam")
    : template.author;
}
