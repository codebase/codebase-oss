'use client';

import { Modal, Stack, Text, Divider, Anchor, Button } from '@mantine/core';
import { IconBrandGoogle, IconBrandGithub, IconBrandDiscord, IconWallet } from '@tabler/icons-react';
import { signInWithGoogle, signInWithGitHub, signInWithDiscord } from '@/lib/auth-client';

/**
 * Where sign-in should land. Inside a project, come back to that project
 * (the anonymous build is claimed on reconnect — product audit B2); the
 * previous '/workspace' minted a fresh empty one and lost the build.
 */
export function signInReturnPath(pathname: string, search = ''): string {
  return /^\/workspace\/[A-Za-z0-9-]+$/.test(pathname) ? `${pathname}${search}` : '/workspace';
}

export type AuthModalReason =
  | 'first-build-consumed'   // anon finished their free build, asked to keep building
  | 'too-many-failures'      // anon's free attempts kept failing; more need an account
  | 'download-requires-auth' // anon hit the ZIP download gate
  | 'deploy-requires-auth'   // anon hit the deploy gate
  | 'publish-requires-auth'  // anon hit the gallery-publish gate
  | 'generic';               // default

interface AuthModalProps {
  opened: boolean;
  onClose: () => void;
  /** Why the modal was shown — picks the right heading + body copy. */
  reason?: AuthModalReason;
}

function copyFor(reason: AuthModalReason): { title: string; body: string } {
  switch (reason) {
    case 'first-build-consumed':
      return {
        title: 'Love what we built? Save it.',
        body:
          'You got your first build free. Create an account to keep building ' +
          'and refine this project.',
      };
    case 'too-many-failures':
      return {
        title: 'Sign in to keep trying',
        body:
          'Your last few builds didn\u2019t finish, and free attempts without an account ' +
          'are limited. Sign in to keep building \u2014 this project comes with you.',
      };
    case 'download-requires-auth':
      return {
        title: 'Sign in to download',
        body: 'The ZIP export is available once you have an account. Takes 10 seconds.',
      };
    case 'deploy-requires-auth':
      return {
        title: 'Sign in to deploy',
        body: 'Deployments need an account so we can track the target and status.',
      };
    case 'publish-requires-auth':
      return {
        title: 'Sign in to publish',
        body: 'Gallery posts are attributed to your account. Sign in to share this project.',
      };
    case 'generic':
    default:
      return {
        title: 'Sign in to continue',
        body: 'Create an account to keep building.',
      };
  }
}

export function AuthModal({ opened, onClose, reason = 'generic' }: AuthModalProps) {
  const { title, body } = copyFor(reason);
  const openWalletLogin = () => {
    window.location.href = '/login';
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={title}
      centered
      size="sm"
      overlayProps={{ backgroundOpacity: 0.6, blur: 4 }}
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {body}
        </Text>

        <Stack gap="xs">
          <Button
            variant="outline"
            color="gray"
            size="sm"
            fullWidth
            leftSection={<IconBrandGoogle size={16} />}
            onClick={() => signInWithGoogle(signInReturnPath(window.location.pathname, window.location.search))}
          >
            Continue with Google
          </Button>
          <Button
            variant="outline"
            color="gray"
            size="sm"
            fullWidth
            leftSection={<IconBrandGithub size={16} />}
            onClick={() => signInWithGitHub(signInReturnPath(window.location.pathname, window.location.search))}
          >
            Continue with GitHub
          </Button>
          <Button
            variant="outline"
            color="gray"
            size="sm"
            fullWidth
            leftSection={<IconBrandDiscord size={16} />}
            onClick={() => signInWithDiscord(signInReturnPath(window.location.pathname, window.location.search))}
          >
            Continue with Discord
          </Button>
          <Divider label="or" labelPosition="center" my={4} />
          <Button
            variant="outline"
            color="gray"
            size="sm"
            fullWidth
            leftSection={<IconWallet size={16} />}
            onClick={openWalletLogin}
          >
            Connect Wallet
          </Button>
        </Stack>

        <Text size="xs" c="dimmed" ta="center">
          Or <Anchor href="/login" size="xs">sign in with email</Anchor>
        </Text>
      </Stack>
    </Modal>
  );
}
