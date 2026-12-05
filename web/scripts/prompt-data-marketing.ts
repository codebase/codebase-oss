/**
 * Marketing prompt templates (Group 2 of `feature-prompts-library-expansion.md`).
 *
 * Cross-product of MARKETING_VERTICALS × MARKETING_LEAVES drives the
 * `marketingPrompts` generator in `web/scripts/generate-prompts.ts`.
 * Twenty leaves × ≥ 300 verticals = 6,000+ entries before dedupe —
 * Group 2's Phase B share of the 100k library target. The per-leaf
 * floor (≥ 500 once Group 6 flips the gate) and the marketing-family
 * floor are both easily cleared.
 *
 * Scaffold defaults follow the plan: single-page funnels (seo-landing,
 * ad-campaign, lead-magnet, pricing-page, case-study-page,
 * comparison-page, waitlist-page, event-landing, roadmap-page) →
 * `vanilla`; campaign builders, dashboards, portals, and experiment /
 * loyalty / affiliate / feedback tooling → `next`.
 */

import type { ScaffoldId } from '../lib/promptTagCatalog';

export interface MarketingVertical {
  /** Human-readable subject (e.g., "SaaS Trial"). Used in titles. */
  name: string;
  /** Domain tags applied to every prompt about this vertical. */
  tags: string[];
}

export type MarketingLeaf =
  | 'seo-landing'
  | 'ad-campaign'
  | 'lead-magnet'
  | 'email-sequence'
  | 'growth-loop'
  | 'referral'
  | 'attribution-dashboard'
  | 'ab-testing'
  | 'drip-campaign'
  | 'partner-portal'
  | 'pricing-page'
  | 'case-study-page'
  | 'comparison-page'
  | 'webinar-funnel'
  | 'waitlist-page'
  | 'affiliate-program'
  | 'loyalty-program'
  | 'event-landing'
  | 'feedback-portal'
  | 'roadmap-page'
  | 'testimonial-wall'
  | 'customer-portal'
  | 'media-kit-page'
  | 'nps-dashboard'
  | 'lead-scoring-dashboard'
  | 'customer-journey-map'
  | 'social-share-suite'
  | 'brand-style-guide'
  | 'press-page'
  | 'about-us-page'
  | 'careers-page'
  | 'seo-tools-suite'
  | 'content-calendar'
  | 'influencer-portal'
  | 'ugc-collection-page'
  | 'survey-builder'
  | 'quiz-funnel'
  | 'landing-page-builder'
  | 'deliverability-monitor'
  | 'retention-cohort-dashboard';

export interface MarketingLeafSpec {
  id: MarketingLeaf;
  /** Title qualifier appended after the vertical name. */
  titleSuffix: string;
  scaffold: ScaffoldId;
  /** When true, the leaf is also tagged `growth` in addition to `marketing`. */
  growth: boolean;
  /** One-line product description. `${vertical}` is interpolated. */
  describe(vertical: string): string;
  /**
   * Body of the prompt. The caller passes `stack` (a `STACK_*` paragraph
   * picked by `stackFor(scaffold)`); the template inlines it after the
   * opening "Build…" sentence so previews render identically to other
   * generator families.
   */
  build(vertical: string, stack: string): string;
}

// ─── Verticals (90) ──────────────────────────────────────────────────
// Spread across SaaS, DTC, local services, agencies, wellness/fitness,
// education, crypto/web3, real estate/travel, fintech so the resulting
// prompts cover the marketing surface every type of operator hits.

