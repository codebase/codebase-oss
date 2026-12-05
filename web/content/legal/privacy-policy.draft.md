# Privacy Policy — DRAFT (counsel review required)

**Effective date:** [DATE]
**Last updated:** [DATE]

> DRAFT SKELETON. Do not publish without review by qualified counsel with GDPR/CCPA/CPRA expertise.

## 1. Introduction

[LEGAL ENTITY] ("we," "us") operates [SERVICE NAME]. This Privacy Policy explains what personal data we collect, why, and your rights. It applies to users of our website, app, API, and any related services (collectively, the "Service").

## 2. Data we collect

### 2.1 Account data
- Email address, display name, profile image (if you sign in via OAuth).
- Authentication identifiers (OAuth provider ID, wallet address for web3 sign-in).
- Account preferences and settings.

### 2.2 Usage data
- Prompts, generated code, project files, and build logs you submit or generate.
- Session identifiers, device and browser metadata, IP address.
- Error reports, performance metrics (see §5).

### 2.3 Billing data
- We do not store full payment-card numbers. Stripe handles all card data; we store only the Stripe customer/subscription identifiers.
- Billing address and tax identifiers you provide to Stripe.

### 2.4 Communications
- Messages you send to support and our responses.

## 3. How we use data

- **To operate the Service:** execute your AI prompts, persist your projects, run builds, deploy artifacts.
- **To bill you:** process subscriptions, enforce usage limits, prevent fraud.
- **To improve the Service:** aggregated and de-identified analytics. We do NOT use your prompts or generated content to train our own or third-party foundation models without your separate opt-in.
- **To communicate with you:** service notifications, security alerts, and (with your consent) product updates.
- **To comply with law:** respond to lawful requests, enforce our Terms.

## 4. Legal bases (GDPR)

Where GDPR applies, we process personal data on these bases:
- **Contract** — to provide the Service you signed up for.
- **Legitimate interests** — fraud prevention, service security, product improvement, limited to the minimum data necessary.
- **Consent** — for optional marketing communications and optional analytics cookies.
- **Legal obligation** — tax, accounting, and lawful requests.

## 5. Sub-processors

We share data with the following sub-processors, each under a DPA:

| Sub-processor | Purpose | Data | Location |
|---|---|---|---|
| Convex | Primary database for user accounts, credits, project metadata | Account data, usage data | US |
| Stripe | Payment processing | Billing data, customer IDs | US, global |
| Sentry | Error monitoring | Error reports, session IDs, IP (truncated) | US |
| [Vercel / Netlify] | Application hosting | Request metadata, IP | US, global |
| Appwrite | Auth session storage, file uploads | Account data, uploaded files | [REGION] |
| [Anthropic, OpenAI, Google, etc.] | LLM inference | Prompts, generated content (see §6) | US |

An up-to-date sub-processor list lives at [URL]. We will notify active subscribers at least 30 days before adding a new sub-processor that materially changes where your data is sent.

## 6. AI model providers

When you submit a prompt, we route it to the LLM provider you selected (or the default). The provider processes your prompt to generate a response. Each provider's data-handling commitments are governed by its own terms, which we link from the in-app model picker.

- We do not retain prompts or completions for longer than needed to deliver the response and surface it in your project history, except as needed for abuse detection (up to 30 days).
- Where the provider offers a zero-retention or enterprise no-training mode, we use it by default.

## 7. Data retention

- **Account data:** retained while your account is active and for 30 days after deletion, then purged. Backups may retain data for up to 90 days.
- **Project content:** retained until you delete it or your account is deleted.
- **Billing records:** retained for [7 years] to comply with tax and accounting obligations.
- **Logs and analytics:** retained for up to 90 days unless required for fraud investigation.

## 8. Your rights (all users)

Depending on where you live, you may have the right to:
- **Access** a copy of your personal data.
- **Correct** inaccurate data.
- **Delete** your data, subject to retention obligations.
- **Port** your data to another service.
- **Object** to processing based on legitimate interests.
- **Withdraw consent** for optional processing.

To exercise these rights, email [privacy@domain]. We will respond within 30 days of verified request. Users in the EEA/UK may also lodge a complaint with their local data protection authority.

## 9. California privacy rights (CCPA / CPRA)

