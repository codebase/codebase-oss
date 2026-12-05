import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { JsonLd } from '@/components/seo/JsonLd';
import { breadcrumbList, softwareApplication } from '@/lib/seo/jsonld';
import { canonicalFor } from '@/lib/seo/canonical';
import { DESKTOP_MACOS_ARM64_DOWNLOAD_URL, LATEST_EXTENSION_DOWNLOAD_URL } from './download-links';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('downloads.metadata');
  return buildMetadata({
    title: t('title'),
    description: t('description'),
    pathname: '/downloads',
    category: 'marketing',
    keywords: [
      'download codebase',
      'desktop app',
      'macos',
      'windows',
      'linux',
      'ios app',
      'android app',
      'chrome extension',
      'edge extension',
      'firefox extension',
      'tauri',
      'capacitor',
      'tauri ai desktop builder',
      'ai desktop app builder',
      'ai mobile app builder',
    ],
  });
}

export default async function DownloadsLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations('downloads');
  return (
    <>
      <JsonLd
        id="downloads-breadcrumbs"
        schemas={breadcrumbList([
          { name: t('breadcrumbs.home'), href: '/' },
          { name: t('breadcrumbs.downloads'), href: '/downloads' },
        ])}
      />
      {/*
        One SoftwareApplication block per shipped artifact. The browser
        extension and Apple Silicon desktop QA build are currently public.
        iOS, Android, Windows, Linux, and Intel macOS land as their respective
        distribution sprints complete.
      */}
      <JsonLd
        id="downloads-desktop-macos-arm64"
        schemas={softwareApplication({
          name: t('structuredData.desktopName'),
          description: t('structuredData.desktopDescription'),
          pathname: '/downloads#desktop',
          downloadUrl: canonicalFor(DESKTOP_MACOS_ARM64_DOWNLOAD_URL),
          applicationCategory: 'DeveloperApplication',
          operatingSystem: 'macOS Apple Silicon',
          softwareVersion: '0.1.0',
        })}
      />
      <JsonLd
        id="downloads-extension"
        schemas={softwareApplication({
          name: t('structuredData.extensionName'),
          description: t('structuredData.extensionDescription'),
          pathname: '/downloads#extension',
          downloadUrl: LATEST_EXTENSION_DOWNLOAD_URL,
          applicationCategory: 'BrowserApplication',
          operatingSystem: 'Chrome OS, Windows, macOS, Linux',
          softwareVersion: '0.1.0',
        })}
      />
      {children}
    </>
  );
}
