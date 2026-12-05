import { redirect } from 'next/navigation';
import { loginForwardPath } from '@/lib/authErrors';

type Param = string | string[];

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: Param; error?: Param; invite?: Param }>;
}) {
  redirect(loginForwardPath(await searchParams));
}