export const MARKETING_VERTICALS: MarketingVertical[] = [
  { name: 'SaaS Trial', tags: ['saas', 'b2b'] },
  { name: 'Project Management Tool', tags: ['saas', 'b2b', 'productivity'] },
  { name: 'Time Tracking App', tags: ['saas', 'productivity'] },
  { name: 'CRM Platform', tags: ['saas', 'crm'] },
  { name: 'Email Marketing Tool', tags: ['saas', 'email'] },
  { name: 'Analytics Platform', tags: ['saas', 'analytics'] },
  { name: 'Customer Support Helpdesk', tags: ['saas', 'support'] },
  { name: 'Video Conferencing App', tags: ['saas', 'productivity'] },
  { name: 'Calendar Scheduler', tags: ['saas', 'productivity', 'booking'] },
  { name: 'Help Center Software', tags: ['saas', 'support', 'content'] },
  { name: 'DTC Skincare', tags: ['dtc', 'e-commerce', 'wellness'] },
  { name: 'DTC Coffee Roaster', tags: ['dtc', 'e-commerce', 'food'] },
  { name: 'Premium Tea Brand', tags: ['dtc', 'e-commerce', 'food'] },
  { name: 'Craft Brewery Brand', tags: ['dtc', 'food'] },
  { name: 'Artisan Chocolate Brand', tags: ['dtc', 'food'] },
  { name: 'Subscription Meal Kit', tags: ['dtc', 'subscription', 'food'] },
  { name: 'Pet Food Brand', tags: ['dtc', 'e-commerce'] },
  { name: 'Fitness Apparel Brand', tags: ['dtc', 'fitness'] },
  { name: 'Streetwear Boutique', tags: ['dtc', 'e-commerce'] },
  { name: 'Sustainable Sneaker Brand', tags: ['dtc', 'e-commerce'] },
  { name: 'Local Bakery', tags: ['local', 'food'] },
  { name: 'Italian Restaurant', tags: ['local', 'food'] },
  { name: 'Coffee Shop', tags: ['local', 'food'] },
  { name: 'Plumbing Service', tags: ['local', 'services'] },
  { name: 'HVAC Service', tags: ['local', 'services'] },
  { name: 'Roofing Contractor', tags: ['local', 'services'] },
  { name: 'Lawn Care Company', tags: ['local', 'services'] },
  { name: 'Pest Control Service', tags: ['local', 'services'] },
  { name: 'Carpet Cleaning Service', tags: ['local', 'services'] },
  { name: 'Auto Detailing Service', tags: ['local', 'services'] },
  { name: 'SEO Agency', tags: ['agency'] },
  { name: 'Branding Agency', tags: ['agency', 'creative'] },
  { name: 'PPC Marketing Agency', tags: ['agency'] },
  { name: 'Public Relations Firm', tags: ['agency', 'content'] },
  { name: 'Web Design Studio', tags: ['agency', 'creative'] },
  { name: 'Influencer Marketing Agency', tags: ['agency', 'social'] },
  { name: 'Content Studio', tags: ['agency', 'content'] },
  { name: 'Video Production Studio', tags: ['agency', 'creative', 'media'] },
  { name: 'Architecture Firm', tags: ['agency', 'creative'] },
  { name: 'Interior Design Studio', tags: ['agency', 'creative'] },
  { name: 'Personal Trainer', tags: ['fitness', 'booking'] },
  { name: 'Yoga Studio', tags: ['fitness', 'wellness'] },
  { name: 'Crossfit Gym', tags: ['fitness'] },
  { name: 'Pilates Studio', tags: ['fitness', 'wellness'] },
  { name: 'Meditation App', tags: ['wellness', 'mobile-app'] },
  { name: 'Wellness Coach', tags: ['wellness', 'booking'] },
  { name: 'Nutrition Coach', tags: ['wellness', 'healthcare'] },
  { name: 'Physical Therapy Clinic', tags: ['healthcare', 'fitness'] },
  { name: 'Dental Practice', tags: ['healthcare'] },
  { name: 'Optometry Practice', tags: ['healthcare'] },
  { name: 'Online Coding Bootcamp', tags: ['education', 'developer'] },
  { name: 'Language Learning App', tags: ['education', 'mobile-app'] },
  { name: 'Test Prep School', tags: ['education'] },
  { name: 'K-12 Tutoring Platform', tags: ['education', 'booking'] },
  { name: 'Music School', tags: ['music', 'education'] },
  { name: 'Art School', tags: ['creative', 'education'] },
  { name: 'Cooking Class Platform', tags: ['food', 'education'] },
  { name: 'Childcare Center', tags: ['community', 'booking'] },
  { name: 'Driving School', tags: ['education', 'booking'] },
  { name: 'University Continuing Education', tags: ['education'] },
  { name: 'Crypto Exchange', tags: ['crypto', 'finance'] },
  { name: 'DeFi Protocol', tags: ['crypto', 'defi'] },
  { name: 'NFT Marketplace', tags: ['crypto', 'nft'] },
  { name: 'Web3 Wallet', tags: ['crypto', 'mobile-app'] },
  { name: 'DAO Governance Tool', tags: ['crypto'] },
  { name: 'Token Launchpad', tags: ['crypto'] },
  { name: 'Crypto Tax Software', tags: ['crypto', 'finance'] },
  { name: 'Bitcoin ATM Network', tags: ['crypto', 'local'] },
  { name: 'Stablecoin Issuer', tags: ['crypto', 'finance'] },
  { name: 'Layer 2 Network', tags: ['crypto', 'developer'] },
  { name: 'Real Estate Brokerage', tags: ['real-estate'] },
  { name: 'Property Management SaaS', tags: ['saas', 'real-estate'] },
  { name: 'Mortgage Broker', tags: ['real-estate', 'finance'] },
  { name: 'Vacation Rental Manager', tags: ['real-estate', 'travel'] },
  { name: 'Co-Living Space', tags: ['real-estate', 'community'] },
  { name: 'Travel Booking App', tags: ['travel', 'booking'] },
  { name: 'Boutique Hotel', tags: ['travel', 'booking'] },
  { name: 'Adventure Tour Operator', tags: ['travel', 'booking'] },
  { name: 'Cruise Line', tags: ['travel', 'booking'] },
  { name: 'Airline Loyalty Program', tags: ['travel', 'finance'] },
  { name: 'Mobile Banking App', tags: ['finance', 'mobile-app'] },
  { name: 'Investment Robo-Advisor', tags: ['finance'] },
  { name: 'Personal Finance App', tags: ['finance', 'mobile-app'] },
  { name: 'Insurance Marketplace', tags: ['finance', 'marketplace'] },
  { name: 'Lending Platform', tags: ['finance'] },
  { name: 'Payroll Software', tags: ['saas', 'finance'] },
  { name: 'Tax Filing Service', tags: ['finance', 'saas'] },
  { name: 'Crowdfunding Platform', tags: ['finance', 'community'] },
  { name: 'Receipt Tracking App', tags: ['finance', 'productivity'] },
  { name: 'Expense Reporting App', tags: ['saas', 'productivity', 'finance'] },
  // ── Round 2 (60 more) — AI tooling, creative services, professional
  //    services, pets, sports / events, publishing, government / nonprofit
  { name: 'AI Image Generator', tags: ['ai', 'saas', 'creative'] },
  { name: 'AI Code Assistant', tags: ['ai', 'developer', 'saas'] },
  { name: 'AI Agent Platform', tags: ['ai', 'saas', 'productivity'] },
  { name: 'AI Voice Cloning Service', tags: ['ai', 'saas', 'media'] },
  { name: 'AI Translation Service', tags: ['ai', 'saas'] },
  { name: 'AI Video Editor', tags: ['ai', 'media', 'creative'] },
  { name: 'AI Resume Builder', tags: ['ai', 'careers'] },
  { name: 'AI Customer Support Tool', tags: ['ai', 'saas', 'support'] },
  { name: 'AI Sales Assistant', tags: ['ai', 'saas', 'sales'] },
  { name: 'AI Meeting Notetaker', tags: ['ai', 'saas', 'productivity'] },
  { name: 'No-Code App Builder', tags: ['saas', 'productivity', 'developer'] },
  { name: 'Form Builder SaaS', tags: ['saas', 'productivity'] },
  { name: 'Survey Tool', tags: ['saas', 'productivity'] },
  { name: 'Webinar Platform', tags: ['saas', 'events'] },
  { name: 'Podcast Hosting Service', tags: ['saas', 'media'] },
  { name: 'Newsletter Platform', tags: ['saas', 'content'] },
  { name: 'Course Platform', tags: ['saas', 'education'] },
  { name: 'Membership Site Platform', tags: ['saas', 'community'] },
  { name: 'Online Course Marketplace', tags: ['marketplace', 'education'] },
  { name: 'Community Software', tags: ['saas', 'community'] },
  { name: 'Wedding Photographer', tags: ['creative', 'booking'] },
  { name: 'Event Photographer', tags: ['creative', 'booking'] },
  { name: 'Real Estate Photographer', tags: ['creative', 'real-estate'] },
  { name: 'Drone Photography Service', tags: ['creative', 'booking'] },
  { name: 'Personal Stylist', tags: ['creative', 'booking'] },
  { name: 'Career Coach', tags: ['careers', 'booking'] },
  { name: 'Resume Writing Service', tags: ['careers', 'agency'] },
  { name: 'Job Board Platform', tags: ['saas', 'careers', 'marketplace'] },
  { name: 'Recruiting Agency', tags: ['agency', 'careers'] },
  { name: 'Staffing Agency', tags: ['agency', 'careers'] },
  { name: 'HR Consulting Firm', tags: ['agency', 'b2b'] },
  { name: 'Payroll Service Bureau', tags: ['agency', 'finance'] },
  { name: 'Bookkeeping Service', tags: ['agency', 'finance'] },
  { name: 'Tax Preparation Service', tags: ['local', 'finance'] },
  { name: 'Estate Planning Attorney', tags: ['legal', 'local'] },
  { name: 'Personal Injury Lawyer', tags: ['legal', 'local'] },
  { name: 'Family Law Practice', tags: ['legal', 'local'] },
  { name: 'Immigration Lawyer', tags: ['legal', 'local'] },
  { name: 'Notary Service', tags: ['legal', 'local'] },
  { name: 'Virtual Assistant Service', tags: ['agency', 'productivity'] },
  { name: 'Pet Daycare', tags: ['local', 'pets', 'booking'] },
  { name: 'Dog Walking Service', tags: ['local', 'pets', 'booking'] },
  { name: 'Pet Grooming Service', tags: ['local', 'pets', 'booking'] },
  { name: 'Pet Training Service', tags: ['local', 'pets', 'booking'] },
  { name: 'Mobile Vet Clinic', tags: ['local', 'pets', 'healthcare'] },
  { name: 'Animal Shelter Nonprofit', tags: ['nonprofit', 'pets'] },
  { name: 'Faith Community Center', tags: ['nonprofit', 'community'] },
  { name: 'Youth Sports League', tags: ['community', 'fitness'] },
  { name: 'Adult Sports League', tags: ['community', 'fitness'] },
  { name: 'Esports Organization', tags: ['gaming', 'community'] },
  { name: 'Streaming Channel Brand', tags: ['media', 'creator-economy'] },
  { name: 'YouTube Channel Brand', tags: ['media', 'creator-economy'] },
  { name: 'Podcast Production Studio', tags: ['agency', 'media'] },
  { name: 'Indie Book Publisher', tags: ['publishing', 'content'] },
  { name: 'Audiobook Production Studio', tags: ['agency', 'media'] },
  { name: 'Music Festival', tags: ['events', 'music'] },
  { name: 'Conference Series', tags: ['events', 'b2b'] },
  { name: 'Government Citizen Service', tags: ['government', 'community'] },
  { name: 'Public Library Program', tags: ['nonprofit', 'community', 'education'] },
  { name: 'Climate Tech Startup', tags: ['climate', 'b2b'] },
  { name: 'Solar Installation Service', tags: ['climate', 'local', 'services'] },
  // ── Round 3 (150 more) — vertical SaaS, hospitality, retail,
  //    healthcare specialties, sports / recreation, manufacturing /
  //    B2B, gaming, climate, more AI niches, public sector, household
  //    services. Bumps Group 2 production toward its Phase B share
  //    (≈ 6,000) of the 100k library target.
  // — Vertical SaaS (30) —
  { name: 'Construction Project SaaS', tags: ['saas', 'b2b', 'construction'] },
  { name: 'Field Service SaaS', tags: ['saas', 'b2b', 'services'] },
  { name: 'Trucking Dispatch SaaS', tags: ['saas', 'logistics'] },
  { name: 'Last-Mile Delivery SaaS', tags: ['saas', 'logistics'] },
  { name: 'Restaurant POS Platform', tags: ['saas', 'food'] },
  { name: 'Salon Booking SaaS', tags: ['saas', 'beauty', 'booking'] },
  { name: 'Spa Booking SaaS', tags: ['saas', 'wellness', 'booking'] },
  { name: 'Boutique Hotel SaaS', tags: ['saas', 'travel'] },
  { name: 'Property Inspection SaaS', tags: ['saas', 'real-estate'] },
  { name: 'Vacation Rental SaaS', tags: ['saas', 'real-estate', 'travel'] },
  { name: 'Auto Repair Shop SaaS', tags: ['saas', 'services'] },
  { name: 'Fleet Management SaaS', tags: ['saas', 'logistics'] },
  { name: 'Warehouse Management SaaS', tags: ['saas', 'logistics'] },
  { name: 'Inventory SaaS for Retailers', tags: ['saas', 'retail'] },
  { name: 'POS for Coffee Shops', tags: ['saas', 'food'] },
  { name: 'Veterinary Practice SaaS', tags: ['saas', 'healthcare', 'pets'] },
  { name: 'Medical Billing SaaS', tags: ['saas', 'healthcare'] },
  { name: 'Telehealth Platform', tags: ['saas', 'healthcare'] },
  { name: 'Mental Health Practice SaaS', tags: ['saas', 'healthcare'] },
  { name: 'Physiotherapy Booking SaaS', tags: ['saas', 'healthcare', 'booking'] },
  { name: 'Dental Practice SaaS', tags: ['saas', 'healthcare'] },
  { name: 'Optometry Practice SaaS', tags: ['saas', 'healthcare'] },
  { name: 'Law Firm Practice SaaS', tags: ['saas', 'legal'] },
  { name: 'Accounting Firm SaaS', tags: ['saas', 'finance'] },
  { name: 'CPA Workflow SaaS', tags: ['saas', 'finance'] },
  { name: 'School Administration SaaS', tags: ['saas', 'education'] },
  { name: 'University ERP Suite', tags: ['saas', 'education'] },
  { name: 'Nonprofit CRM Suite', tags: ['saas', 'nonprofit'] },
  { name: 'Faith Org Management SaaS', tags: ['saas', 'community', 'nonprofit'] },
  { name: 'Government Constituent SaaS', tags: ['saas', 'government'] },
  // — DTC (20) —
  { name: 'Cold Brew Coffee Brand', tags: ['dtc', 'food'] },
  { name: 'Sparkling Water Brand', tags: ['dtc', 'food'] },
  { name: 'Hot Sauce Brand', tags: ['dtc', 'food'] },
  { name: 'Specialty Olive Oil Brand', tags: ['dtc', 'food'] },
  { name: 'Plant-Based Snack Brand', tags: ['dtc', 'food', 'wellness'] },
  { name: 'Protein Bar Brand', tags: ['dtc', 'food', 'fitness'] },
  { name: 'Electrolyte Powder Brand', tags: ['dtc', 'fitness', 'wellness'] },
  { name: 'Sleep Supplement Brand', tags: ['dtc', 'wellness'] },
  { name: 'Beauty Subscription Brand', tags: ['dtc', 'subscription', 'beauty'] },
  { name: 'Sustainable Cosmetics Brand', tags: ['dtc', 'beauty'] },
  { name: 'Indie Fragrance Brand', tags: ['dtc', 'beauty'] },
  { name: 'Mens Grooming Brand', tags: ['dtc', 'beauty'] },
  { name: 'Eyewear DTC Brand', tags: ['dtc', 'fashion'] },
  { name: 'Childrens Toy Brand', tags: ['dtc', 'family'] },
  { name: 'Smart Home Hardware Brand', tags: ['dtc', 'tech'] },
  { name: 'EV Charger Brand', tags: ['dtc', 'climate', 'tech'] },
  { name: 'Indoor Garden Kit Brand', tags: ['dtc', 'home', 'climate'] },
  { name: 'Bike Brand', tags: ['dtc', 'fitness'] },
  { name: 'Camping Gear Brand', tags: ['dtc', 'outdoor'] },
  { name: 'Surf Brand', tags: ['dtc', 'outdoor'] },
  // — Hospitality + Local services (20) —
  { name: 'Wine Bar', tags: ['local', 'food'] },
  { name: 'Cocktail Lounge', tags: ['local', 'food'] },
  { name: 'Brewpub', tags: ['local', 'food'] },
  { name: 'Whiskey Bar', tags: ['local', 'food'] },
  { name: 'Speakeasy', tags: ['local', 'food'] },
  { name: 'Boutique Cafe', tags: ['local', 'food'] },
  { name: 'Food Truck Brand', tags: ['local', 'food'] },
  { name: 'Catering Company', tags: ['local', 'food', 'booking'] },
  { name: 'Locksmith Service', tags: ['local', 'services'] },
  { name: 'Electrician Service', tags: ['local', 'services'] },
  { name: 'Glazier Service', tags: ['local', 'services'] },
  { name: 'Painting Contractor', tags: ['local', 'services'] },
  { name: 'Window Cleaning Service', tags: ['local', 'services'] },
  { name: 'Power Washing Service', tags: ['local', 'services'] },
  { name: 'Junk Removal Service', tags: ['local', 'services'] },
  { name: 'Snow Removal Service', tags: ['local', 'services'] },
  { name: 'Tree Trimming Service', tags: ['local', 'services'] },
  { name: 'Landscape Design Studio', tags: ['local', 'creative'] },
  { name: 'Pool Service Company', tags: ['local', 'services'] },
  { name: 'Solar Cleaning Service', tags: ['local', 'climate', 'services'] },
  // — Retail (10) —
  { name: 'Independent Bookstore', tags: ['retail', 'local'] },
  { name: 'Comic Book Shop', tags: ['retail', 'local'] },
  { name: 'Record Store', tags: ['retail', 'local', 'music'] },
  { name: 'Plant Shop', tags: ['retail', 'local'] },
  { name: 'Toy Store', tags: ['retail', 'local'] },
  { name: 'Game Store', tags: ['retail', 'local', 'gaming'] },
  { name: 'Vintage Clothing Store', tags: ['retail', 'local', 'fashion'] },
  { name: 'Sneaker Store', tags: ['retail', 'local', 'fashion'] },
  { name: 'Stationery Shop', tags: ['retail', 'local'] },
  { name: 'Craft Supply Store', tags: ['retail', 'local', 'creative'] },
  // — Healthcare specialties (10) —
  { name: 'Cardiology Clinic', tags: ['healthcare'] },
  { name: 'Dermatology Clinic', tags: ['healthcare'] },
  { name: 'Pediatric Clinic', tags: ['healthcare'] },
  { name: 'Womens Health Clinic', tags: ['healthcare'] },
  { name: 'Mens Health Clinic', tags: ['healthcare'] },
  { name: 'Sleep Clinic', tags: ['healthcare'] },
  { name: 'Allergy and Immunology Clinic', tags: ['healthcare'] },
  { name: 'Concierge Medicine Practice', tags: ['healthcare'] },
  { name: 'Urgent Care Center', tags: ['healthcare', 'local'] },
  { name: 'Hospice and Palliative Care', tags: ['healthcare'] },
  // — Sports / recreation (10) —
  { name: 'Running Club', tags: ['fitness', 'community'] },
  { name: 'Cycling Team', tags: ['fitness', 'community'] },
  { name: 'Climbing Gym', tags: ['fitness', 'local'] },
  { name: 'Surf School', tags: ['fitness', 'local', 'travel'] },
  { name: 'Ski School', tags: ['fitness', 'travel', 'booking'] },
  { name: 'Boxing Gym', tags: ['fitness', 'local'] },
  { name: 'Triathlon Club', tags: ['fitness', 'community'] },
  { name: 'Disc Golf League', tags: ['fitness', 'community'] },
  { name: 'Recreational Soccer League', tags: ['fitness', 'community'] },
  { name: 'Pickleball Club', tags: ['fitness', 'community'] },
  // — Manufacturing / B2B (10) —
  { name: 'Industrial Equipment Manufacturer', tags: ['manufacturing', 'b2b'] },
  { name: 'Contract Manufacturer', tags: ['manufacturing', 'b2b'] },
  { name: 'Custom Apparel Manufacturer', tags: ['manufacturing', 'b2b', 'fashion'] },
  { name: 'Promotional Products Supplier', tags: ['manufacturing', 'b2b'] },
  { name: 'Packaging Supplier', tags: ['manufacturing', 'b2b'] },
  { name: 'Industrial IoT Vendor', tags: ['saas', 'b2b', 'manufacturing'] },
  { name: 'Robotics Integrator', tags: ['b2b', 'manufacturing', 'tech'] },
  { name: '3D Printing Service Bureau', tags: ['manufacturing', 'b2b'] },
  { name: 'PCB Assembly Service', tags: ['manufacturing', 'b2b'] },
  { name: 'Wholesale Distributor', tags: ['b2b', 'logistics'] },
  // — Gaming (5) —
  { name: 'Indie Game Studio', tags: ['gaming', 'creative'] },
  { name: 'Mobile Game Studio', tags: ['gaming', 'mobile-app'] },
  { name: 'Game Publisher', tags: ['gaming', 'publishing'] },
  { name: 'Tabletop Game Publisher', tags: ['gaming', 'publishing'] },
  { name: 'Game Server Hosting', tags: ['gaming', 'saas'] },
  // — Climate / sustainability (10) —
  { name: 'Carbon Offset Marketplace', tags: ['climate', 'marketplace'] },
  { name: 'Recycling Pickup Service', tags: ['climate', 'local', 'services'] },
  { name: 'Composting Subscription', tags: ['climate', 'subscription'] },
  { name: 'Heat Pump Installer', tags: ['climate', 'local', 'services'] },
  { name: 'Insulation Service', tags: ['climate', 'local', 'services'] },
  { name: 'Battery Storage Installer', tags: ['climate', 'local', 'services'] },
  { name: 'EV Charging Network', tags: ['climate', 'tech'] },
  { name: 'Green Energy Brokerage', tags: ['climate', 'finance'] },
  { name: 'Sustainable Packaging Brand', tags: ['climate', 'manufacturing', 'b2b'] },
  { name: 'Reforestation Nonprofit', tags: ['climate', 'nonprofit'] },
  // — Tech / AI niches (10) —
  { name: 'AI Customer Research Tool', tags: ['ai', 'saas', 'b2b'] },
  { name: 'AI Personal Tutor App', tags: ['ai', 'education', 'mobile-app'] },
  { name: 'AI Medical Scribe', tags: ['ai', 'healthcare', 'saas'] },
  { name: 'AI Legal Research Tool', tags: ['ai', 'legal', 'saas'] },
  { name: 'AI Financial Planner', tags: ['ai', 'finance'] },
  { name: 'AI Marketing Copywriter', tags: ['ai', 'saas'] },
  { name: 'AI SEO Audit Tool', tags: ['ai', 'saas'] },
  { name: 'AI Inbox Assistant', tags: ['ai', 'saas', 'productivity'] },
  { name: 'AI Procurement Assistant', tags: ['ai', 'saas', 'b2b'] },
  { name: 'AI Compliance Monitor', tags: ['ai', 'saas', 'b2b'] },
  // — Public sector / nonprofit (10) —
  { name: 'City Permit Service Portal', tags: ['government', 'local'] },
  { name: 'County Tax Portal', tags: ['government', 'local'] },
  { name: 'School District Portal', tags: ['government', 'education'] },
  { name: 'Public Transit App', tags: ['government', 'mobile-app'] },
  { name: 'Election Information Portal', tags: ['government', 'community'] },
  { name: 'Emergency Alert Service', tags: ['government', 'community'] },
  { name: 'Food Bank Nonprofit', tags: ['nonprofit', 'community'] },
  { name: 'Homeless Outreach Nonprofit', tags: ['nonprofit', 'community'] },
  { name: 'Mental Health Nonprofit', tags: ['nonprofit', 'healthcare'] },
  { name: 'Disaster Relief Nonprofit', tags: ['nonprofit', 'community'] },
  // — Creator economy / household services (15) —
  { name: 'Twitch Creator Brand', tags: ['creator-economy', 'media'] },
  { name: 'TikTok Creator Brand', tags: ['creator-economy', 'media'] },
  { name: 'Substack Newsletter Author', tags: ['creator-economy', 'content'] },
  { name: 'Patreon Creator Brand', tags: ['creator-economy', 'subscription'] },
  { name: 'OnlyFans-style Creator Brand', tags: ['creator-economy', 'subscription'] },
  { name: 'Indie Filmmaker Brand', tags: ['creator-economy', 'media'] },
  { name: 'Online Course Creator', tags: ['creator-economy', 'education'] },
  { name: 'Coaching Practice', tags: ['creator-economy', 'booking'] },
  { name: 'Cleaning Concierge Service', tags: ['local', 'services'] },
  { name: 'Personal Chef Service', tags: ['local', 'food', 'booking'] },
  { name: 'Babysitting Service', tags: ['local', 'services', 'booking'] },
  { name: 'Senior Care Service', tags: ['local', 'healthcare', 'services'] },
  { name: 'Home Organization Service', tags: ['local', 'services', 'booking'] },
  { name: 'Errand Running Service', tags: ['local', 'services'] },
  { name: 'Personal Concierge Service', tags: ['local', 'services'] },
];

