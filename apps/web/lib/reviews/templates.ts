/** Mirror of `crates/reviews/src/templates.rs`. Keep the two lists in sync. */
const TEMPLATES: Record<string, { dimensions: string[]; relationships: string[] }> = {
  company: { dimensions: ["leadership", "culture", "stability", "growth"], relationships: ["employee", "former-employee", "investor", "customer", "partner"] },
  brand: { dimensions: ["trust", "quality", "consistency", "support"], relationships: ["customer", "partner"] },
  person: { dimensions: ["communication", "reliability", "expertise"], relationships: ["colleague", "manager", "report", "client", "collaborator"] },
  job: { dimensions: ["salary", "workload", "management", "benefits", "growth"], relationships: ["employee", "former-employee", "candidate"] },
  product: { dimensions: ["quality", "performance", "durability", "usability", "value"], relationships: ["customer", "owner"] },
  software: { dimensions: ["features", "reliability", "support", "pricing", "usability"], relationships: ["user", "customer"] },
  hotel: { dimensions: ["cleanliness", "location", "service", "value", "comfort"], relationships: ["guest"] },
  place: { dimensions: ["location", "atmosphere", "value"], relationships: ["visitor"] },
  food: { dimensions: ["taste", "quality", "value", "service"], relationships: ["customer"] },
  service: { dimensions: ["reliability", "delivery", "support", "value"], relationships: ["customer", "client"] },
  app: { dimensions: ["features", "reliability", "support", "pricing", "usability"], relationships: ["user"] },
  university: { dimensions: ["teaching", "facilities", "career", "community"], relationships: ["student", "alumni"] },
  crypto: { dimensions: ["technology", "team", "tokenomics", "community"], relationships: ["holder", "user", "investor"] },
  token: { dimensions: ["technology", "team", "tokenomics", "community"], relationships: ["holder", "user", "investor"] },
  protocol: { dimensions: ["technology", "security", "fees", "community"], relationships: ["user", "investor"] },
  chain: { dimensions: ["technology", "security", "fees", "ecosystem"], relationships: ["user", "investor"] },
};

const GENERIC = { dimensions: ["quality", "value"], relationships: ["customer", "user"] };

export const dimensionsFor = (kind: string) => TEMPLATES[kind.trim().toLowerCase()]?.dimensions ?? GENERIC.dimensions;

export const relationshipsFor = (kind: string) => TEMPLATES[kind.trim().toLowerCase()]?.relationships ?? GENERIC.relationships;
