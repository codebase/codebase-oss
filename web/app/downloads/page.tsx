import {
  Box,
  Container,
  Title,
  Text,
  Stack,
  Group,
  Badge,
  Button,
  Card,
  List,
  ListItem,
  Menu,
  MenuDropdown,
  MenuDivider,
  MenuItem,
  MenuLabel,
  MenuTarget,
  ThemeIcon,
  SimpleGrid,
  Anchor,
  Divider,
  Code,
} from '@mantine/core';
import {
  IconBrandChrome,
  IconBrandEdge,
  IconDownload,
  IconKey,
  IconExternalLink,
  IconChevronDown,
  IconHistory,
  IconLockSquare,
  IconBolt,
  IconLayoutSidebarRight,
  IconDeviceDesktop,
  IconDeviceMobile,
  IconCode,
  IconShieldCheck,
  IconTerminal2,
} from '@tabler/icons-react';
import { getTranslations } from 'next-intl/server';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { PUBLIC_SOURCE_URL } from '@/lib/publicUrls';
import { InstallCommandBlock } from '@/components/marketing/InstallCommandBlock';
import {
  DOWNLOAD_RELEASES_URL,
  DESKTOP_MACOS_ARM64_DOWNLOAD_URL,
  DESKTOP_MACOS_ARM64_RELEASE_URL,
  DESKTOP_MACOS_ARM64_SHA256,
  DESKTOP_MACOS_ARM64_VERSION,
  DOWNLOAD_CHECKSUMS_URL,
  EXTENSION_VERSION,
  LATEST_EXTENSION_DOWNLOAD_URL,
  LATEST_EXTENSION_RELEASE_URL,
  DESKTOP_VERSION,
} from './download-links';

const API_DOCS_URL = '/api-docs';
const API_KEYS_APP_URL = '/settings/api-keys';
const CLI_SOURCE_URL = PUBLIC_SOURCE_URL;

const CLI_INSTALL_COMMANDS = [
  { label: 'macOS / Linux', command: 'curl -fsSL https://codebase.design/install.sh | sh' },
  { label: 'npm', command: 'npm i -g codebase-cli' },
  { label: 'Windows PowerShell', command: 'irm https://codebase.design/install.ps1 | iex' },
];

const glassCardStyle = {
  backgroundColor: 'light-dark(rgba(255,255,255,0.78), rgba(8,10,18,0.68))',
  borderColor: 'light-dark(rgba(15,23,42,0.09), rgba(255,255,255,0.10))',
  boxShadow: '0 24px 80px rgba(0,0,0,0.20), inset 0 1px 0 rgba(255,255,255,0.06)',
  backdropFilter: 'blur(18px) saturate(1.2)',
  WebkitBackdropFilter: 'blur(18px) saturate(1.2)',
};

type DownloadMenuCopy = {
  olderAria: string;
  pastVersions: string;
  versionNotes: string;
  allReleaseNotes: string;
};