// ─── Leaves (10) ─────────────────────────────────────────────────────

export const MARKETING_LEAVES: MarketingLeafSpec[] = [
  {
    id: 'seo-landing',
    titleSuffix: 'SEO Landing Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `High-intent ${v} SEO landing page with hero, benefits, FAQ, and structured-data hooks.`,
    build: (v, stack) =>
      `Build a search-optimized landing page for ${v.toLowerCase()}. ${stack}

Features:
- Hero section with keyword-targeted H1, supporting subhead, and primary CTA above the fold
- Trust strip with logos, ratings, or stat counters
- Three-column benefit cards using semantic icons and outcome-led copy
- Long-form content section with H2/H3 hierarchy supporting the target keyword cluster
- FAQ accordion with schema.org FAQPage-ready structure
- Comparison or pricing table where commercial intent applies
- Final CTA banner with risk-reversal language and a conversion-optimized button

SEO: single H1, semantic landmarks, meta description placeholder, OpenGraph + Twitter cards, JSON-LD block. Lighthouse-ready: optimized image tags, lazy-loading, no render-blocking JS.

Design: clean modern layout, generous whitespace, scroll-triggered fade-ins, sticky-header navigation, mobile-first responsive.`,
  },
  {
    id: 'ad-campaign',
    titleSuffix: 'Ad Campaign Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} ad-campaign landing page sized for paid traffic with one focused conversion goal.`,
    build: (v, stack) =>
      `Build a paid-traffic landing page for ${v.toLowerCase()} matched to the ad creative. ${stack}

Features:
- Single-purpose hero matching the ad: headline-hook, social proof, single CTA
- One conversion goal with no exit links beyond the CTA and footer essentials
- Inline form (email + name) or click-through to checkout, depending on funnel
- Social-proof carousel (testimonials, recognizable logos, ratings)
- Risk-reversal section: guarantee, refund policy, no-credit-card-required signal
- UTM-aware copy block that surfaces the matched ad's promise verbatim
- Conversion-event hook placeholder (GTM dataLayer push, Plausible event)

Conversion: above-fold CTA, sticky CTA on mobile, form auto-focus, instant validation, one-tap submit.

Design: bold focused layout that mirrors ad creative, brand color emphasis, mobile-first, fast first paint.`,
  },
  {
    id: 'lead-magnet',
    titleSuffix: 'Lead Magnet Funnel',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} lead-magnet page with content offer, opt-in form, and thank-you handoff.`,
    build: (v, stack) =>
      `Build a lead-magnet funnel page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with content offer (ebook, guide, checklist, template) and value-stacked subheadline
- Inline opt-in form: email + first name, GDPR consent checkbox, instant inline validation
- Three-step "what you'll learn" preview list with iconography
- Author/credentials block to establish authority
- Testimonials specific to the lead-magnet's outcome
- Auto-download or thank-you redirect on submit, plus calendar add for follow-up
- Honeypot anti-spam field and reCAPTCHA placeholder

Conversion: form auto-focus, single CTA above fold, no exit links, optional exit-intent overlay with a localStorage suppress flag.

Design: trust-forward, content-preview imagery, ebook/guide cover mockup, mobile-first responsive.`,
  },
  {
    id: 'email-sequence',
    titleSuffix: 'Email Sequence Builder',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} lifecycle email sequence builder with step editor, preview, and per-step analytics.`,
    build: (v, stack) =>
      `Build an email-sequence builder for ${v.toLowerCase()} marketing teams. ${stack}

Features:
- Sequence canvas with vertical step list (welcome, nurture, sales, re-engage)
- Step editor with subject, preview text, rich + plain-text body, delay configuration, segment filter
- Visual timing graph showing days/hours between steps
- Variable insertion (first name, company, last action) with merge-tag preview
- A/B variant editor per step with traffic-split slider
- Test-send to internal addresses with rendered preview (inbox, dark mode, mobile)
- Sequence performance pane: open / click / reply / unsubscribe / conversion per step
- Activation toggle with audit trail of pause/resume

Routing: /sequences (list), /sequences/[id]/edit, /sequences/[id]/analytics, /sequences/[id]/preview, /templates.

Design: builder aesthetic with left-rail step list, center preview, right config panel. Mobile preview with collapsible analytics drawer.`,
  },
  {
    id: 'growth-loop',
    titleSuffix: 'Growth Loop Tracker',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} growth-loop tracker mapping acquisition, activation, retention, referral, and reacquisition.`,
    build: (v, stack) =>
      `Build a growth-loop tracking application for ${v.toLowerCase()} growth teams. ${stack}

