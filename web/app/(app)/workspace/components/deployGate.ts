/**
 * What a click on the deploy button does. A finished build that can't ship
 * yet is not a disabled button: an anonymous visitor is asked to sign in
 * (deploys belong to an account), and a free account is told deploy is a
 * paid feature before being offered the plans. Neither is dropped on
 * /pricing with no explanation.
 */
export type DeployGate = 'disabled' | 'sign-in' | 'upgrade' | 'open';

export function deployGate(input: {
  anonymous: boolean;
  qaReady: boolean;
  billingReady: boolean;
  paidFeaturesAllowed: boolean;
}): DeployGate {
  if (!input.qaReady) return 'disabled';
  if (input.anonymous) return 'sign-in';
  if (!input.billingReady) return 'disabled';
  return input.paidFeaturesAllowed ? 'open' : 'upgrade';
}

export function deployTooltip(gate: DeployGate, opts: { qaReady: boolean; baseMode: boolean }): string {
  if (gate === 'disabled') {
    return opts.qaReady ? 'Checking billing plan...' : 'Finish a successful build to enable deploy';
  }
  if (gate === 'sign-in') return 'Sign in to deploy this build';
  if (gate === 'upgrade') return 'Deploy is included on paid plans';
  return opts.baseMode ? 'Publish to Base' : 'Deploy this build';
}
