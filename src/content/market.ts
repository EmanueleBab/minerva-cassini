// Market evidence shown in the Overview. Every item carries its public source;
// the same material, with more context, is in docs/MARKET.md.

export interface Evidence {
  figure: string;
  title: string;
  detail: string;
  sourceLabel: string;
  sourceUrl: string;
}

export const EVIDENCE: Evidence[] = [
  {
    figure: 'Turin, 24 Feb 2022',
    title: 'One ground-segment breach, two sectors down',
    detail:
      'The KA-SAT attack entered through a VPN at a ground management centre in Turin; tens of thousands of modems were wiped and ~5 800 German wind turbines lost remote control.',
    sourceLabel: 'Viasat incident overview',
    sourceUrl: 'https://www.viasat.com/perspectives/corporate/2022/ka-sat-network-cyber-attack-overview/',
  },
  {
    figure: '407',
    title: 'Cyber operations against the space sector in 2025',
    detail: 'Up from 124 in 2024; 183+ organisations, 139 threat actors. Observed impacts hit ground IT, ground stations and user terminals.',
    sourceLabel: 'ETH Zurich CSS via Via Satellite',
    sourceUrl: 'https://www.satellitetoday.com/cybersecurity/2026/10/14/space-sector-faced-more-than-one-cyberattack-per-day-in-2025/',
  },
  {
    figure: '≈123 000',
    title: 'Flights hit by GNSS interference, Baltic, Jan–Apr 2025',
    detail: '365 airlines affected, per Baltic states’ submission to ICAO. Timing and positioning dependencies are exposed every day.',
    sourceLabel: 'GPS World',
    sourceUrl: 'https://www.gpsworld.com/123000-flights-disrupted-by-gnss-jamming/',
  },
  {
    figure: '£1.42 bn',
    title: 'Cost of a 24-hour GNSS outage (UK)',
    detail: '£7.64 bn for seven days. Grids, telecom and finance depend on satellite timing.',
    sourceLabel: 'UK Government / London Economics',
    sourceUrl: 'https://www.gov.uk/government/publications/report-the-economic-impact-on-the-uk-of-a-disruption-to-gnss',
  },
];

export const DRIVERS: Evidence[] = [
  {
    figure: 'NIS2',
    title: 'Space ground infrastructure = essential entity',
    detail: 'Risk management, supply-chain security and ex-ante supervision already apply.',
    sourceLabel: 'ENISA NIS2 sectors',
    sourceUrl:
      'https://enisa.europa.eu/topics/cybersecurity-education/awareness-campaigns/network-and-information-systems-directive-2-nis2/files/enisa_nis2_infogr03_sectors.pdf',
  },
  {
    figure: 'EU Space Act',
    title: 'Lifecycle cyber risk assessment (proposed 2025)',
    detail: 'Risk assessment across all segments, encryption and incident-detection minimums, supply-chain duties.',
    sourceLabel: 'Skadden analysis',
    sourceUrl: 'https://www.skadden.com/insights/publications/2025/07/the-eus-new-cybersecurity-law-for-the-space-sector',
  },
  {
    figure: '2030',
    title: 'Post-quantum migration for critical infrastructure',
    detail: 'EU coordinated roadmap: start by end-2026, critical infrastructure on PQC by end-2030.',
    sourceLabel: 'European Commission',
    sourceUrl: 'https://digital-strategy.ec.europa.eu/en/news/eu-reinforces-its-cybersecurity-post-quantum-cryptography',
  },
  {
    figure: '€10.6 bn',
    title: 'IRIS² secure connectivity',
    detail: '290+ satellites, 12-year concession, governmental services targeted for 2030.',
    sourceLabel: 'ESA',
    sourceUrl: 'https://www.esa.int/Newsroom/Press_Releases/ESA_to_support_the_development_of_EU_s_secure_communication_satellites_system',
  },
];

export interface UseCase {
  who: string;
  question: string;
  answer: string;
}

export const USE_CASES: UseCase[] = [
  {
    who: 'Ground-segment & gateway operators',
    question: 'Can we prove our redundancy to the NIS2 supervisor?',
    answer: 'Dependency graph with common-cause detection, gateway/backhaul/power incidents, Pass/Fail/Unknown contracts as evidence.',
  },
  {
    who: 'Satcom integrators (IRIS² / GOVSATCOM supply chain)',
    question: 'Which architecture survives weather, outages and attacks?',
    answer: 'Side-by-side configurations on identical traffic, incidents and seed — dual-band, extra gateway, timing backup, post-quantum.',
  },
  {
    who: 'Energy & telecom operators on satcom/GNSS',
    question: 'What happens to our services if Galileo timing degrades?',
    answer: 'Real Galileo almanac, status, NAGU and receiver data drive holdover, uncertainty and service eligibility.',
  },
  {
    who: 'Security teams & crypto migration planners',
    question: 'What does ML-DSA cost on our links, and do our checks hold?',
    answer: 'Real AES-GCM / Ed25519 / ML-KEM / ML-DSA bytes; tampering, replay and revoked identities rejected and traced hop by hop.',
  },
];