Features:
- Loop diagram visualizer (acquisition → activation → retention → referral → reacquisition)
- Per-step instrumentation: event mapping, conversion math, cohort filter
- Loop ROI calculator: cost per acquisition, payback time, implied LTV
- Experiment log mapped to each loop step with hypothesis, variant, primary metric, ship/kill outcome
- Ideas backlog with ICE/RICE scoring and assignee
- Loop-health summary cards: north-star, conversion bottleneck, declining segments
- Insights digest emailed weekly to subscribed stakeholders

Routing: /loops, /loops/[id], /loops/[id]/experiments, /backlog, /digest. Auth gate for editor vs viewer.

Design: ops-center palette, dense charts, mobile-first cards with drill-down.`,
  },
  {
    id: 'referral',
    titleSuffix: 'Referral Program Page',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} referral program with sharable links, referrer dashboard, and admin payout tooling.`,
    build: (v, stack) =>
      `Build a referral program management app for ${v.toLowerCase()}. ${stack}

Features:
- Public referral landing page with sharable link, social share buttons, value-prop
- Authenticated referrer dashboard: invite count, conversions, rewards earned, payout history
- Admin console for program rules, reward tiers, fraud flags, manual approve/reject
- Sharable assets: custom code, deep-link generator, copy-to-clipboard share text, OpenGraph card builder
- Reward configuration: percentage / flat / credit / tiered ladder with eligibility rules
- Anti-fraud: device fingerprint, self-referral block, IP/email proximity alerts
- Webhook integration for delivering rewards to billing or fulfillment

Routing: /refer (public), /refer/dashboard, /admin/program, /admin/fraud, /admin/payouts.

Design: friendly social proof on the public page, admin pane with table-heavy data, mobile share-first design.`,
  },
  {
    id: 'attribution-dashboard',
    titleSuffix: 'Attribution Dashboard',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} marketing attribution dashboard with channel breakdown, paths, and model toggling.`,
    build: (v, stack) =>
      `Build a marketing attribution dashboard for ${v.toLowerCase()} growth teams. ${stack}

