'use client';

import { useState, useEffect } from 'react';
import { Alert, Box, Button, Stack, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { useAccount, useSignMessage, useSwitchChain } from 'wagmi';
import { base } from 'wagmi/chains';
import { Web3Provider } from '@/components/providers/Web3Provider';
import { safeReturnPath } from '@/lib/authRedirect';

interface Web3WalletLoginProps {
  redirectPath: string;
  onError: (message: string | null) => void;
}

type WalletLoginStep = 'idle' | 'requesting' | 'signing';

export function Web3WalletLogin({ redirectPath, onError }: Web3WalletLoginProps) {
  return (
    <Web3Provider>
      <Web3WalletLoginInner redirectPath={redirectPath} onError={onError} />
    </Web3Provider>
  );
}

function Web3WalletLoginInner({ redirectPath, onError }: Web3WalletLoginProps) {
  const { address, isConnected, chainId } = useAccount();
  const { switchChain } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();
  const [step, setStep] = useState<WalletLoginStep>('idle');
  const [localError, setLocalError] = useState<string | null>(null);
  const [walletUiMounted, setWalletUiMounted] = useState(false);
  const resetError = () => {
    setLocalError(null);
    onError(null);
  };

  // Force switch to Base network when wallet connects (if possible)
  useEffect(() => {
    setWalletUiMounted(true);
  }, []);

  useEffect(() => {
    if (!isConnected || !chainId || !switchChain) {
      return;
    }

    if (chainId !== base.id) {
      try {
        switchChain({ chainId: base.id });
      } catch (error) {
        console.error('[WALLET AUTH FRONTEND] Failed to switch chain to Base:', error);
      }
    }
  }, [isConnected, chainId, switchChain]);

  const handleWalletSignIn = async () => {
    resetError();

    if (!isConnected || !address) {
      const message = 'Please connect a wallet before continuing.';
      setLocalError(message);
      onError(message);
      return;
    }

    try {
      setStep('requesting');
      const nonceResponse = await fetch('/api/auth/wallet/nonce', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ address }),
      });

      if (!nonceResponse.ok) {
        throw new Error('Unable to start wallet authentication.');
      }

      const { message, nonce } = await nonceResponse.json();

      setStep('signing');
      const signature = await signMessageAsync({ message });

      const verifyResponse = await fetch('/api/auth/wallet/verify', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          address,
          signature,
          nonce,
        }),
      });


      if (!verifyResponse.ok) {
        const { error } = await verifyResponse.json();
        throw new Error(error || 'Unable to verify wallet signature.');
      }

      const targetUrl = new URL(
        safeReturnPath(redirectPath, window.location.origin),
        window.location.origin,
      );
      targetUrl.searchParams.set('_auth', 'verified');
      // Use hard navigation to ensure cookies set by API route are respected.
      window.location.href = targetUrl.toString();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Wallet authentication failed. Please try again.';
      setLocalError(message);
      onError(message);
      setStep('idle');
    }
  };

  return (
    <Stack gap="xs">
      <Text c="dimmed" size="xs" ta="center">
        Web3 wallet
      </Text>

      <Box w="100%">
        {walletUiMounted ? (
          <ConnectButton.Custom>
            {({ account, chain, mounted, openAccountModal, openChainModal, openConnectModal }) => {
              const connected = mounted && account && chain;
              const unsupported = connected && chain.unsupported;
              const label = !mounted
                ? 'Connect wallet'
                : unsupported
                  ? 'Switch network'
                  : connected
                    ? account.displayName
                    : 'Connect wallet';
              const handleClick = unsupported
                ? openChainModal
                : connected
                  ? openAccountModal
                  : openConnectModal;

              return (
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  h={36}
                  disabled={!mounted}
                  onClick={handleClick}
                >
                  {label}
                </Button>
              );
            }}
          </ConnectButton.Custom>
        ) : (
          <Button type="button" variant="outline" fullWidth h={36} disabled>
            Connect wallet
          </Button>
        )}
      </Box>

      {localError && (
        <Alert
          mt="sm"
          color="orange"
          title="Wallet sign-in failed"
          icon={<IconAlertCircle size={16} />}
          withCloseButton
          onClose={resetError}
        >
          {localError}
        </Alert>
      )}

      <Button
        onClick={handleWalletSignIn}
        loading={step !== 'idle'}
        disabled={!isConnected}
      >
        Continue with connected wallet
      </Button>

      {isConnected && (
        <Text size="xs" ta="center" c="dimmed">
          Connected as {address}
        </Text>
      )}
    </Stack>
  );
}