export interface MarketRange {
  segment: string;
  size: string;
  growth: string;
  sourceLabel: string;
  sourceUrl: string;
}

export const MARKET: MarketRange[] = [
  {
    segment: 'Space cybersecurity (global)',
    size: 'USD 4.5–5.7 bn (2024–25)',
    growth: '9–12 % CAGR',
    sourceLabel: 'MarketsandMarkets, GMI',
    sourceUrl: 'https://www.marketsandmarkets.com/Market-Reports/space-cybersecurity-market-175849133.html',
  },
  {
    segment: 'Satellite simulators (global)',
    size: 'USD 0.8–1.2 bn (2024)',
    growth: '7–13 % CAGR',
    sourceLabel: 'Credence Research, GMI',
    sourceUrl: 'https://www.credenceresearch.com/report/satellite-simulator-market',
  },
  {
    segment: 'EU secure SATCOM data services',
    size: '> €200 m (2025)',
    growth: '→ ~€1.2 bn by 2040',
    sourceLabel: 'EUSPA EU Space Market Report',
    sourceUrl: 'https://www.euspa.europa.eu/market-report',
  },
];

/** Capability positioning from the cited public sources in docs/COMMERCIAL.md. */
export type Coverage = 'yes' | 'partial' | 'not-found';

export const CAPABILITIES = [
  'Orbit geometry & RF link budgets',
  'Packet-level routing & recovery',
  'Real cryptographic message protection (incl. post-quantum)',
  'Galileo timing dependency & holdover',
  'Threat library (DDoS, ransomware, jamming, spoofing)',
  'Service contracts & NIS2 evidence pack',
  'European official data (Copernicus, GSC, EPN)',
] as const;

export interface Positioning {
  tool: string;
  coverage: Coverage[];
  /** Public source for the competitor row; null for MINERVA (this application). */
  sourceUrl: string | null;
}

export const POSITIONING: Positioning[] = [
  {
    tool: 'Ansys STK',
    coverage: ['yes', 'not-found', 'not-found', 'not-found', 'partial', 'not-found', 'not-found'],
    sourceUrl: 'https://www.ansys.com/products/missions/ansys-stk',
  },
  {
    tool: 'ns-3 (SNS3, ns-3-leo)',
    coverage: ['partial', 'yes', 'not-found', 'not-found', 'not-found', 'not-found', 'not-found'],
    sourceUrl: 'https://indico.esa.int/event/93/contributions/3557/attachments/2837/3294/1800_Puttonen.pdf',
  },
  {
    tool: 'OMNeT++ / ESTNeT',
    coverage: ['yes', 'yes', 'not-found', 'not-found', 'not-found', 'not-found', 'not-found'],
    sourceUrl: 'https://link.springer.com/article/10.1007/s12567-020-00316-6',
  },
  {
    tool: 'Keysight NTN test bed',
    coverage: ['yes', 'partial', 'not-found', 'not-found', 'not-found', 'not-found', 'not-found'],
    sourceUrl: 'https://www.keysight.com/my/en/assets/3124-1275/application-notes/5G-Non-Terrestrial-Network-End-to-End-Testing.pdf.html',
  },
  {
    tool: 'Spirent / Keysight GNSS',
    coverage: ['partial', 'not-found', 'not-found', 'yes', 'partial', 'not-found', 'not-found'],
    sourceUrl: 'https://www.gpsworld.com/2021-simulator-buyers-guide/',
  },
  {
    tool: 'MINERVA',
    coverage: ['yes', 'yes', 'yes', 'yes', 'yes', 'yes', 'yes'],
    sourceUrl: null,
  },
];

export const BUSINESS_MODEL: Array<{ title: string; detail: string }> = [
  { title: 'Paid pilot', detail: 'Scenario of the customer’s own architecture + assessment report and evidence pack.' },
  { title: 'Annual licence', detail: 'Per team, on-premise; runs fully offline — a requirement for defence and government users.' },
  { title: 'Assessment as a service', detail: 'Recurring NIS2 / EU Space Act evidence packs as architectures change.' },
  { title: 'Later: hardware in the loop', detail: 'Couple the engine to RF channel emulators for lab validation.' },
];

export const VALIDATION_PLAN: Array<{ step: string; evidence: string; status: 'now' | 'next' | 'later' }> = [
  { step: 'CASSINI Hackathon #12 — Challenge 1', evidence: 'Jury and mentor feedback; 6 months of mentoring for the top 3', status: 'now' },
  {
    step: '10 problem interviews (NIS2 ground-segment operators, satcom integrators)',
    evidence: 'Is architecture-level resilience evidence a funded need? Who signs? Script and scoring sheet: docs/VALIDATION_KIT.md',
    status: 'next',
  },
  { step: '1–2 unpaid design partners (IRIS² / GOVSATCOM supply chain)', evidence: 'Calibration data; which reports they need', status: 'next' },
  { step: 'First paid pilot', evidence: 'Willingness to pay', status: 'later' },
];