Features:
- Channel revenue and conversion table with first-touch, last-touch, linear, time-decay, and position-based models toggleable
- Path-to-conversion sankey showing top funnel paths and drop-offs
- Campaign-level breakout with cost, revenue, ROAS, payback, and incrementality stub
- UTM auditor surfacing missing/conflicting tags across recent visits
- Cohort viewer comparing channels by retention and LTV
- Custom segment builder (channel × persona × geo × device)
- CSV/BigQuery export of any view; scheduled email digest

Routing: /attribution (overview), /attribution/channels, /attribution/paths, /attribution/cohorts, /attribution/utm-audit.

Design: dense BI aesthetic, dark-mode default for analyst use, mobile-friendly summary cards.`,
  },
  {
    id: 'ab-testing',
    titleSuffix: 'A/B Testing Console',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} A/B testing console with experiment list, variant editor, results, and SDK snippets.`,
    build: (v, stack) =>
      `Build an A/B testing console for ${v.toLowerCase()} growth experiments. ${stack}

Features:
- Experiments list with status (draft / running / shipped / killed), primary metric, exposed users, statistical significance
- New-experiment wizard: hypothesis, variant copy, traffic split, sample-size estimator, primary + guardrail metrics
- Variant editor with side-by-side preview and traffic-allocation slider
- Results pane: conversion lift, CI bounds, p-value, sequential testing flag, segment breakouts
- Guardrail metric monitor with auto-pause on regression
- SDK snippet generator (web, iOS, Android, server)
- Audit log of every variant ship/kill decision

Routing: /experiments, /experiments/new, /experiments/[id], /experiments/[id]/results, /sdk.

Design: experiment-tool aesthetic with status pills, charts that render confidence intervals, mobile read-only summary.`,
  },
  {
    id: 'drip-campaign',
    titleSuffix: 'Drip Campaign Manager',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} drip-campaign manager with visual flow builder, audience editor, and analytics.`,
    build: (v, stack) =>
      `Build a drip-campaign manager for ${v.toLowerCase()} lifecycle marketing. ${stack}

Features:
- Campaign list with funnel stage (top / middle / bottom), audience, status, last performance snapshot
- Builder with visual flow canvas (entry trigger → wait → email → branch → exit)
- Branching by audience attribute (engaged vs cold), with re-entry rules and cooldown
- Per-step email composer with template library, dynamic merge tags, render preview
- Audience segment editor with attribute filters and saved-segment reuse
- Campaign analytics: enrollment, step-by-step conversion, unsubscribes, complaint rate
- Sandbox mode: replay against a synthetic audience to validate timing

Routing: /campaigns, /campaigns/[id]/builder, /campaigns/[id]/audience, /campaigns/[id]/analytics, /sandbox.

Design: flow-canvas aesthetic, drag handles for steps, mobile read-only analytics cards.`,
  },
  {
    id: 'partner-portal',
    titleSuffix: 'Partner Portal',
    scaffold: 'next',
    growth: false,
    describe: (v) =>
      `${v} partner portal with deal registration, co-marketing assets, and commission tracking.`,
    build: (v, stack) =>
      `Build a partner portal for ${v.toLowerCase()} channel partners. ${stack}

Features:
- Partner login with role-based access (admin, sales rep, marketing, finance)
- Deal-registration form with duplicate-deal detection and pipeline-stage tracking
- Co-marketing asset library: logos, decks, one-pagers, banners, email templates with version control
- Lead-handoff flow: partner submits, MDF/SPIFF rules calculated, internal owner assigned
- Commission dashboard: pipeline value, won deals, accrued payout, payout history with statements
- Training and certification tracker with progress bars and badges
- Announcement feed and resource search

Routing: /partner/login, /partner/deals, /partner/assets, /partner/commissions, /partner/training, /admin/partners.

Design: business-portal aesthetic, dense table+forms, mobile-friendly read access for partners on the go.`,
  },
  // ── Round 2 (10 more) ────────────────────────────────────────────
  {
    id: 'pricing-page',
    titleSuffix: 'Pricing Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} pricing page with tiered comparison, FAQ, and conversion-optimized CTA.`,
    build: (v, stack) =>
      `Build a pricing page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with billing-cadence toggle (monthly / annual / by-seat) showing savings on the longer plan
- Three or four pricing cards with tier name, headline price, feature list, and a "Most Popular" highlight
- Feature comparison matrix with checkmarks across tiers and per-feature footnotes for limits and add-ons
- Buying-committee trust strip: customer logos, ratings, and one tier-anchored testimonial
- FAQ accordion covering billing, cancellation, refunds, team plans, and enterprise contact
- Final CTA banner with risk-reversal language and the recommended tier preselected
- Currency switcher with localStorage memory and an explicit tax/VAT footnote

Conversion: tier preselect via URL query, no-credit-card-required signal, sticky CTA on scroll, one-tap upgrade flow, exit-intent overlay with discount code (suppress flag in localStorage).

Design: bold tier emphasis with brand accent on "Most Popular", scannable matrix, mobile cards stack vertically with sticky CTA bar.`,
  },
  {
    id: 'case-study-page',
    titleSuffix: 'Case Study Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} case study page with customer story, metrics, pull quotes, and a download CTA.`,
    build: (v, stack) =>
      `Build a single-page customer case study for ${v.toLowerCase()}. ${stack}

Features:
- Hero with customer name, logo, headline result (e.g., "+42% conversion"), and a brand-accent image
- At-a-glance metrics strip: three to five outcome numbers with short labels
- Narrative body with structured sections (Background → Challenge → Solution → Results)
- Pull-quote callouts with customer name, role, and headshot, set typographically apart
- Inline screenshot gallery with captions describing what the reader is seeing
- Related-content rail linking to two adjacent case studies and the marketing-site solution page
- "Download as PDF" CTA and a primary "Talk to sales" CTA, both pinned in a sticky footer on scroll

Conversion: no left-rail navigation that competes with the CTA, lazy-loaded media, all primary CTAs trigger the same lead form.

Design: editorial layout with strong typography, generous reading width, mobile-first responsive, scroll-triggered fade-ins on metric cards.`,
  },
  {
    id: 'comparison-page',
    titleSuffix: 'Comparison Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} comparison page positioning the product head-to-head against a named competitor.`,
    build: (v, stack) =>
      `Build a competitor-comparison landing page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with side-by-side logos, a single-sentence positioning headline, and one primary CTA
- Comparison matrix listing capabilities with checkmarks, partial marks, and red X's where the competitor falls short
- "Why teams switch" section with three short reasons backed by customer quotes
- Migration-confidence panel: import tooling, data parity guarantees, and a typical timeline
- Pricing comparison band showing the better value at the same tier, with all-in pricing footnote
- Objection-handling FAQ covering the three most common reasons buyers hesitate to switch
- Final CTA banner offering a free migration consultation or trial with no credit card

Conversion: schema.org Product comparison structured data, single primary CTA repeated three times, no exit links beyond the footer essentials, sticky mobile CTA.

Design: balanced two-column layout with a brand accent on the favored side, clean tabular comparison, mobile turns into stacked cards with toggle.`,
  },
  {
    id: 'webinar-funnel',
    titleSuffix: 'Webinar Funnel',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} webinar funnel with registration, reminder workflow, live room, and replay gate.`,
    build: (v, stack) =>
      `Build an end-to-end webinar funnel for ${v.toLowerCase()}. ${stack}

Features:
- Registration page with date, host bios, agenda, and a one-field email-first opt-in
- Confirmation page with calendar add buttons (Google / Outlook / iCal) and share-with-colleague block
- Reminder workflow stub for T-1 day, T-1 hour, and "we're live now" emails
- Live room with embedded video, real-time Q&A, polls, and an offer panel that unlocks at the host's cue
- Replay page gated behind an email submit, with chapter markers and a sales-conversation CTA
- Admin console listing past webinars, attendance rates, replay views, and primary-metric conversion
- UTM-aware copy that surfaces the matched ad's promise verbatim on the registration page

Routing: /webinars (list), /webinars/[slug] (registration), /webinars/[slug]/confirm, /webinars/[slug]/live, /webinars/[slug]/replay, /admin/webinars.

Design: event-marketing aesthetic with countdown to start time, generous typography on the registration page, focus-mode in the live room hiding non-essential chrome.`,
  },
  {
    id: 'waitlist-page',
    titleSuffix: 'Waitlist Page',
    scaffold: 'vanilla',
    growth: true,
    describe: (v) =>
      `${v} pre-launch waitlist page with email capture, social proof counter, and viral referral hook.`,
    build: (v, stack) =>
      `Build a pre-launch waitlist page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with product name, one-sentence value prop, and email-only opt-in with inline validation