function VersionedDownloadButton({
  label,
  downloadUrl,
  releaseUrl,
  version,
  menuCopy,
  size = 'sm',
}: {
  label: string;
  downloadUrl: string;
  releaseUrl: string;
  version: string;
  menuCopy: DownloadMenuCopy;
  size?: 'sm' | 'md';
}) {
  const iconSize = size === 'md' ? 18 : 16;

  return (
    <Group gap={0} wrap="nowrap">
      <Button
        component="a"
        href={downloadUrl}
        size={size}
        leftSection={<IconDownload size={iconSize} />}
        style={{
          borderTopRightRadius: 0,
          borderBottomRightRadius: 0,
        }}
      >
        {label}
      </Button>
      <Menu width={230} shadow="md" position="bottom-start">
        <MenuTarget>
          <Button
            aria-label={menuCopy.olderAria}
            size={size}
            px="xs"
            style={{
              borderTopLeftRadius: 0,
              borderBottomLeftRadius: 0,
              borderLeftColor: 'rgba(255,255,255,0.24)',
            }}
          >
            <IconChevronDown size={iconSize} />
          </Button>
        </MenuTarget>
        <MenuDropdown>
          <MenuLabel>{menuCopy.pastVersions}</MenuLabel>
          <MenuItem
            component="a"
            href={releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            leftSection={<IconExternalLink size={14} />}
          >
            {menuCopy.versionNotes.replace('{version}', version)}
          </MenuItem>
          <MenuDivider />
          <MenuItem
            component="a"
            href={DOWNLOAD_RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            leftSection={<IconHistory size={14} />}
          >
            {menuCopy.allReleaseNotes}
          </MenuItem>
        </MenuDropdown>
      </Menu>
    </Group>
  );
}

function ExtensionDownloadButton({ label, menuCopy, size = 'sm' }: { label: string; menuCopy: DownloadMenuCopy; size?: 'sm' | 'md' }) {
  return (
    <VersionedDownloadButton
      label={label}
      downloadUrl={LATEST_EXTENSION_DOWNLOAD_URL}
      releaseUrl={LATEST_EXTENSION_RELEASE_URL}
      version={EXTENSION_VERSION}
      menuCopy={menuCopy}
      size={size}
    />
  );
}

function AppleSiliconDownloadButton({ label, menuCopy }: { label: string; menuCopy: DownloadMenuCopy }) {
  return (
    <VersionedDownloadButton
      label={label}
      downloadUrl={DESKTOP_MACOS_ARM64_DOWNLOAD_URL}
      releaseUrl={DESKTOP_MACOS_ARM64_RELEASE_URL}
      version={DESKTOP_MACOS_ARM64_VERSION}
      menuCopy={menuCopy}
    />
  );
}

export default async function DownloadsPage() {
  const t = await getTranslations('downloads');
  const menuCopy: DownloadMenuCopy = {
    olderAria: t('versionMenu.olderAria'),
    pastVersions: t('versionMenu.pastVersions'),
    versionNotes: t('versionMenu.versionNotes'),
    allReleaseNotes: t('versionMenu.allReleaseNotes'),
  };
  const desktopBullets = t.raw('platforms.desktop.bullets') as string[];
  const mobileBullets = t.raw('platforms.mobile.bullets') as string[];
  const apiBullets = t.raw('platforms.api.bullets') as string[];
  const browserFeatures = t.raw('platforms.browser.features') as string[];
  const chromeSteps = t.raw('platforms.browser.chromeSteps') as string[];
  const edgeSteps = t.raw('platforms.browser.edgeSteps') as string[];

  return (
    <MarketingLayout>
      <Box component="section" py={80} style={{ position: 'relative', overflow: 'hidden' }}>
        <Container size="lg">
          <Stack gap={48}>
            {/* HERO */}
            <Stack gap="md" align="center" ta="center">
              <Badge variant="light" color="blue" size="lg">{t('hero.badge')}</Badge>
              <Title order={1} size={48} fw={700} maw={760}>
                {t('hero.title')}
              </Title>
              <Text c="dimmed" maw={640} size="lg">
                {t('hero.subtitleBeforeSkills')} <code>SKILLS.md</code> {t('hero.subtitleAfterSkills')}
              </Text>
              <Group gap="sm" mt="xs">
                <ExtensionDownloadButton label={t('actions.getChromeExtension')} menuCopy={menuCopy} size="md" />
                <Button
                  component="a"
                  href="#platforms"
                  size="md"
                  variant="default"
                >
                  {t('actions.seeAllPlatforms')}
                </Button>
                <Button
                  component="a"
                  href={CLI_SOURCE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  size="md"
                  variant="default"
                  leftSection={<IconExternalLink size={18} />}
                >
                  {t('actions.viewSource')}
                </Button>
              </Group>
              <Text c="dimmed" size="xs">
                {t('hero.releaseNoteBeforeCode')} <code>codebase-chat-extension.zip</code>. {t('hero.releaseNoteAfterCode')}
              </Text>
            </Stack>

            {/* PLATFORM CARDS */}
            <Box id="platforms">
              <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
                {/* CLI card */}
                <Card withBorder padding="lg" radius="md" id="cli" style={glassCardStyle}>
                  <Group gap="sm" mb="sm" justify="space-between" wrap="nowrap">
                    <Group gap="sm">
                      <ThemeIcon variant="light" size={32} radius="md" color="indigo">
                        <IconTerminal2 size={18} />
                      </ThemeIcon>
                      <Title order={2} size={22}>CLI</Title>
                    </Group>
                    <Badge variant="light" color="green">{t('status.available')}</Badge>
                  </Group>
                  <Text c="dimmed" size="sm" mb="md">
                    Open-source terminal coding agent with first-run browser OAuth, Codebase credits,
                    BYOK, local OpenAI-compatible endpoints, MCP, SSH, and <code>codebase auto</code>
                    for trusted one-shot builds.
                  </Text>
                  <Stack gap="xs" mb="md">
                    {CLI_INSTALL_COMMANDS.map((item) => (
                      <InstallCommandBlock
                        key={item.label}
                        command={item.command}
                        label={item.label}
                      />
                    ))}
                  </Stack>
                  <Group gap="sm">
                    <Button
                      component="a"
                      href={CLI_SOURCE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      size="sm"
                      leftSection={<IconExternalLink size={16} />}
                    >
                      CLI source
                    </Button>
                  </Group>
                </Card>

                {/* Desktop card */}
                <Card withBorder padding="lg" radius="md" id="desktop" style={glassCardStyle}>
                  <Group gap="sm" mb="sm" justify="space-between" wrap="nowrap">
                    <Group gap="sm">
                      <ThemeIcon variant="light" size={32} radius="md" color="blue">
                        <IconDeviceDesktop size={18} />
                      </ThemeIcon>
                      <Title order={2} size={22}>{t('platforms.desktop.title')}</Title>
                    </Group>
                    <Badge variant="light" color="green">{t('platforms.desktop.badge')}</Badge>
                  </Group>
                  <Text c="dimmed" size="sm" mb="md">
                    {t('platforms.desktop.description')}
                  </Text>
                  <List size="sm" spacing={4} mb="md" icon={<ThemeIcon size={16} radius="xl" color="blue" variant="light"><IconBolt size={10} /></ThemeIcon>}>
                    {desktopBullets.map((item) => <ListItem key={item}>{item}</ListItem>)}
                  </List>
                  <Group gap="sm">
                    <AppleSiliconDownloadButton label={t('platforms.desktop.appleSilicon')} menuCopy={menuCopy} />
                    <Button
                      component="a"
                      href={DOWNLOAD_RELEASES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      size="sm"
                      variant="default"
                      leftSection={<IconExternalLink size={16} />}
                    >
                      {t('platforms.desktop.watchReleases')}
                    </Button>
                  </Group>
                  <Text c="dimmed" size="xs" mt="xs">
                    {t('platforms.desktop.qaNote', { version: DESKTOP_VERSION })}
                  </Text>
                  <Divider my="sm" />
                  <Stack gap={4}>
                    <Text size="xs" fw={600}>
                      Release verification
                    </Text>
                    <Text c="dimmed" size="xs">
                      SHA-256 <Code>{DESKTOP_MACOS_ARM64_SHA256}</Code>
                    </Text>
                    <Anchor href={DOWNLOAD_CHECKSUMS_URL} size="xs" underline="always">
                      checksums.txt
                    </Anchor>
                  </Stack>
                </Card>

                {/* Mobile card */}
                <Card withBorder padding="lg" radius="md" id="mobile" style={glassCardStyle}>
                  <Group gap="sm" mb="sm" justify="space-between" wrap="nowrap">
                    <Group gap="sm">
                      <ThemeIcon variant="light" size={32} radius="md" color="violet">
                        <IconDeviceMobile size={18} />
                      </ThemeIcon>
                      <Title order={2} size={22}>{t('platforms.mobile.title')}</Title>
                    </Group>
                    <Badge variant="light" color="gray">{t('status.comingSoon')}</Badge>
                  </Group>
                  <Text c="dimmed" size="sm" mb="md">
                    {t('platforms.mobile.description')}
                  </Text>
                  <List size="sm" spacing={4} mb="md" icon={<ThemeIcon size={16} radius="xl" color="violet" variant="light"><IconBolt size={10} /></ThemeIcon>}>
                    {mobileBullets.map((item) => <ListItem key={item}>{item}</ListItem>)}
                  </List>
                  <Group gap="sm">
                    <Button size="sm" variant="default" leftSection={<IconDownload size={16} />} disabled>App Store</Button>
                    <Button size="sm" variant="default" leftSection={<IconDownload size={16} />} disabled>Google Play</Button>
                  </Group>
                </Card>

                {/* Browser card — the only currently-shippable artifact */}
                <Card withBorder padding="lg" radius="md" id="extension" style={glassCardStyle}>
                  <Group gap="sm" mb="sm" justify="space-between" wrap="nowrap">
                    <Group gap="sm">
                      <ThemeIcon variant="light" size={32} radius="md" color="cyan">
                        <IconBrandChrome size={18} />
                      </ThemeIcon>
                      <Title order={2} size={22}>{t('platforms.browser.title')}</Title>
                    </Group>
                    <Badge variant="light" color="green">{t('status.available')}</Badge>
                  </Group>
                  <Text c="dimmed" size="sm" mb="md">
                    {t('platforms.browser.descriptionBeforeSkills')} <code>SKILLS.md</code>{t('platforms.browser.descriptionAfterSkills')}
                  </Text>
                  <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md" mb="md">
                    <Group gap="xs" wrap="nowrap">
                      <ThemeIcon variant="light" size={24} radius="md" color="blue"><IconBolt size={14} /></ThemeIcon>
                      <Text size="sm" fw={500}>{browserFeatures[0]}</Text>
                    </Group>
                    <Group gap="xs" wrap="nowrap">
                      <ThemeIcon variant="light" size={24} radius="md" color="violet"><IconLayoutSidebarRight size={14} /></ThemeIcon>
                      <Text size="sm" fw={500}>{browserFeatures[1]}</Text>
                    </Group>
                    <Group gap="xs" wrap="nowrap">
                      <ThemeIcon variant="light" size={24} radius="md" color="teal"><IconCode size={14} /></ThemeIcon>
                      <Text size="sm" fw={500}>{browserFeatures[2]}</Text>
                    </Group>
                  </SimpleGrid>
                  <Group gap="sm" mb="md">
                    <ExtensionDownloadButton label={t('actions.downloadZip')} menuCopy={menuCopy} />
                  </Group>
                  <Divider my="sm" />
                  <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                    <Stack gap="xs">
                      <Group gap="xs">
                        <ThemeIcon variant="light" size={24} radius="md"><IconBrandChrome size={14} /></ThemeIcon>
                        <Text fw={600} size="sm">Chrome</Text>
                      </Group>
                      <List size="sm" type="ordered" spacing={4}>
                        {chromeSteps.map((item) => <ListItem key={item}>{item}</ListItem>)}
                      </List>
                    </Stack>
                    <Stack gap="xs">
                      <Group gap="xs">
                        <ThemeIcon variant="light" size={24} radius="md" color="cyan"><IconBrandEdge size={14} /></ThemeIcon>
                        <Text fw={600} size="sm">Edge</Text>
                      </Group>
                      <List size="sm" type="ordered" spacing={4}>
                        {edgeSteps.map((item) => <ListItem key={item}>{item}</ListItem>)}
                      </List>
                    </Stack>
                  </SimpleGrid>
                </Card>

                {/* API / agent integration card */}
                <Card withBorder padding="lg" radius="md" id="sdk" style={glassCardStyle}>
                  <Group gap="sm" mb="sm" justify="space-between" wrap="nowrap">
                    <Group gap="sm">
                      <ThemeIcon variant="light" size={32} radius="md" color="grape">
                        <IconCode size={18} />
                      </ThemeIcon>
                      <Title order={2} size={22}>{t('platforms.api.title')}</Title>
                    </Group>
                    <Badge variant="light" color="green">{t('status.available')}</Badge>
                  </Group>
                  <Text c="dimmed" size="sm" mb="md">
                    {t('platforms.api.descriptionBeforeSkills')} <code>SKILLS.md</code> {t('platforms.api.descriptionAfterSkills')}
                  </Text>
                  <List size="sm" spacing={4} mb="md" icon={<ThemeIcon size={16} radius="xl" color="grape" variant="light"><IconBolt size={10} /></ThemeIcon>}>
                    {apiBullets.map((item) => <ListItem key={item}>{item}</ListItem>)}
                  </List>
                  <Group gap="sm">
                    <Button
                      component="a"
                      href={API_DOCS_URL}
                      size="sm"
                      leftSection={<IconExternalLink size={16} />}
                    >
                      {t('actions.readApiDocs')}
                    </Button>
                    <Button
                      component="a"
                      href={API_DOCS_URL}
                      size="sm"
                      variant="default"
                      leftSection={<IconExternalLink size={16} />}
                    >
                      {t('actions.chatReference')}
                    </Button>
                  </Group>
                </Card>
              </SimpleGrid>
            </Box>

            {/* SIGN-IN CARD */}
            <Card withBorder padding="lg" radius="md" style={glassCardStyle}>
              <Group gap="sm" mb="sm">
                <ThemeIcon variant="light" size={32} radius="md"><IconKey size={18} /></ThemeIcon>
                <Title order={2} size={22}>{t('apiKey.title')}</Title>
              </Group>
              <Text c="dimmed" size="sm" mb="md">
                {t('apiKey.descriptionBeforeScopes')} <code>chat:read</code> {t('apiKey.and')} <code>chat:write</code>
                {t('apiKey.descriptionAfterScopes')} <code>SKILLS.md</code> {t('apiKey.instructions')}
              </Text>
              <Group gap="sm">
                <Button
                  component="a"
                  href={API_KEYS_APP_URL}
                  size="sm"
                  leftSection={<IconKey size={16} />}
                >
                  {t('actions.mintKey')}
                </Button>
                <Button
                  component="a"
                  href={API_DOCS_URL}
                  size="sm"
                  variant="default"
                  leftSection={<IconExternalLink size={16} />}
                >
                  {t('actions.apiKeyDocs')}
                </Button>
                <Button
                  component="a"
                  href={API_DOCS_URL}
                  size="sm"
                  variant="default"
                  leftSection={<IconExternalLink size={16} />}
                >
                  {t('actions.chatApiReference')}
                </Button>
              </Group>
            </Card>

            {/* TRUST STRIP */}
            <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
              <Card withBorder padding="md" radius="md" style={glassCardStyle}>
                <Group gap="xs" mb="xs">
                  <ThemeIcon variant="light" size={24} radius="md" color="teal"><IconShieldCheck size={14} /></ThemeIcon>
                  <Text fw={600} size="sm">{t('trust.verify.title')}</Text>
                </Group>
                <Text c="dimmed" size="xs">
                  {t('trust.verify.description')}
                </Text>
              </Card>
              <Card withBorder padding="md" radius="md" style={glassCardStyle}>
                <Group gap="xs" mb="xs">
                  <ThemeIcon variant="light" size={24} radius="md" color="blue"><IconLockSquare size={14} /></ThemeIcon>
                  <Text fw={600} size="sm">{t('trust.auth.title')}</Text>
                </Group>
                <Text c="dimmed" size="xs">
                  {t('trust.auth.description')}
                </Text>
              </Card>
              <Card withBorder padding="md" radius="md" style={glassCardStyle}>
                <Group gap="xs" mb="xs">
                  <ThemeIcon variant="light" size={24} radius="md" color="grape"><IconCode size={14} /></ThemeIcon>
                  <Text fw={600} size="sm">{t('trust.openSource.title')}</Text>
                </Group>
                <Text c="dimmed" size="xs">
                  {t('trust.openSource.beforeLink')}{' '}
                  <Anchor href={CLI_SOURCE_URL} target="_blank" rel="noopener noreferrer" underline="always">{CLI_SOURCE_URL.replace('https://github.com/', '')}</Anchor>.
                  {t('trust.openSource.afterLink')}
                </Text>
              </Card>
            </SimpleGrid>

          </Stack>
        </Container>
      </Box>
    </MarketingLayout>
  );
}
