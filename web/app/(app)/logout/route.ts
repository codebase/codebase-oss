import { NextResponse } from 'next/server';

// NextAuth handles session cleanup via signOut() on the client side.
// This route exists as a fallback redirect target.
export async function GET() {
  return NextResponse.redirect(new URL('/', process.env.AUTH_URL || 'https://codebase.design'));
}