- Animated counter showing total waitlist members, smoothing in fake-but-plausible decimal increments
- Three-card "what to expect" preview using simple iconography
- Founder note with a face, a short paragraph, and a signature for credibility
- Post-submit success state showing the user's queue position and a unique referral link
- Referral-leaderboard rail showing the top movers without exposing personal info
- Footer with social, press, and contact essentials only — no nav competing for the CTA

Conversion: no exit links above the fold, post-submit share-to-Twitter / share-to-Farcaster CTAs prefilled with the user's referral link, queue-jumping incentive copy.

Design: bold pre-launch aesthetic, single brand accent, large headlines, mobile-first with sticky email field.`,
  },
  {
    id: 'affiliate-program',
    titleSuffix: 'Affiliate Program Console',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} affiliate program with affiliate dashboard, payout flow, and admin compliance tooling.`,
    build: (v, stack) =>
      `Build an affiliate program management app for ${v.toLowerCase()}. ${stack}

Features:
- Public affiliate landing page with commission terms, conversion examples, and a sign-up form
- Affiliate dashboard: clicks, conversions, EPC, lifetime earnings, recent payouts, current cookie window
- Asset library with banners, deep-link generator, prewritten email and social copy, and brand-safety guidelines
- Admin compliance console: payout approvals, fraud signals (self-attribution, ad arbitrage), TOS strikes
- Tier ladder editor: percentage / flat / hybrid commissions with eligibility rules and grandfathered partners
- Tax & payout flow: W-9 / W-8 collection, payout method (bank / PayPal / Wise), threshold rule
- Webhook integration into billing for posting commission events when an affiliate-attributed deal closes

Routing: /affiliate (public), /affiliate/dashboard, /affiliate/assets, /affiliate/payouts, /admin/affiliates, /admin/payout-runs.

Design: pro-tool aesthetic with table-heavy admin views, friendly trust-forward affiliate landing, mobile-friendly read access for partners checking earnings on the go.`,
  },
  {
    id: 'loyalty-program',
    titleSuffix: 'Loyalty Program Dashboard',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} customer loyalty program with points engine, tier ladder, and redemption catalog.`,
    build: (v, stack) =>
      `Build a customer loyalty program app for ${v.toLowerCase()}. ${stack}

Features:
- Customer dashboard showing points balance, current tier, progress to next tier, and recent earning activity
- Earning rules engine: per-purchase, per-action (review, referral, signup), birthday bonuses, multipliers
- Redemption catalog: discounts, swag, experiences, and partner perks with stock and per-customer limits
- Tier ladder visualizer: silver / gold / platinum (or named) with benefits, qualification windows, and roll-down rules
- Admin console: rule editor, fraud flags, audit trail of any manual point adjustments
- Email and push notification triggers tied to milestones (tier crossed, points expiring, new redemption available)
- Reporting: program ROI, repeat-purchase lift, redemption rate, member breakage

Routing: /loyalty (customer dashboard), /loyalty/redeem, /loyalty/tiers, /admin/loyalty/rules, /admin/loyalty/redemptions, /admin/loyalty/reports.

Design: friendly customer-facing aesthetic with progress rings and badges, dense admin views with tables and filter chips, mobile-first customer experience.`,
  },
  {
    id: 'event-landing',
    titleSuffix: 'Event Landing Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} single-page event landing with agenda, speakers, and ticket CTA.`,
    build: (v, stack) =>
      `Build a single-page event landing site for ${v.toLowerCase()}. ${stack}

Features:
- Hero with event name, dates, location (or virtual badge), and a primary "Reserve your spot" CTA
- Agenda block with grouped sessions, times, tracks, and clickable speaker links
- Speakers grid with headshot, name, title, company, and a one-line bio with a per-speaker modal for full bio
- Sponsors strip with tiered placement (platinum / gold / silver) and a "Sponsor this event" inline link
- Venue / virtual logistics block with map embed, parking, accessibility notes, or platform requirements
- FAQ accordion covering refunds, code of conduct, dress code, dietary restrictions, and travel
- Sticky bottom-bar CTA on mobile with countdown to start time and remaining-seats badge

Conversion: countdown timer, scarcity messaging tied to remaining seats, single primary CTA repeated three times, prefilled UTM-aware copy when arriving from paid traffic.

Design: editorial event aesthetic with strong typography, brand-accent treatment on dates and venue, mobile-first responsive with a parallax hero banner.`,
  },
  {
    id: 'feedback-portal',
    titleSuffix: 'Customer Feedback Portal',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} customer feedback portal with idea submission, voting, status tracking, and roadmap link.`,
    build: (v, stack) =>
      `Build a customer feedback portal for ${v.toLowerCase()}. ${stack}

Features:
- Public board with idea cards: title, description, vote count, status badge, comment count
- Submit-an-idea form with category picker, attachment upload, duplicate-detection autosuggest
- Per-idea page with full description, voting, threaded comments, and "subscribe to updates" toggle
- Roadmap view linking ideas grouped by status (Under review / Planned / In progress / Shipped)
- Admin moderation tools: merge duplicates, mark spam, change status with auto-notification to subscribers
- Customer auth via passkey or magic link so votes are unique without creating account friction
- API webhook for product teams to ingest top-voted ideas into Linear / Jira backlogs

Routing: /feedback, /feedback/[id], /feedback/submit, /feedback/roadmap, /admin/feedback, /admin/feedback/spam.

Design: trust-forward customer-facing pages with clean cards, dense admin moderation views, mobile-first vote UX.`,
  },
  {
    id: 'roadmap-page',
    titleSuffix: 'Public Roadmap Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} public product roadmap with status columns, search, and per-item detail.`,
    build: (v, stack) =>
      `Build a public product roadmap page for ${v.toLowerCase()}. ${stack}

Features:
- Three-or-four-column board: Recently shipped / In progress / Planned / Exploring
- Item cards with title, short description, target quarter, impact tag, and an "interest" up-vote
- Per-item modal with full description, screenshots, related changelog entries, and a subscribe toggle
- Search and tag filter across all items, with deep-linkable URL params
- Newsletter signup CTA so visitors can opt into roadmap updates without creating an account
- Last-updated timestamp on the page header so visitors know how stale the data is
- Empty-state copy for each column that explains what the column represents and how items move

Conversion: roadmap items act as a soft lead-capture surface — every modal repeats the newsletter CTA; primary above-the-fold CTA still points to product trial.

Design: clean board aesthetic with restrained color palette, tag chips with consistent semantic colors, mobile collapses columns into accordion-style stacks.`,
  },
  // ── Round 3 (20 more) — push Group 2 toward its 100k share ───────
  {
    id: 'testimonial-wall',
    titleSuffix: 'Testimonial Wall',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} testimonial wall with filterable customer quotes, video clips, and submit-your-own form.`,
    build: (v, stack) =>
      `Build a testimonial wall page for ${v.toLowerCase()}. ${stack}

Features:
- Masonry grid of quote cards with avatar, name, title, company, source badge (Twitter, G2, email)
- Filter chips by use case, industry, role, and quote length so visitors find their analog
- Video clip cards with autoplay-on-hover muted preview and full lightbox playback
- "Submit a testimonial" form for verified customers with consent checkbox and rights release
- Embed-as-quote action that copies a clean blockquote with attribution to clipboard
- Trust strip above the wall: aggregate ratings (G2, Capterra, App Store) with deep links

Conversion: every fifth card is a CTA card matching the visitor's filter context; sticky bottom-bar CTA on mobile.

Design: gallery-first aesthetic, generous whitespace, restrained typography, scroll-triggered fade-ins on cards, mobile-first responsive.`,
  },
  {
    id: 'customer-portal',
    titleSuffix: 'Customer Portal',
    scaffold: 'next',
    growth: false,
    describe: (v) =>
      `${v} customer self-service portal with account, billing, support, and product usage views.`,
    build: (v, stack) =>
      `Build a customer self-service portal for ${v.toLowerCase()}. ${stack}

Features:
- Authenticated home with account summary, current plan, recent activity, and outstanding actions
- Billing tab: invoices, payment methods, plan change with proration preview, tax/VAT settings
- Support tab: ticket list, new ticket form, knowledge-base search, status badges, SLA timers
- Product-usage tab with feature-adoption chart, seat breakdown, and limit-utilization meters
- Notifications center with email / in-app toggles per event category
- Audit log of recent account changes and admin actions, exportable as CSV

Routing: /portal (home), /portal/billing, /portal/support, /portal/usage, /portal/notifications, /portal/audit.

