'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { trpc } from '@/lib/trpc';
import { useConvexBalance } from '@/lib/hooks/useConvex';
import { isAnonymousUser, getOrCreateAnonId } from '../utils';

export interface CreditBalance {
  creditsRemaining: number;
  planName: string;
}

export interface UseUserProfileReturn {
  identityReady: boolean;
  userId: string;
  setUserId: React.Dispatch<React.SetStateAction<string>>;
  userName: string;
  setUserName: React.Dispatch<React.SetStateAction<string>>;
  userEmail: string;
  setUserEmail: React.Dispatch<React.SetStateAction<string>>;
  creditBalance: CreditBalance | null;
  setCreditBalance: React.Dispatch<React.SetStateAction<CreditBalance | null>>;
  showCreditBlockedModal: boolean;
  setShowCreditBlockedModal: React.Dispatch<React.SetStateAction<boolean>>;
  creditBlockedReason: string;
  setCreditBlockedReason: React.Dispatch<React.SetStateAction<string>>;
}

export function useUserProfile(): UseUserProfileReturn {
  const { data: session, status } = useSession();
  const [userId, setUserId] = useState<string>(() => getOrCreateAnonId());
  const [userName, setUserName] = useState<string>('');
  const [userEmail, setUserEmail] = useState<string>('');
  const [creditBalance, setCreditBalance] = useState<CreditBalance | null>(null);
  const [showCreditBlockedModal, setShowCreditBlockedModal] = useState(false);
  const [creditBlockedReason, setCreditBlockedReason] = useState('');
  const sessionUserId = session?.user?.id || session?.user?.email;
  const identityReady = status === 'unauthenticated'
    ? isAnonymousUser(userId)
    : status === 'authenticated' && Boolean(sessionUserId) && userId === sessionUserId;

  // Sync NextAuth session to local state
  useEffect(() => {
    if (status === 'authenticated' && session?.user) {
      setUserId(session.user.id || session.user.email || getOrCreateAnonId());
      setUserName(session.user.name || '');
      setUserEmail(session.user.email || '');
    } else if (status === 'unauthenticated') {
      setUserId(getOrCreateAnonId());
      setUserName('');
      setUserEmail('');
    }
  }, [session, status]);

  // Fetch credit balance — prefer Convex (reactive) over tRPC (polling)
  const isAuthed = !isAnonymousUser(userId);
  const convexBalance = useConvexBalance(isAuthed ? userId : undefined);
  const { data: balanceData } = trpc.credits.balance.useQuery(
    undefined,
    { enabled: isAuthed && !convexBalance, retry: false },
  );

  // Sync balance data to local state (Convex takes priority)
  const activeBalance = convexBalance || balanceData;
  useEffect(() => {
    if (!activeBalance) return;
    setCreditBalance({
      creditsRemaining: activeBalance.creditsRemaining ?? 0,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- bridging Convex + tRPC balance shapes
      planName: (activeBalance as any).planName ?? (activeBalance as any).plan?.name ?? 'Free',
    });
  }, [activeBalance]);

  return {
    identityReady,
    userId, setUserId,
    userName, setUserName,
    userEmail, setUserEmail,
    creditBalance, setCreditBalance,
    showCreditBlockedModal, setShowCreditBlockedModal,
    creditBlockedReason, setCreditBlockedReason,
  };
}
