# Data Processing Addendum — DRAFT (counsel review required)

**Effective date:** [DATE]
**Last updated:** [DATE]

> DRAFT SKELETON. Do not publish without review by qualified counsel. This DPA is intended for B2B customers whose use of the Service involves processing personal data of EU/UK/Swiss data subjects.

This Data Processing Addendum ("DPA") forms part of the Terms of Service ("Agreement") between [LEGAL ENTITY] ("Processor") and the customer that accepted the Agreement ("Controller"). In case of conflict, this DPA prevails over the Agreement with respect to the processing of Personal Data.

## 1. Definitions

Terms not defined here have the meanings in the GDPR (Regulation (EU) 2016/679). "Personal Data" means any data relating to an identified or identifiable natural person that is processed by Processor on behalf of Controller in connection with the Service.

## 2. Roles

- Controller determines the purposes and means of processing Personal Data.
- Processor processes Personal Data only on Controller's documented instructions, which are the Agreement, this DPA, and any other instructions given in writing.

## 3. Subject matter, nature, purpose, duration

- **Subject matter:** providing the Service.
- **Nature and purpose:** hosting, storing, transmitting, and processing Personal Data to enable Controller's authorized users to generate, preview, and deploy software artifacts via the Service.
- **Categories of data subjects:** Controller's personnel, end users, and any individuals whose data Controller submits through the Service.
- **Categories of Personal Data:** contact details, authentication identifiers, project content that may contain personal data, usage metadata.
- **Duration:** for the term of the Agreement and any applicable retention period.

## 4. Processor obligations

Processor will:
- Process Personal Data only on Controller's documented instructions unless required otherwise by applicable law.
- Ensure personnel with access are under confidentiality obligations.
- Implement appropriate technical and organizational measures as described in Annex II.
- Assist Controller, where reasonable and necessary, in responding to data subject requests (Articles 12–23 GDPR).
- Notify Controller without undue delay, and in any case within 72 hours, of a Personal Data Breach.
- On termination, at Controller's choice, delete or return all Personal Data and delete existing copies, except where retention is required by law.
- Make available to Controller all information reasonably necessary to demonstrate compliance with this DPA, including audit rights on reasonable notice and no more than once per year.

## 5. Sub-processors

- Controller authorizes Processor to engage the sub-processors listed in Annex III.
- Processor will notify Controller at least 30 days before adding a new sub-processor. Controller may object on reasonable data protection grounds; if the parties cannot resolve the objection, either party may terminate the relevant portion of the Service on written notice.
- Processor remains liable for its sub-processors' acts and omissions.

## 6. International transfers

Where Personal Data is transferred out of the EEA/UK/Switzerland to a country without an adequacy decision, the transfer is governed by the Standard Contractual Clauses (Module 2: Controller-to-Processor) incorporated into Annex IV, or another lawful transfer mechanism.

## 7. Data subject requests

Processor will, taking into account the nature of processing, assist Controller with appropriate technical and organizational measures, insofar as possible, to respond to data subject requests. Processor will not respond directly to data subject requests except at Controller's direction or as required by law.

## 8. Security

Processor implements the measures in Annex II. These are subject to continuous improvement; Processor may update them provided the update does not materially reduce the security of the Service.

## 9. Liability

Each party's liability arising out of or relating to this DPA is subject to the limitations and exclusions of liability in the Agreement.

## 10. Term and termination

This DPA takes effect on the Effective Date and terminates automatically upon termination of the Agreement.

---

## Annex I — Processing details

- **Controller:** [CUSTOMER NAME, ADDRESS]
- **Processor:** [LEGAL ENTITY, ADDRESS]
- **DPO / contact:** [privacy@domain]
- **Processing operations:** see §3.
- **Retention:** see Privacy Policy §7.

## Annex II — Technical and organizational measures

- Transport encryption (TLS 1.2+) for all external connections.
- Encryption at rest for secrets and credentials.
- Per-user authentication with OAuth / web3 signature verification.
- Role-based access control on administrative systems; access limited to personnel with a documented need.
- Sandboxed build execution to isolate user-provided code from host systems and other users.
- Centralized logging and alerting for authentication and privileged-action events.
- Regular dependency vulnerability scanning.
- Disaster recovery: [BACKUP FREQUENCY], [RTO], [RPO].
- Employee security training on an annual basis.
- Incident response plan with named owners and 72-hour breach notification target.

## Annex III — Authorized sub-processors

| Sub-processor | Purpose | Location | DPA reference |
|---|---|---|---|
| Convex | Database | US | [URL] |
| Stripe | Payment processing | US, EEA | [URL] |
| Sentry | Error monitoring | US | [URL] |
| [Hosting provider] | Application hosting | US, global | [URL] |
| Appwrite | Auth / file storage | [REGION] | [URL] |
| [LLM providers] | Model inference | US | [URL] |

## Annex IV — Standard Contractual Clauses

The EU Standard Contractual Clauses (Commission Implementing Decision (EU) 2021/914) Module Two (Controller-to-Processor) are incorporated by reference. Docking clause: not used. Option of Clause 7 (Docking clause): [YES/NO]. Option of Clause 11 (Independent resolution): [YES/NO]. Clause 17 governing law: [MEMBER STATE]. Clause 18 forum: [MEMBER STATE].

For UK transfers, the UK International Data Transfer Addendum (IDTA) to the SCCs is incorporated with the parties, key contacts, and selected options matching the above.

For Swiss transfers, the FDPIC-approved adaptations to the SCCs apply.