Design: business-portal aesthetic with restrained color palette, dense table+forms, mobile-friendly read-first views, sticky support-search header.`,
  },
  {
    id: 'media-kit-page',
    titleSuffix: 'Media Kit Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} media kit with downloadable logos, brand colors, fact sheet, and press contact.`,
    build: (v, stack) =>
      `Build a press / media kit page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with one-paragraph "about" boilerplate and a primary "Download full kit (zip)" button
- Logos block: light, dark, mono, square, horizontal — each with copy-PNG and copy-SVG actions
- Brand colors palette with hex / RGB / HSL copy buttons and accessibility-pair callouts
- Typography block listing primary and secondary fonts with download links where licensable
- Founders / spokespeople grid with high-resolution headshots and short bios
- Fact sheet card: founding year, headcount, funding to date, customers, key milestones
- Press contact form and direct email mailto with subject prefilled

Conversion: friction-free downloads (no email gate), one-click full kit zip, SEO-friendly structured data with Organization + Brand schema.

Design: editorial press-page aesthetic, clean typography, download chips with copy-and-download dual actions, mobile-first.`,
  },
  {
    id: 'nps-dashboard',
    titleSuffix: 'NPS Dashboard',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} NPS measurement dashboard with score trend, segment breakdown, and verbatim explorer.`,
    build: (v, stack) =>
      `Build an NPS measurement dashboard for ${v.toLowerCase()}. ${stack}

Features:
- Headline NPS score with trend chart and 90-day rolling average
- Promoter / passive / detractor distribution chart with click-through to filtered verbatims
- Segment breakdown by plan, persona, geo, tenure with the ability to favorite a saved segment
- Verbatim explorer with sentiment-coded snippets, search, and tag-by-theme bulk actions
- Driver-analysis chart correlating numeric features (tenure, usage, ticket count) with score
- Survey scheduler with cadence (rolling, post-event), audience filter, and reminder rules

Routing: /nps (overview), /nps/segments, /nps/verbatims, /nps/drivers, /nps/surveys, /admin/nps.

Design: BI ops aesthetic, dense charts with confidence shading, mobile shows headline number plus key drivers and verbatim feed.`,
  },
  {
    id: 'lead-scoring-dashboard',
    titleSuffix: 'Lead Scoring Dashboard',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} lead-scoring dashboard with model editor, queue view, and SDR routing rules.`,
    build: (v, stack) =>
      `Build a lead-scoring dashboard for ${v.toLowerCase()} sales / growth teams. ${stack}

Features:
- Score model editor: weighted attributes (firmographic, behavioral, intent) with version history
- Hot-leads queue with filterable score ranges, last-action recency, and one-click claim
- Routing rules: round-robin, owner-by-territory, fallback, with dry-run preview
- Per-lead drill-down: score timeline, contributing signals, contact history, deal-stage status
- A/B model comparison view to test new scoring weights against the live model on holdout traffic
- Reporting: lead-to-MQL, MQL-to-SQL, MQL-to-closed-won, score-tier conversion comparison

Routing: /leads, /leads/[id], /leads/queue, /leads/model, /leads/routing, /leads/reports.

Design: pro sales-tool aesthetic, dense tables with sticky filters, mobile-friendly read mode for reps in the field.`,
  },
  {
    id: 'customer-journey-map',
    titleSuffix: 'Customer Journey Map',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} customer journey mapping app with stage editor, touchpoint inventory, and friction tracker.`,
    build: (v, stack) =>
      `Build a customer journey-mapping app for ${v.toLowerCase()}. ${stack}

Features:
- Horizontal journey canvas with stages (Awareness → Consideration → Evaluation → Purchase → Onboarding → Adoption → Advocacy)
- Per-stage touchpoint cards with channel, owner, KPI, and linked artifacts (campaign, page, doc)
- Friction tracker overlay surfacing drop-off rates from analytics tied to each stage
- Persona switcher to compare journeys across two or three buyer types side by side
- Comment threads on each touchpoint for cross-functional collaboration with @mentions
- Export to PDF and to a slide deck for executive readouts

Routing: /journeys, /journeys/[id], /journeys/[id]/personas, /journeys/[id]/friction, /journeys/[id]/exports.

Design: ops-tool aesthetic with horizontal-scroll canvas, status-coded stage backgrounds, mobile collapses journey into a vertical timeline.`,
  },
  {
    id: 'social-share-suite',
    titleSuffix: 'Social Share Suite',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} social share kit with on-brand image generator, copy library, and scheduling stub.`,
    build: (v, stack) =>
      `Build a social share suite for ${v.toLowerCase()} marketing teams. ${stack}

Features:
- Image generator producing on-brand social cards in IG / X / LinkedIn / TikTok aspect ratios
- Template library with editable headline, subhead, and CTA matching brand tokens
- Copy library: prewritten captions, hashtag bundles, and reply-thread starters per channel
- Schedule view with calendar grid and per-channel preview (no live posting required for the prompt)
- Collaboration mode with @mentions, approvals, and a publish-ready checklist
- Export presets: PNG, MP4 (for animated cards), and copy-ready captions to clipboard

Routing: /social, /social/templates, /social/library, /social/calendar, /social/exports.

Design: studio-tool aesthetic with WYSIWYG card editor, brand-token sidebar, mobile read mode showing the calendar and approvals queue.`,
  },
  {
    id: 'brand-style-guide',
    titleSuffix: 'Brand Style Guide',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} public brand style guide with logo system, palette, type scale, and voice guidelines.`,
    build: (v, stack) =>
      `Build a public brand style guide page for ${v.toLowerCase()}. ${stack}

Features:
- Hero introducing the brand promise, voice, and link to download the master kit
- Logo system block: variants with clear-space rules, minimum sizes, and copy / download per asset
- Color palette block with hex / RGB / HSL copy buttons and contrast pairs against text colors
- Typography block showing scale (display, h1–h4, body, small) with live size preview and font links
- Voice and tone block with Do-vs-Don't examples and an editable voice slider (formal ↔ playful)
- Component sample block with live buttons, inputs, cards, and badges that mirror the brand tokens

Conversion: this page doubles as recruiting / partner trust signal — final block links to careers and partnerships.

Design: editorial-design aesthetic with anchor-link sidebar, large readable swatches, mobile collapses to a single-column scroll with section anchors.`,
  },
  {
    id: 'press-page',
    titleSuffix: 'Press Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} newsroom page with press releases, coverage list, and embargo-aware contact form.`,
    build: (v, stack) =>
      `Build a press / newsroom page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with one-line company narrative and primary "Press contact" CTA
- Press release feed with date, headline, dek, and per-release detail page (or modal)
- Coverage list showing publication logos, headlines, dates, and outbound link with rel="noopener"
- Awards strip pulling logo + year + award name in a horizontally scrollable rail
- Spokesperson cards with bio and high-resolution headshot download
- Press inquiry form with embargo-aware fields, deadline picker, and confirmation copy

Conversion: structured data with NewsArticle schema on each release, OpenGraph cards optimized for sharing on X.

Design: newsroom aesthetic with restrained typography, generous whitespace, mobile-first stacked layout.`,
  },
  {
    id: 'about-us-page',
    titleSuffix: 'About Us Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} about-us page with origin story, mission, team grid, and investors.`,
    build: (v, stack) =>
      `Build a company about-us page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with mission statement, founding date, and a primary CTA pointing to product or jobs
- Origin story block written in narrative paragraphs with embedded photos and timeline milestones
- Mission and values block with three to five named values, each with a one-paragraph rationale
- Team grid with headshots, names, roles, and per-person social links — filterable by office
- Investors / backers block listing logos with hover-state quote callouts
- Final CTA mirroring the hero — usually "Join us" linking to /careers — repeated in the footer

Conversion: secondary CTAs in the team and values blocks pointing to /careers and /press.

Design: editorial brand-page aesthetic with large typography, generous whitespace, parallax hero photo, mobile-first responsive.`,
  },
  {
    id: 'careers-page',
    titleSuffix: 'Careers Page',
    scaffold: 'vanilla',
    growth: false,
    describe: (v) =>
      `${v} careers page with mission, benefits grid, open roles list, and one-click apply CTA.`,
    build: (v, stack) =>
      `Build a careers page for ${v.toLowerCase()}. ${stack}

Features:
- Hero with team mission, hiring philosophy, and a primary "See open roles" CTA
- Benefits grid: health, equity, learning budget, parental leave, time off, hybrid policy
- Culture block with photos / video and a short narrative about how the team works
- Open roles list grouped by team / location / employment type with search and filter
- Per-role detail page (or modal) with description, requirements, hiring process, and apply button
- Final block introducing recruiting contact and a no-current-fit talent network signup

Conversion: clean ATS deep links, structured data with JobPosting schema on each role page.

Design: bright modern recruiting aesthetic, photography-forward, mobile-first with sticky search-roles bar.`,
  },
  {
    id: 'seo-tools-suite',
    titleSuffix: 'SEO Tools Suite',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} SEO tools dashboard with site audit, keyword tracker, and content opportunity scanner.`,
    build: (v, stack) =>
      `Build an SEO tools suite for ${v.toLowerCase()} marketing teams. ${stack}

