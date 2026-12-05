/**
 * Chatbot scaffold flows (scaffold rebalance).
 *
 * Existing `chatbotPrompts` (now defaulting to scaffold='chatbot')
 * shipped ~942 entries from CHATBOT_DOMAINS. The plan calls for ~5%
 * chatbot share — well beyond what the original list covered. This
 * data file feeds `chatbotFlowPrompts`, producing additional chat-UI
 * scenarios via cross-product so each persona × use-case combination
 * yields a unique title shaped against the chatbot scaffold (pre-wired
 * streaming + message-list).
 *
 * Cross-product of CHATBOT_PERSONAS × CHATBOT_USE_CASES × CHATBOT_TONES
 * yields ≥ 5,000 entries. Source kept compact via flatMap.
 */

import type { ScaffoldId } from "../lib/promptTagCatalog";

export interface ChatbotFlowEntry {
  /** Title — combinatorial: "${persona} for ${useCase} (${tone})". */
  name: string;
  persona: string;
  useCase: string;
  tone: string;
  /** Domain-flavored tags inherited from the use-case. */
  tags: string[];
  scaffold: ScaffoldId;
}

// ─── Personas (30) — what the bot acts as ────────────────────────

const CHATBOT_PERSONAS: { name: string; tag: string }[] = [
  { name: "Customer Support Agent", tag: "support" },
  { name: "Sales Concierge", tag: "sales" },
  { name: "Onboarding Guide", tag: "onboarding" },
  { name: "Product Coach", tag: "education" },
  { name: "Coding Assistant", tag: "developer" },
  { name: "Code Reviewer", tag: "developer" },
  { name: "Pair-Programming Buddy", tag: "developer" },
  { name: "Writing Coach", tag: "writing" },
  { name: "Editor", tag: "writing" },
  { name: "Research Assistant", tag: "education" },
  { name: "Tutor", tag: "education" },
  { name: "Test Prep Coach", tag: "education" },
  { name: "Language Tutor", tag: "education" },
  { name: "Fitness Coach", tag: "fitness" },
  { name: "Nutrition Coach", tag: "wellness" },
  { name: "Meditation Guide", tag: "wellness" },
  { name: "Therapy Companion", tag: "wellness" },
  { name: "Sleep Coach", tag: "wellness" },
  { name: "Recipe Helper", tag: "food" },
  { name: "Sommelier", tag: "food" },
  { name: "Travel Planner", tag: "travel" },
  { name: "Itinerary Builder", tag: "travel" },
  { name: "Financial Advisor", tag: "finance" },
  { name: "Tax Helper", tag: "finance" },
  { name: "Budget Buddy", tag: "finance" },
  { name: "Legal Q&A Assistant", tag: "legal" },
  { name: "HR Helper", tag: "b2b" },
  { name: "Recruiter Assistant", tag: "b2b" },
  { name: "Interview Coach", tag: "careers" },
  { name: "Career Advisor", tag: "careers" },
];

// ─── Use cases (60) — domain the bot serves ──────────────────────

const CHATBOT_USE_CASES: { name: string; tags: string[] }[] = [
  { name: "SaaS Trial", tags: ["saas"] },
  { name: "E-commerce Store", tags: ["e-commerce"] },
  { name: "DTC Brand", tags: ["dtc"] },
  { name: "Subscription Service", tags: ["subscription"] },
  { name: "B2B Platform", tags: ["b2b"] },
  { name: "Marketplace", tags: ["marketplace"] },
  { name: "Booking Platform", tags: ["booking"] },
  { name: "Travel Booking", tags: ["travel"] },
  { name: "Hotel", tags: ["travel"] },
  { name: "Airline", tags: ["travel"] },
  { name: "Restaurant", tags: ["food"] },
  { name: "Cafe", tags: ["food"] },
  { name: "Bakery", tags: ["food"] },
  { name: "Meal Kit", tags: ["food", "subscription"] },
  { name: "Grocery Delivery", tags: ["e-commerce", "food"] },
  { name: "Fitness App", tags: ["fitness"] },
  { name: "Yoga Studio", tags: ["fitness", "wellness"] },
  { name: "Wellness App", tags: ["wellness"] },
  { name: "Meditation App", tags: ["wellness"] },
  { name: "Therapy Practice", tags: ["healthcare", "wellness"] },
  { name: "Telehealth Platform", tags: ["healthcare"] },
  { name: "Dental Practice", tags: ["healthcare"] },
  { name: "Veterinary Clinic", tags: ["healthcare", "pets"] },
  { name: "Pet Grooming", tags: ["pets", "booking"] },
  { name: "Real Estate Agency", tags: ["real-estate"] },
  { name: "Mortgage Broker", tags: ["real-estate", "finance"] },
  { name: "Insurance", tags: ["finance"] },
  { name: "Bank", tags: ["finance"] },
  { name: "Investment Platform", tags: ["finance"] },
  { name: "Crypto Exchange", tags: ["crypto", "finance"] },
  { name: "DeFi Protocol", tags: ["crypto", "defi"] },
  { name: "NFT Marketplace", tags: ["crypto", "nft"] },
  { name: "Coding Bootcamp", tags: ["education", "developer"] },
  { name: "K-12 Tutoring", tags: ["education"] },
  { name: "Language Learning", tags: ["education"] },
  { name: "Test Prep", tags: ["education"] },
  { name: "Course Platform", tags: ["education", "saas"] },
  { name: "Membership Site", tags: ["community"] },
  { name: "Community Forum", tags: ["community"] },
  { name: "Newsletter", tags: ["content"] },
  { name: "Podcast Platform", tags: ["media"] },
  { name: "Video Streaming Service", tags: ["media"] },
  { name: "Music Streaming Service", tags: ["media", "music"] },
  { name: "News Outlet", tags: ["content", "media"] },
  { name: "Blog Network", tags: ["content"] },
  { name: "Web Dev Agency", tags: ["agency", "developer"] },
  { name: "Marketing Agency", tags: ["agency"] },
  { name: "SEO Agency", tags: ["agency"] },
  { name: "Recruiting Agency", tags: ["agency", "careers"] },
  { name: "Law Firm", tags: ["legal"] },
  { name: "Accounting Firm", tags: ["finance"] },
  { name: "Property Management", tags: ["real-estate"] },
  { name: "Government Citizen Service", tags: ["government"] },
  { name: "Public Library", tags: ["nonprofit", "education"] },
  { name: "Nonprofit Foundation", tags: ["nonprofit"] },
  { name: "Faith Community", tags: ["community", "nonprofit"] },
  { name: "Sports League", tags: ["fitness", "community"] },
  { name: "Esports Organization", tags: ["gaming"] },
  { name: "Mobile Game Studio", tags: ["gaming"] },
  { name: "AI Tooling Platform", tags: ["ai", "saas"] },
];

// ─── Tones (4) — how the bot speaks ──────────────────────────────

const CHATBOT_TONES: string[] = ["Casual", "Professional", "Playful", "Empathic"];

// ─── Cross-product (30 × 60 × 4 = 7,200 raw entries) ─────────────

export const CHATBOT_FLOWS: ChatbotFlowEntry[] = CHATBOT_PERSONAS.flatMap((p) =>
  CHATBOT_USE_CASES.flatMap((u) =>
    CHATBOT_TONES.map((t) => ({
      name: `${p.name} for ${u.name} (${t})`,
      persona: p.name,
      useCase: u.name,
      tone: t,
      tags: ["chatbot", "ai-chat", p.tag, ...u.tags],
      scaffold: "chatbot" as const,
    })),
  ),
);