This section applies to California residents and supplements the rest of this Policy as required by the California Consumer Privacy Act and the California Privacy Rights Act ("CCPA/CPRA").

### 9.1 Categories of personal information

In the preceding 12 months, we have collected the following categories of personal information (as defined by the CCPA):

| CCPA Category | Examples | Source |
|---|---|---|
| A. Identifiers | Email, display name, IP address, OAuth ID, wallet address | You, OAuth providers |
| B. Personal information under Cal. Civ. Code §1798.80(e) | Name, billing address (via Stripe) | You |
| D. Commercial information | Plan tier, credit balance, transaction history | You, Stripe |
| F. Internet or electronic network activity | Browser type, session IDs, pages visited, prompts submitted | Automatic collection |
| K. Inferences drawn from the above | Usage patterns for rate limiting and fraud detection | Derived |

We do **not** collect categories C (protected classifications), E (biometric), G (geolocation beyond IP), H (sensory), I (professional/employment), J (education), or L (sensitive personal information as defined by CPRA).

### 9.2 We do not sell or share your personal information

**We do not sell your personal information.** We do not exchange personal information for monetary or other valuable consideration.

**We do not share your personal information for cross-context behavioral advertising.** We do not provide personal information to third parties for targeted advertising purposes.

Because we do not sell or share personal information, there is no need to opt out — but if our practices change, we will provide a "Do Not Sell or Share My Personal Information" link on every page of the Service before any such change takes effect.

### 9.3 Your CCPA/CPRA rights

As a California resident, you have the right to:
- **Know** what personal information we collect, use, disclose, and sell (we sell none).
- **Delete** your personal information, subject to legal exceptions.
- **Correct** inaccurate personal information.
- **Opt out of sale or sharing** — not applicable today (§9.2).
- **Limit use of sensitive personal information** — we do not collect sensitive PI as defined by CPRA.
- **Non-discrimination** — we will not deny you the Service, charge different prices, or provide a different quality of service because you exercised any CCPA/CPRA right.

### 9.4 How to submit a request

You or your authorized agent may submit a verifiable consumer request by emailing [privacy@domain] or using the in-app privacy controls on the Settings > Legal page.

We will verify your identity by matching the email on file with the requestor. If an authorized agent submits a request on your behalf, we may require:
- Written permission signed by you, or
- Proof of power of attorney.

We will respond within 45 days. If we need more time (up to an additional 45 days), we will notify you in writing.

### 9.5 Financial incentives

We offer a referral program that provides credit incentives. Participation is voluntary and you may withdraw at any time by contacting [privacy@domain]. The value of the incentive is reasonably related to the value of the data provided (referral attribution).

### 9.6 Metrics

Once per year, we will publish CCPA request metrics (requests received, complied with, denied, and median response time) at [URL].

## 10. International transfers

We may transfer your data to the United States and other jurisdictions that may not provide the same level of protection as your home country. Where required, we rely on Standard Contractual Clauses or other approved transfer mechanisms.

## 11. Security

We use industry-standard measures including transport encryption (TLS), encryption at rest for secrets (AES-256-GCM), per-user authentication, sandboxed build execution, and least-privilege access controls. No system is perfectly secure; in the event of a breach affecting your personal data, we will notify you without undue delay as required by applicable law.

## 12. Cookies and tracking

We use essential cookies (authentication, session, preferences) and, with your consent, limited analytics cookies. We do not use tracking pixels, fingerprinting, or cross-site trackers. Details and opt-out controls are in our [Cookie Policy].

## 13. Do Not Track

We honor the Global Privacy Control (GPC) signal. When we detect GPC, we treat it as a valid opt-out of any future sale or sharing of personal information (currently inapplicable per §9.2, but will be respected if our practices change).

## 14. Children

The Service is not directed to children under 13 (or 16 in the EEA/UK). We do not knowingly collect data from children under 13. If you believe a child has created an account, email [privacy@domain] and we will delete the account.

## 15. Changes

We will update this Policy from time to time. Material changes will be announced at least 30 days before taking effect via email or in-product banner.

## 16. Contact

[LEGAL ENTITY]
Privacy contact: [privacy@domain]
EU representative (if applicable): [NAME, EMAIL]
California-specific inquiries: [privacy@domain] with subject line "CCPA Request"