Features:
- Site audit run with crawl status, error categories (broken links, missing meta, slow pages), and per-page detail
- Keyword tracker showing rank by keyword, trend chart, search volume, and click-through rate
- Content opportunity scanner highlighting topics with high traffic potential and low current coverage
- Backlink monitor: new / lost links with referring domain, anchor, and authority score
- Competitor tracker comparing visibility share against named competitors over time
- Action queue prioritizing fixes by estimated traffic lift with one-click Jira / Linear export

Routing: /seo (overview), /seo/audit, /seo/keywords, /seo/opportunities, /seo/backlinks, /seo/competitors, /seo/actions.

Design: SEO-tool aesthetic with green / red status indicators, dense data tables, mobile-friendly summary cards with drill-down.`,
  },
  {
    id: 'content-calendar',
    titleSuffix: 'Content Calendar',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} editorial content calendar with monthly grid, status workflow, and analytics overlay.`,
    build: (v, stack) =>
      `Build an editorial content calendar app for ${v.toLowerCase()}. ${stack}

Features:
- Month grid with content cards color-coded by status (idea / drafting / review / scheduled / published)
- Item editor with brief, owner, channel, target keyword, due date, and approval chain
- Drag-and-drop rescheduling with conflict detection and automatic owner notification
- Analytics overlay turning each card into a results card after publish (views, conversions, share lift)
- Pillar / theme view grouping cards by topic cluster with target-keyword coverage map
- Workflow filters by team, channel, persona, and content type with saved-view presets

Routing: /calendar, /calendar/[year]/[month], /calendar/items/[id], /calendar/pillars, /calendar/analytics.

Design: editorial newsroom aesthetic, clean grid with rounded cards, mobile read mode collapses to weekly accordion.`,
  },
  {
    id: 'influencer-portal',
    titleSuffix: 'Influencer Portal',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} influencer marketing portal with creator CRM, campaign briefs, and payout flow.`,
    build: (v, stack) =>
      `Build an influencer marketing portal for ${v.toLowerCase()}. ${stack}

Features:
- Creator CRM with profiles, audience size, niche tags, past collaborations, and pricing notes
- Campaign briefs with deliverable checklist, approval workflow, and embed kit (links, hashtags, codes)
- Outreach inbox with templated DMs, follow-up scheduler, and reply-rate analytics
- Performance dashboard with reach, engagement, conversions, and CPM / CPA per creator
- Payout flow with milestone-based releases, contract-on-file confirmation, and 1099 prep
- Library of past campaign assets for re-use and benchmarking

Routing: /creators, /creators/[id], /campaigns, /campaigns/[id], /campaigns/[id]/payouts, /admin/contracts.

Design: pro influencer-tool aesthetic, social-network density, mobile read access for partnerships managers on the go.`,
  },
  {
    id: 'ugc-collection-page',
    titleSuffix: 'UGC Collection Page',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} user-generated content collection page with submission form, moderation queue, and embeddable feed.`,
    build: (v, stack) =>
      `Build a user-generated content collection page for ${v.toLowerCase()}. ${stack}

Features:
- Public submission form for photos, videos, quotes with tag, consent checkbox, and rights release
- Moderation queue for admins with approve / reject / hide and bulk-approve verified-customer items
- Public-facing UGC gallery filterable by tag, channel of origin, and content type
- Embeddable widget snippet with size / theme presets that any product page can drop in
- Per-item attribution card showing creator avatar, name, and source link with rel="noopener"
- Hashtag-aggregator stub that ingests Instagram / TikTok mentions awaiting consent confirmation

Routing: /ugc, /ugc/submit, /ugc/[id], /admin/ugc, /admin/ugc/queue, /embed/ugc.

Design: gallery-first public face with masonry grid, restrained admin moderation aesthetic, mobile-first submission flow.`,
  },
  {
    id: 'survey-builder',
    titleSuffix: 'Survey Builder',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} survey builder with branching logic, response viewer, and exportable insights.`,
    build: (v, stack) =>
      `Build a survey builder app for ${v.toLowerCase()} customer-research teams. ${stack}

Features:
- Survey editor with question types (single, multi, scale, NPS, open-text, file upload) and per-question logic
- Branching rules with skip-logic visualizer to keep complex flows debuggable
- Live preview pane sized for desktop / mobile / embedded modes with theme switcher
- Distribution: shareable link, QR code, embed snippet, and email-trigger stub
- Response viewer with per-question summary charts and per-respondent timeline
- Insights export with CSV, PDF report, and "send to BI tool" webhook stub

Routing: /surveys, /surveys/[id]/edit, /surveys/[id]/preview, /surveys/[id]/responses, /surveys/[id]/insights.

Design: builder aesthetic with question-type palette, drag handles, mobile read-only response view.`,
  },
  {
    id: 'quiz-funnel',
    titleSuffix: 'Quiz Funnel',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} quiz-based lead funnel with branching questions, recommendation engine, and email capture.`,
    build: (v, stack) =>
      `Build a quiz-based lead funnel for ${v.toLowerCase()}. ${stack}

Features:
- Quiz editor for branching questions with images, answer-weight tuning, and required-question rules
- Live progress indicator and back-button protection so respondents don't lose progress
- Personalized recommendation engine mapping answer combinations to product / plan / content suggestions
- Email-capture step with reminder copy explaining what the recommendation will unlock
- Result page with the recommendation, a primary CTA, and "share your result" social card
- Analytics showing funnel drop-off per question, completion rate, and conversion per recommendation

Routing: /quiz, /quiz/[slug], /quiz/[slug]/result, /admin/quizzes, /admin/quizzes/[id]/analytics.

Design: friendly mobile-first quiz aesthetic with one question per screen, brand-accent progress bar, scroll-locked transitions between steps.`,
  },
  {
    id: 'landing-page-builder',
    titleSuffix: 'Landing Page Builder',
    scaffold: 'next',
    growth: false,
    describe: (v) =>
      `${v} landing page builder with block library, theme editor, and publish-to-domain flow.`,
    build: (v, stack) =>
      `Build a landing page builder app for ${v.toLowerCase()} marketing teams. ${stack}

Features:
- Block library with hero, features, testimonials, pricing, FAQ, CTA, and footer presets
- Drag-and-drop canvas with snap guides, multi-block selection, and undo/redo
- Theme editor exposing color tokens, type scale, spacing, and dark-mode pairings
- Per-page SEO panel: title, meta description, OG image, structured-data toggles
- A/B variant editor with traffic-split slider and per-variant analytics
- Publish-to-domain flow with custom-domain DNS hinting and instant rollback to last shipped version

Routing: /pages, /pages/[id]/edit, /pages/[id]/seo, /pages/[id]/variants, /pages/[id]/publish, /admin/themes.

Design: page-builder aesthetic with left block palette, center canvas, right config panel, mobile preview toggles between breakpoints.`,
  },
  {
    id: 'deliverability-monitor',
    titleSuffix: 'Email Deliverability Monitor',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} email deliverability monitoring app with seed-list inbox placement, DMARC, and bounce trends.`,
    build: (v, stack) =>
      `Build an email deliverability monitoring app for ${v.toLowerCase()} marketing teams. ${stack}

Features:
- Seed-list inbox-placement test results across major mailbox providers with pass / fail status
- DMARC / SPF / DKIM monitor showing current alignment, recent failures, and policy timeline
- Bounce trends chart with categorization (hard, soft, spam complaint, blocked) and example messages
- Domain reputation score from major sender services with trend and threshold alerts
- Suppression-list editor and audit trail for unsubscribes / complaints / hard-bounces
- Alerting rules for placement drops, DMARC misalignment, or reputation degradation

Routing: /deliverability, /deliverability/inbox, /deliverability/auth, /deliverability/bounces, /deliverability/reputation, /admin/alerts.

Design: ops-monitoring aesthetic with red / amber / green status, dense charts, mobile shows headline scores plus alerts.`,
  },
  {
    id: 'retention-cohort-dashboard',
    titleSuffix: 'Retention Cohort Dashboard',
    scaffold: 'next',
    growth: true,
    describe: (v) =>
      `${v} retention cohort dashboard with weekly / monthly heatmaps, churn drivers, and saved segments.`,
    build: (v, stack) =>
      `Build a retention cohort dashboard for ${v.toLowerCase()} growth teams. ${stack}

Features:
- Cohort heatmap (signup-week × week-since-signup) showing retention percentages with color scale
- Toggle between weekly, monthly, and quarterly cohort granularity with persisted preference
- Segment switcher comparing cohorts by plan, persona, geo, or marketing source side by side
- Churn-driver panel listing the top correlated signals (low-usage, missed onboarding, support tickets)
- Forward-looking churn-risk list flagging high-value accounts trending downward
- Saved segments library with sharable links and Slack-digest scheduling

Routing: /retention, /retention/cohorts, /retention/drivers, /retention/risk, /retention/segments, /retention/digests.

Design: BI ops aesthetic with dense heatmap centerpiece, dark-mode default for analyst use, mobile shows summary cards with one heatmap drill-down.`,
  },
];
