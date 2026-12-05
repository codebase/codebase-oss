'use client';

import { signIn as nextAuthSignIn, signOut as nextAuthSignOut } from 'next-auth/react';

declare global {
  interface Window { __intentionalNavigation?: boolean }
}

function markIntentionalNavigation() {
  window.__intentionalNavigation = true;
}

export function signInWithGoogle(callbackUrl = '/workspace') {
  markIntentionalNavigation();
  nextAuthSignIn('google', { callbackUrl });
}

export function signInWithGitHub(callbackUrl = '/workspace') {
  markIntentionalNavigation();
  nextAuthSignIn('github', { callbackUrl });
}

export function signInWithDiscord(callbackUrl = '/workspace') {
  markIntentionalNavigation();
  nextAuthSignIn('discord', { callbackUrl });
}

export function logout(callbackUrl = '/') {
  nextAuthSignOut({ callbackUrl });
}
