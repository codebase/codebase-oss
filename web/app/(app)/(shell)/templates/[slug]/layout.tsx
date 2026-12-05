import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo/metadata";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbList, productTemplate } from "@/lib/seo/jsonld";
import { getTemplateBySlug } from "../templateData";
import { getTranslations } from "next-intl/server";
import { getTemplateCopy } from "../templateI18n";

interface LayoutParams {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: LayoutParams): Promise<Metadata> {
  const { slug } = await params;
  const tpl = getTemplateBySlug(slug);
  const t = await getTranslations("templates.detail.metadata");
  if (!tpl) {
    return buildMetadata({
      title: t("notFoundTitle"),
      description: t("notFoundDescription"),
      pathname: `/templates/${slug}`,
      category: "template",
      robots: false,
    });
  }
  const templatesT = await getTranslations("templates");
  const copy = getTemplateCopy(tpl, templatesT);

  return buildMetadata({
    title: copy.title,
    description: copy.description,
    pathname: `/templates/${slug}`,
    category: "template",
    keywords: [...tpl.techStack, copy.categoryLabel],
  });
}

export default async function TemplateSlugLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const tpl = getTemplateBySlug(slug);
  const t = await getTranslations("templates");
  const copy = tpl ? getTemplateCopy(tpl, t) : null;
  return (
    <>
      {tpl ? (
        <>
          <JsonLd
            id="template-product"
            schemas={productTemplate({
              name: copy?.title ?? tpl.title,
              description: copy?.description ?? tpl.description,
              pathname: `/templates/${slug}`,
            })}
          />
          <JsonLd
            id="template-breadcrumbs"
            schemas={breadcrumbList([
              { name: t("detail.breadcrumbs.home"), href: "/" },
              { name: t("metadata.title"), href: "/templates" },
              { name: copy?.title ?? tpl.title, href: `/templates/${slug}` },
            ])}
          />
        </>
      ) : null}
      {children}
    </>
  );
}
