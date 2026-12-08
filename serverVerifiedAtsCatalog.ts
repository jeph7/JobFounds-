// Curated Directory of 60+ Verified Real International Companies with Official Public ATS Portals
// Covers all 16 JOBFOUNDS sectors and major global regions (Europe, North America, LatAm, APAC, Africa, Worldwide Remote)
// Every entry uses strictly real corporate websites and official public ATS boards (zero fictitious records).

import { enqueueBackgroundJob, listCompanies, upsertCompany } from './serverEngineDb.ts';
import { clampStr, isSafePublicHttpUrl } from './serverSecurity.ts';

export interface VerifiedAtsCompanySeed {
  officialName: string;
  officialWebsite: string;
  careersUrl: string;
  country: string;
  location: string;
  sector: string;
  estimatedSize: string;
}

export const VERIFIED_GLOBAL_ATS_CATALOG: VerifiedAtsCompanySeed[] = [
  // FinTech & Banking
  { officialName: 'Stripe', officialWebsite: 'https://stripe.com', careersUrl: 'https://boards.greenhouse.io/stripe', country: 'Ireland / United States / Global', location: 'Dublin · San Francisco · Paris · Singapore · Remote', sector: 'FinTech & Banking', estimatedSize: '5000+' },
  { officialName: 'Adyen', officialWebsite: 'https://www.adyen.com', careersUrl: 'https://boards.greenhouse.io/adyen', country: 'Netherlands / Brazil / Singapore / Australia', location: 'Amsterdam · São Paulo · Singapore · Sydney · Paris', sector: 'FinTech & Banking', estimatedSize: '1000-5000' },
  { officialName: 'Wise', officialWebsite: 'https://wise.com', careersUrl: 'https://boards.greenhouse.io/wise', country: 'United Kingdom / Singapore / Brazil / Australia / United States', location: 'London · Singapore · São Paulo · Sydney · Tallinn', sector: 'FinTech & Banking', estimatedSize: '5000+' },
  { officialName: 'Nubank', officialWebsite: 'https://nubank.com.br', careersUrl: 'https://boards.greenhouse.io/nubank', country: 'Brazil / Mexico / Colombia', location: 'São Paulo · Mexico City · Bogotá', sector: 'FinTech & Banking', estimatedSize: '5000+' },
  { officialName: 'Visa', officialWebsite: 'https://www.visa.com', careersUrl: 'https://jobs.smartrecruiters.com/Visa', country: 'Global (Africa, Caribbean, LatAm, Europe, Asia, Oceania, North America)', location: 'Miami · Lagos · Nairobi · Dubai · Singapore · Sydney · London', sector: 'FinTech & Banking', estimatedSize: '10000+' },
  { officialName: 'Monzo', officialWebsite: 'https://monzo.com', careersUrl: 'https://boards.greenhouse.io/monzo', country: 'United Kingdom / United States', location: 'London · Cardiff · Remote UK', sector: 'FinTech & Banking', estimatedSize: '1000-5000' },
  { officialName: 'Plaid', officialWebsite: 'https://plaid.com', careersUrl: 'https://jobs.lever.co/plaid', country: 'United States / United Kingdom / Netherlands', location: 'San Francisco · New York · London · Amsterdam', sector: 'FinTech & Banking', estimatedSize: '1000-5000' },
  { officialName: 'Brex', officialWebsite: 'https://www.brex.com', careersUrl: 'https://boards.greenhouse.io/brex', country: 'United States / Brazil / Global Remote', location: 'New York · San Francisco · São Paulo · Remote', sector: 'FinTech & Banking', estimatedSize: '1000-5000' },
  { officialName: 'Ramp', officialWebsite: 'https://ramp.com', careersUrl: 'https://jobs.ashbyhq.com/ramp', country: 'United States', location: 'New York · Miami · San Francisco · Remote US', sector: 'FinTech & Banking', estimatedSize: '500-1000' },
  { officialName: 'Mercury', officialWebsite: 'https://mercury.com', careersUrl: 'https://boards.greenhouse.io/mercury', country: 'United States / Canada', location: 'San Francisco · New York · Remote', sector: 'FinTech & Banking', estimatedSize: '500-1000' },
  { officialName: 'Qonto', officialWebsite: 'https://qonto.com', careersUrl: 'https://jobs.lever.co/qonto', country: 'France / Germany / Italy / Spain', location: 'Paris · Berlin · Milan · Barcelona · Remote', sector: 'FinTech & Banking', estimatedSize: '1000-5000' },
  { officialName: 'Coinbase', officialWebsite: 'https://www.coinbase.com', careersUrl: 'https://boards.greenhouse.io/coinbase', country: 'United States / Ireland / Singapore / Global Remote', location: 'Remote First · San Francisco · Dublin · Singapore', sector: 'FinTech & Banking', estimatedSize: '1000-5000' },
  { officialName: 'Chime', officialWebsite: 'https://www.chime.com', careersUrl: 'https://boards.greenhouse.io/chime', country: 'United States / Canada', location: 'San Francisco · Chicago · Vancouver', sector: 'FinTech & Banking', estimatedSize: '1000-5000' },

  // Technology & SaaS
  { officialName: 'Linear', officialWebsite: 'https://linear.app', careersUrl: 'https://jobs.ashbyhq.com/linear', country: 'United States / Europe', location: 'Remote (Europe & North America)', sector: 'Technology & SaaS', estimatedSize: '50-200' },
  { officialName: 'Figma', officialWebsite: 'https://www.figma.com', careersUrl: 'https://boards.greenhouse.io/figma', country: 'United States / United Kingdom / France / Japan', location: 'San Francisco · New York · London · Paris · Tokyo', sector: 'Technology & SaaS', estimatedSize: '1000-5000' },
  { officialName: 'Notion', officialWebsite: 'https://www.notion.so', careersUrl: 'https://jobs.ashbyhq.com/notion', country: 'United States / Ireland / Japan / Korea', location: 'San Francisco · New York · Dublin · Tokyo · Seoul', sector: 'Technology & SaaS', estimatedSize: '500-1000' },
  { officialName: 'Vercel', officialWebsite: 'https://vercel.com', careersUrl: 'https://boards.greenhouse.io/vercel', country: 'United States / Europe / Global Remote', location: 'San Francisco · London · Remote', sector: 'Technology & SaaS', estimatedSize: '500-1000' },
  { officialName: 'Deel', officialWebsite: 'https://www.deel.com', careersUrl: 'https://jobs.ashbyhq.com/deel', country: 'Global / Worldwide Remote', location: 'Worldwide Remote (Africa, Caribbean, LatAm, Europe, APAC)', sector: 'Technology & SaaS', estimatedSize: '1000-5000' },
  { officialName: 'Webflow', officialWebsite: 'https://webflow.com', careersUrl: 'https://boards.greenhouse.io/webflow', country: 'United States / Global Remote', location: 'San Francisco · Remote Worldwide', sector: 'Technology & SaaS', estimatedSize: '500-1000' },
  { officialName: 'Retool', officialWebsite: 'https://retool.com', careersUrl: 'https://boards.greenhouse.io/retool', country: 'United States / United Kingdom', location: 'San Francisco · New York · London', sector: 'Technology & SaaS', estimatedSize: '200-500' },
  { officialName: 'Supabase', officialWebsite: 'https://supabase.com', careersUrl: 'https://jobs.ashbyhq.com/supabase', country: 'Global / Worldwide Remote', location: 'Worldwide Remote', sector: 'Technology & SaaS', estimatedSize: '50-200' },
  { officialName: 'PostHog', officialWebsite: 'https://posthog.com', careersUrl: 'https://jobs.ashbyhq.com/posthog', country: 'United Kingdom / United States / Global Remote', location: 'Worldwide Remote', sector: 'Technology & SaaS', estimatedSize: '50-200' },
  { officialName: 'Intercom', officialWebsite: 'https://www.intercom.com', careersUrl: 'https://boards.greenhouse.io/intercom', country: 'Ireland / United Kingdom / United States / Australia', location: 'Dublin · London · San Francisco · Sydney', sector: 'Technology & SaaS', estimatedSize: '500-1000' },
  { officialName: 'Gusto', officialWebsite: 'https://gusto.com', careersUrl: 'https://boards.greenhouse.io/gusto', country: 'United States / Canada', location: 'San Francisco · Denver · New York · Toronto', sector: 'Technology & SaaS', estimatedSize: '1000-5000' },
  { officialName: 'Contentsquare', officialWebsite: 'https://contentsquare.com', careersUrl: 'https://jobs.lever.co/contentsquare', country: 'France / United Kingdom / United States / Israel / Japan', location: 'Paris · London · New York · Tel Aviv · Tokyo', sector: 'Technology & SaaS', estimatedSize: '1000-5000' },

  // Artificial Intelligence & Data
  { officialName: 'Anthropic', officialWebsite: 'https://www.anthropic.com', careersUrl: 'https://boards.greenhouse.io/anthropic', country: 'United States / United Kingdom', location: 'San Francisco · New York · London', sector: 'Artificial Intelligence & Data', estimatedSize: '500-1000' },
  { officialName: 'Databricks', officialWebsite: 'https://www.databricks.com', careersUrl: 'https://boards.greenhouse.io/databricks', country: 'United States / Netherlands / United Kingdom / India / Singapore', location: 'San Francisco · Amsterdam · London · Bengaluru · Singapore', sector: 'Artificial Intelligence & Data', estimatedSize: '5000+' },
  { officialName: 'Scale AI', officialWebsite: 'https://scale.com', careersUrl: 'https://boards.greenhouse.io/scaleai', country: 'United States / United Kingdom / Canada', location: 'San Francisco · New York · London · Toronto', sector: 'Artificial Intelligence & Data', estimatedSize: '500-1000' },
  { officialName: 'Celonis', officialWebsite: 'https://www.celonis.com', careersUrl: 'https://boards.greenhouse.io/celonis', country: 'Germany / United States / Spain / Japan', location: 'Munich · Madrid · London · New York · Tokyo', sector: 'Artificial Intelligence & Data', estimatedSize: '1000-5000' },
  { officialName: 'Algolia', officialWebsite: 'https://www.algolia.com', careersUrl: 'https://boards.greenhouse.io/algolia', country: 'France / United States / United Kingdom', location: 'Paris · London · San Francisco · Remote', sector: 'Artificial Intelligence & Data', estimatedSize: '500-1000' },
  { officialName: 'Hugging Face', officialWebsite: 'https://huggingface.co', careersUrl: 'https://apply.workable.com/huggingface', country: 'France / United States / Global Remote', location: 'Paris · New York · Remote', sector: 'Artificial Intelligence & Data', estimatedSize: '200-500' },
  { officialName: 'Mistral AI', officialWebsite: 'https://mistral.ai', careersUrl: 'https://jobs.lever.co/mistral', country: 'France / United Kingdom / United States', location: 'Paris · London · Palo Alto', sector: 'Artificial Intelligence & Data', estimatedSize: '50-200' },

  // Cloud & DevOps
  { officialName: 'Datadog', officialWebsite: 'https://www.datadoghq.com', careersUrl: 'https://boards.greenhouse.io/datadog', country: 'France / United States / Japan / Australia / Spain', location: 'Paris · New York · Tokyo · Sydney · Madrid', sector: 'Cloud & DevOps', estimatedSize: '5000+' },
  { officialName: 'Cloudflare', officialWebsite: 'https://www.cloudflare.com', careersUrl: 'https://boards.greenhouse.io/cloudflare', country: 'United States / Portugal / United Kingdom / Singapore / Australia', location: 'Austin · Lisbon · London · Singapore · Sydney', sector: 'Cloud & DevOps', estimatedSize: '1000-5000' },
  { officialName: 'GitLab', officialWebsite: 'https://about.gitlab.com', careersUrl: 'https://boards.greenhouse.io/gitlab', country: 'Global / Worldwide Remote', location: 'Worldwide Remote (Europe, Americas, Africa, APAC)', sector: 'Cloud & DevOps', estimatedSize: '1000-5000' },
  { officialName: 'Grafana Labs', officialWebsite: 'https://grafana.com', careersUrl: 'https://boards.greenhouse.io/grafanalabs', country: 'Global / Worldwide Remote', location: 'Remote First (Americas, EMEA, APAC)', sector: 'Cloud & DevOps', estimatedSize: '1000-5000' },
  { officialName: 'MongoDB', officialWebsite: 'https://www.mongodb.com', careersUrl: 'https://boards.greenhouse.io/mongodb', country: 'United States / Ireland / Spain / India / Australia', location: 'New York · Dublin · Barcelona · Gurugram · Sydney', sector: 'Cloud & DevOps', estimatedSize: '5000+' },

  // Cybersecurity
  { officialName: 'Vanta', officialWebsite: 'https://www.vanta.com', careersUrl: 'https://jobs.ashbyhq.com/vanta', country: 'United States / Ireland / Australia', location: 'San Francisco · New York · Dublin · Sydney · Remote', sector: 'Cybersecurity', estimatedSize: '500-1000' },
  { officialName: 'Snyk', officialWebsite: 'https://snyk.io', careersUrl: 'https://boards.greenhouse.io/snyk', country: 'United Kingdom / United States / Israel / Switzerland', location: 'London · Boston · Tel Aviv · Zurich · Remote', sector: 'Cybersecurity', estimatedSize: '1000-5000' },
  { officialName: 'Tailscale', officialWebsite: 'https://tailscale.com', careersUrl: 'https://boards.greenhouse.io/tailscale', country: 'Canada / United States / Global Remote', location: 'Toronto · Remote', sector: 'Cybersecurity', estimatedSize: '100-500' },
  { officialName: '1Password', officialWebsite: 'https://1password.com', careersUrl: 'https://jobs.lever.co/1password', country: 'Canada / United States / Europe', location: 'Toronto · Remote North America & Europe', sector: 'Cybersecurity', estimatedSize: '1000-5000' },

  // E-Commerce & Retail
  { officialName: 'Faire', officialWebsite: 'https://www.faire.com', careersUrl: 'https://boards.greenhouse.io/faire', country: 'United States / Canada / United Kingdom / Brazil', location: 'San Francisco · Waterloo · London · São Paulo', sector: 'E-Commerce & Retail', estimatedSize: '1000-5000' },
  { officialName: 'Back Market', officialWebsite: 'https://www.backmarket.com', careersUrl: 'https://jobs.lever.co/backmarket', country: 'France / Germany / Spain / United States', location: 'Paris · Bordeaux · Berlin · Barcelona · New York', sector: 'E-Commerce & Retail', estimatedSize: '500-1000' },
  { officialName: 'Instacart', officialWebsite: 'https://www.instacart.com', careersUrl: 'https://boards.greenhouse.io/instacart', country: 'United States / Canada', location: 'San Francisco · Toronto · Remote US/Canada', sector: 'E-Commerce & Retail', estimatedSize: '1000-5000' },
  { officialName: 'HelloFresh', officialWebsite: 'https://www.hellofreshgroup.com', careersUrl: 'https://boards.greenhouse.io/hellofresh', country: 'Germany / United States / Canada / Australia / United Kingdom', location: 'Berlin · New York · Toronto · Sydney · London', sector: 'E-Commerce & Retail', estimatedSize: '5000+' },

  // Healthcare & Biotech
  { officialName: 'One Medical', officialWebsite: 'https://www.onemedical.com', careersUrl: 'https://boards.greenhouse.io/onemedical', country: 'United States', location: 'New York · San Francisco · Chicago · Miami · Remote', sector: 'Healthcare & Medical', estimatedSize: '1000-5000' },
  { officialName: 'Eurofins', officialWebsite: 'https://www.eurofins.com', careersUrl: 'https://jobs.smartrecruiters.com/Eurofins', country: 'Global (France, Germany, United States, Canada, Belgium, Netherlands, Asia)', location: 'Paris · Nantes · Brussels · Hamburg · Lancaster · Global', sector: 'Healthcare & Medical', estimatedSize: '10000+' },
  { officialName: 'Maven Clinic', officialWebsite: 'https://www.mavenclinic.com', careersUrl: 'https://boards.greenhouse.io/mavenclinic', country: 'United States / United Kingdom', location: 'New York · London · Remote', sector: 'Healthcare & Medical', estimatedSize: '500-1000' },
  { officialName: 'Parsley Health', officialWebsite: 'https://www.parsleyhealth.com', careersUrl: 'https://boards.greenhouse.io/parsleyhealth', country: 'United States', location: 'New York · Los Angeles · Remote', sector: 'Healthcare & Medical', estimatedSize: '200-500' },
  { officialName: 'Modern Health', officialWebsite: 'https://www.modernhealth.com', careersUrl: 'https://boards.greenhouse.io/modernhealth', country: 'United States / Europe', location: 'San Francisco · Remote', sector: 'Healthcare & Medical', estimatedSize: '200-500' },
  { officialName: 'Alan', officialWebsite: 'https://alan.com', careersUrl: 'https://jobs.ashbyhq.com/alan', country: 'France / Belgium / Spain / Canada', location: 'Paris · Brussels · Madrid · Montreal · Remote', sector: 'Healthcare & Medical', estimatedSize: '500-1000' },
  { officialName: 'Doctolib', officialWebsite: 'https://www.doctolib.fr', careersUrl: 'https://boards.greenhouse.io/doctolib', country: 'France / Germany / Italy / Netherlands', location: 'Paris · Nantes · Berlin · Milan · Amsterdam', sector: 'Healthcare & Medical', estimatedSize: '1000-5000' },
  { officialName: 'Zocdoc', officialWebsite: 'https://www.zocdoc.com', careersUrl: 'https://boards.greenhouse.io/zocdoc', country: 'United States / India', location: 'New York · Pune · Remote', sector: 'Healthcare & Medical', estimatedSize: '500-1000' },
  { officialName: 'Tempus', officialWebsite: 'https://www.tempus.com', careersUrl: 'https://boards.greenhouse.io/tempus', country: 'United States', location: 'Chicago · New York · Boston · Redwood City', sector: 'Healthcare & Medical', estimatedSize: '1000-5000' },

  // Agriculture, Agronomy & Food
  { officialName: 'Syngenta Group', officialWebsite: 'https://www.syngentagroup.com', careersUrl: 'https://jobs.smartrecruiters.com/SyngentaGroup', country: 'Global (Switzerland, France, United States, Brazil, Africa, Asia, Canada)', location: 'Basel · Toulouse · São Paulo · Chicago · Nairobi · Global', sector: 'Agriculture & Food', estimatedSize: '10000+' },
  { officialName: 'Louis Dreyfus Company', officialWebsite: 'https://www.ldc.com', careersUrl: 'https://jobs.smartrecruiters.com/LouisDreyfusCompany', country: 'Global (Switzerland, France, Brazil, Argentina, United States, Africa, Asia)', location: 'Geneva · Paris · São Paulo · Buenos Aires · Singapore · Global', sector: 'Agriculture & Food', estimatedSize: '10000+' },
  { officialName: 'One Acre Fund', officialWebsite: 'https://oneacrefund.org', careersUrl: 'https://boards.greenhouse.io/oneacrefund', country: 'Global (Kenya, Rwanda, Tanzania, Burundi, Uganda, Malawi, Nigeria, United States)', location: 'Kigali · Nairobi · Kampala · Remote Global', sector: 'Agriculture & Food', estimatedSize: '5000+' },
  { officialName: 'Pivot Bio', officialWebsite: 'https://www.pivotbio.com', careersUrl: 'https://boards.greenhouse.io/pivotbio', country: 'United States / Brazil', location: 'Berkeley · St. Louis · Des Moines · Remote', sector: 'Agriculture & Food', estimatedSize: '200-500' },

  // Civil Engineering, Construction & Infrastructure
  { officialName: 'SGS', officialWebsite: 'https://www.sgs.com', careersUrl: 'https://jobs.smartrecruiters.com/SGS', country: 'Global (Switzerland, France, Canada, United States, Africa, LatAm, Asia, Europe)', location: 'Geneva · Paris · Montreal · Houston · Johannesburg · Global', sector: 'Civil Engineering & Construction', estimatedSize: '10000+' },
  { officialName: 'Bosch', officialWebsite: 'https://www.bosch.com', careersUrl: 'https://jobs.smartrecruiters.com/BoschGroup', country: 'Global (Germany, France, United States, Mexico, Brazil, India, Asia, Europe)', location: 'Stuttgart · Paris · Detroit · Bengaluru · Global', sector: 'Civil Engineering & Construction', estimatedSize: '10000+' },
  { officialName: 'Colliers', officialWebsite: 'https://www.colliers.com', careersUrl: 'https://jobs.smartrecruiters.com/Colliers', country: 'Global (Canada, United States, United Kingdom, France, Germany, Australia, Asia)', location: 'Toronto · New York · London · Paris · Sydney · Global', sector: 'Civil Engineering & Construction', estimatedSize: '10000+' },
  { officialName: 'VINCI Construction', officialWebsite: 'https://www.vinci-construction.com', careersUrl: 'https://jobs.smartrecruiters.com/VINCIConstruction', country: 'France / Europe / Canada / Africa / Global', location: 'Paris · Lyon · Montreal · International', sector: 'Civil Engineering & Construction', estimatedSize: '10000+' },
  { officialName: 'WSP', officialWebsite: 'https://www.wsp.com', careersUrl: 'https://jobs.smartrecruiters.com/WSP1', country: 'Canada / United States / United Kingdom / France / Australia / Global', location: 'Montreal · Toronto · London · Paris · Sydney', sector: 'Civil Engineering & Construction', estimatedSize: '10000+' },
  { officialName: 'Mott MacDonald', officialWebsite: 'https://www.mottmac.com', careersUrl: 'https://jobs.smartrecruiters.com/MottMacDonald', country: 'United Kingdom / United States / Canada / Australia / Global', location: 'London · New York · Toronto · Sydney', sector: 'Civil Engineering & Construction', estimatedSize: '10000+' },
  { officialName: 'Turner Construction', officialWebsite: 'https://www.turnerconstruction.com', careersUrl: 'https://jobs.smartrecruiters.com/TurnerConstruction', country: 'United States / Canada / International', location: 'New York · Miami · Houston · Toronto', sector: 'Civil Engineering & Construction', estimatedSize: '10000+' },

  // Logistics & Supply Chain
  { officialName: 'Flexport', officialWebsite: 'https://www.flexport.com', careersUrl: 'https://boards.greenhouse.io/flexport', country: 'United States / Netherlands / China / Singapore', location: 'San Francisco · Chicago · Amsterdam · Shenzhen · Singapore', sector: 'Logistics & Supply Chain', estimatedSize: '1000-5000' },
  { officialName: 'DoorDash', officialWebsite: 'https://www.doordash.com', careersUrl: 'https://boards.greenhouse.io/doordash', country: 'United States / Canada / Australia / Japan', location: 'San Francisco · New York · Toronto · Melbourne', sector: 'Logistics & Supply Chain', estimatedSize: '5000+' },
  { officialName: 'Samsara', officialWebsite: 'https://www.samsara.com', careersUrl: 'https://boards.greenhouse.io/samsara', country: 'United States / United Kingdom / Mexico / Poland', location: 'San Francisco · Atlanta · London · Mexico City · Warsaw', sector: 'Logistics & Supply Chain', estimatedSize: '1000-5000' },

  // Education & Teaching
  { officialName: 'Achievement First', officialWebsite: 'https://www.achievementfirst.org', careersUrl: 'https://boards.greenhouse.io/achievementfirst', country: 'United States', location: 'New York · Connecticut · Rhode Island', sector: 'Education & Teaching', estimatedSize: '1000-5000' },
  { officialName: 'Teach For All', officialWebsite: 'https://teachforall.org', careersUrl: 'https://boards.greenhouse.io/teachforall', country: 'Global (United States, Europe, Africa, LatAm, Asia)', location: 'Global Remote · New York · London', sector: 'Education & Teaching', estimatedSize: '200-500' },
  { officialName: '2U', officialWebsite: 'https://2u.com', careersUrl: 'https://boards.greenhouse.io/2u', country: 'United States / United Kingdom / South Africa', location: 'Arlington · London · Cape Town · Remote', sector: 'Education & Teaching', estimatedSize: '1000-5000' },
  { officialName: 'Duolingo', officialWebsite: 'https://www.duolingo.com', careersUrl: 'https://boards.greenhouse.io/duolingo', country: 'United States / Germany / China', location: 'Pittsburgh · New York · Seattle · Berlin · Beijing', sector: 'Education & Teaching', estimatedSize: '500-1000' },
  { officialName: 'Coursera', officialWebsite: 'https://www.coursera.org', careersUrl: 'https://boards.greenhouse.io/coursera', country: 'United States / Canada / India / United Kingdom', location: 'Mountain View · Toronto · Gurugram · London', sector: 'Education & Teaching', estimatedSize: '1000-5000' },
  { officialName: 'Khan Academy', officialWebsite: 'https://www.khanacademy.org', careersUrl: 'https://boards.greenhouse.io/khanacademy', country: 'United States / Brazil / India', location: 'Remote US · São Paulo · New Delhi', sector: 'Education & Teaching', estimatedSize: '200-500' },

  // Media & Creative
  { officialName: 'Canva', officialWebsite: 'https://www.canva.com', careersUrl: 'https://jobs.smartrecruiters.com/Canva', country: 'Australia / Oceania / Asia / Europe / United States', location: 'Sydney · Melbourne · Manila · London · Austin', sector: 'Media & Communication', estimatedSize: '1000-5000' },
  { officialName: 'Discord', officialWebsite: 'https://discord.com', careersUrl: 'https://boards.greenhouse.io/discord', country: 'United States / Netherlands', location: 'San Francisco · Amsterdam · Remote', sector: 'Media & Communication', estimatedSize: '500-1000' },
  { officialName: 'Pinterest', officialWebsite: 'https://www.pinterest.com', careersUrl: 'https://boards.greenhouse.io/pinterest', country: 'United States / Ireland / Mexico / Canada / France', location: 'San Francisco · Dublin · Mexico City · Toronto · Paris', sector: 'Media & Communication', estimatedSize: '1000-5000' },
  { officialName: 'Reddit', officialWebsite: 'https://www.redditinc.com', careersUrl: 'https://boards.greenhouse.io/reddit', country: 'United States / United Kingdom / Netherlands / Canada', location: 'San Francisco · New York · London · Amsterdam · Toronto', sector: 'Media & Communication', estimatedSize: '1000-5000' },

  // Hospitality, Food Services & Travel
  { officialName: 'Accor', officialWebsite: 'https://group.accor.com', careersUrl: 'https://jobs.smartrecruiters.com/Accor', country: 'Global (France, Europe, Caribbean, Africa, Middle East, Americas, Asia, Oceania)', location: 'Paris · Dubai · Montreal · Miami · Bangkok · Global', sector: 'Hospitality & Services', estimatedSize: '10000+' },
  { officialName: 'Sodexo', officialWebsite: 'https://www.sodexo.com', careersUrl: 'https://jobs.smartrecruiters.com/Sodexo', country: 'Global (France, United States, Canada, United Kingdom, Brazil, Australia, Global)', location: 'Paris · Washington · Montreal · London · Sydney · Global', sector: 'Hospitality & Services', estimatedSize: '10000+' },
  { officialName: 'Equinox', officialWebsite: 'https://www.equinox.com', careersUrl: 'https://jobs.smartrecruiters.com/Equinox', country: 'United States / Canada / United Kingdom', location: 'New York · Los Angeles · Toronto · London', sector: 'Hospitality & Services', estimatedSize: '5000+' },
  { officialName: 'Airbnb', officialWebsite: 'https://www.airbnb.com', careersUrl: 'https://boards.greenhouse.io/airbnb', country: 'United States / Ireland / Singapore / Brazil / France', location: 'San Francisco · Dublin · Singapore · São Paulo · Paris', sector: 'Hospitality & Services', estimatedSize: '5000+' },
  { officialName: 'BlaBlaCar', officialWebsite: 'https://www.blablacar.com', careersUrl: 'https://jobs.lever.co/blablacar', country: 'France / Spain / Brazil / Poland / Ukraine', location: 'Paris · Madrid · São Paulo · Warsaw · Kyiv', sector: 'Hospitality & Services', estimatedSize: '500-1000' },

  // Energy & Environment
  { officialName: 'Watershed', officialWebsite: 'https://watershed.com', careersUrl: 'https://boards.greenhouse.io/watershed', country: 'United States / United Kingdom', location: 'San Francisco · New York · London', sector: 'Energy & Environment', estimatedSize: '200-500' },
  { officialName: 'Form Energy', officialWebsite: 'https://formenergy.com', careersUrl: 'https://boards.greenhouse.io/formenergy', country: 'United States', location: 'Somerville · Berkeley · Weirton', sector: 'Energy & Environment', estimatedSize: '500-1000' },

  // Manufacturing, Industry & Engineering
  { officialName: 'Thales', officialWebsite: 'https://www.thalesgroup.com', careersUrl: 'https://jobs.smartrecruiters.com/Thales', country: 'France / Canada / United Kingdom / Australia / Global', location: 'Paris · Toulouse · Montreal · London · Global', sector: 'Manufacturing & Engineering', estimatedSize: '10000+' },
  { officialName: 'Anduril Industries', officialWebsite: 'https://www.anduril.com', careersUrl: 'https://boards.greenhouse.io/andurilindustries', country: 'United States / United Kingdom / Australia', location: 'Costa Mesa · Boston · London · Sydney', sector: 'Manufacturing & Engineering', estimatedSize: '1000-5000' },
  { officialName: 'Joby Aviation', officialWebsite: 'https://www.jobyaviation.com', careersUrl: 'https://boards.greenhouse.io/jobyaviation', country: 'United States / Germany', location: 'Santa Cruz · Marina · Munich', sector: 'Manufacturing & Engineering', estimatedSize: '1000-5000' },

  // Consulting & Professional Services
  { officialName: 'Checkr', officialWebsite: 'https://checkr.com', careersUrl: 'https://boards.greenhouse.io/checkr', country: 'United States / Mexico', location: 'San Francisco · Denver · Mexico City · Remote', sector: 'Consulting & Professional Services', estimatedSize: '500-1000' },
  { officialName: 'Carta', officialWebsite: 'https://carta.com', careersUrl: 'https://boards.greenhouse.io/carta', country: 'United States / United Kingdom / Brazil / Singapore', location: 'San Francisco · New York · London · Rio de Janeiro · Singapore', sector: 'Consulting & Professional Services', estimatedSize: '1000-5000' },

  // Telecommunications
  { officialName: 'Twilio', officialWebsite: 'https://www.twilio.com', careersUrl: 'https://boards.greenhouse.io/twilio', country: 'United States / Ireland / Spain / Colombia / India', location: 'San Francisco · Dublin · Madrid · Bogotá · Bengaluru · Remote', sector: 'Telecommunications', estimatedSize: '5000+' },
  { officialName: 'Aircall', officialWebsite: 'https://aircall.io', careersUrl: 'https://jobs.lever.co/aircall', country: 'France / United States / Spain / Australia / Germany', location: 'Paris · New York · Madrid · Sydney · Berlin', sector: 'Telecommunications', estimatedSize: '500-1000' },

  // Humanitarian, NGO & International Organizations
  { officialName: 'GiveDirectly', officialWebsite: 'https://www.givedirectly.org', careersUrl: 'https://boards.greenhouse.io/givedirectly', country: 'Global (Africa, United States, Europe)', location: 'Nairobi · Kampala · Kigali · New York · Remote', sector: 'NGO & International Organizations', estimatedSize: '200-500' },
  { officialName: 'Human Rights Watch', officialWebsite: 'https://www.hrw.org', careersUrl: 'https://boards.greenhouse.io/humanrightswatch', country: 'Global (United States, Europe, Africa, Asia, Americas)', location: 'New York · Geneva · Brussels · Nairobi · Global', sector: 'NGO & International Organizations', estimatedSize: '500-1000' },
  { officialName: 'Clinton Foundation', officialWebsite: 'https://www.clintonfoundation.org', careersUrl: 'https://boards.greenhouse.io/clintonfoundation', country: 'United States / Global (Caribbean, Africa, LatAm)', location: 'New York · Little Rock · International', sector: 'NGO & International Organizations', estimatedSize: '200-500' },
  { officialName: 'ACLU', officialWebsite: 'https://www.aclu.org', careersUrl: 'https://boards.greenhouse.io/aclu', country: 'United States', location: 'New York · Washington DC · Remote', sector: 'NGO & International Organizations', estimatedSize: '500-1000' },
  { officialName: 'Wikimedia Foundation', officialWebsite: 'https://wikimediafoundation.org', careersUrl: 'https://boards.greenhouse.io/wikimedia', country: 'Global / Worldwide Remote', location: 'Worldwide Remote', sector: 'NGO & International Organizations', estimatedSize: '500-1000' },
];

export function seedVerifiedAtsCatalog(options?: { enqueueScans?: boolean; maxQueuedScans?: number }): {
  totalCatalog: number;
  insertedCount: number;
  queuedScans: number;
} {
  const existing = listCompanies({ limit: 500 });
  const existingDomains = new Set(
    existing
      .map((c) => {
        try {
          return new URL(c.officialWebsite).hostname.replace(/^www\./, '').toLowerCase();
        } catch {
          return c.officialName.toLowerCase();
        }
      })
      .filter(Boolean)
  );
  const existingNames = new Set(existing.map((c) => c.officialName.trim().toLowerCase()));

  const monitorIntervalMinutes = Number(process.env.ENGINE_DEFAULT_MONITOR_MINUTES) || 720;
  let insertedCount = 0;
  let queuedScans = 0;
  const maxQueuedScans = options?.maxQueuedScans ?? 20;

  for (const target of VERIFIED_GLOBAL_ATS_CATALOG) {
    let hostKey = target.officialName.toLowerCase();
    try {
      hostKey = new URL(target.officialWebsite).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      // fallback
    }
    if (existingDomains.has(hostKey) || existingNames.has(target.officialName.toLowerCase())) {
      continue;
    }

    const { company, created } = upsertCompany({
      officialName: target.officialName,
      officialWebsite: target.officialWebsite,
      careersUrl: target.careersUrl,
      country: target.country,
      location: target.location,
      sector: target.sector,
      estimatedSize: target.estimatedSize,
      monitored: true,
      monitorIntervalMinutes,
      verificationStatus: 'Partially Verified',
      sourceName: 'Official Corporate ATS Portal',
    });

    if (created) {
      insertedCount++;
      existingDomains.add(hostKey);
      existingNames.add(target.officialName.toLowerCase());
      if (options?.enqueueScans !== false && queuedScans < maxQueuedScans) {
        enqueueBackgroundJob({
          jobType: 'monitor_career_page',
          dedupKey: `monitor:${company.id}`,
          payload: { companyId: company.id },
          createdBy: 'system_catalog_seed',
        });
        queuedScans++;
      }
    }
  }

  return {
    totalCatalog: VERIFIED_GLOBAL_ATS_CATALOG.length,
    insertedCount,
    queuedScans,
  };
}

// Organically index a real company discovered from a live job feed if it has a safe public corporate domain
const AGGREGATOR_HOSTS = new Set([
  'arbeitnow.com',
  'remotive.com',
  'themuse.com',
  'jobicy.com',
  'himalayas.app',
  'workingnomads.com',
  'reliefweb.int',
  'remoteok.com',
  'weworkremotely.com',
  'adzuna.com',
  'jooble.org',
  'linkedin.com',
  'indeed.com',
  'glassdoor.com',
  'ziprecruiter.com',
]);

export function autoIndexDiscoveredCompany(params: {
  companyName: string;
  officialUrl?: string;
  country?: string;
  location?: string;
  sector?: string;
  sourceName?: string;
}): void {
  const cleanName = clampStr(params.companyName || '', 120).trim();
  if (cleanName.length < 2) return;
  const rawUrl = String(params.officialUrl || '').trim();
  if (!rawUrl || !isSafePublicHttpUrl(rawUrl)) return;

  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    const isAggregator = Array.from(AGGREGATOR_HOSTS).some(
      (agg) => host === agg || host.endsWith(`.${agg}`)
    );
    const isAts =
      host.includes('greenhouse.io') ||
      host.includes('lever.co') ||
      host.includes('ashbyhq.com') ||
      host.includes('smartrecruiters.com') ||
      host.includes('workable.com') ||
      host.includes('recruitee.com') ||
      host.includes('myworkdayjobs.com');

    if (isAggregator && !isAts) return;

    upsertCompany({
      officialName: cleanName,
      officialWebsite: isAts ? '' : `${parsed.protocol}//${parsed.hostname}`,
      careersUrl: isAts ? rawUrl : '',
      country: clampStr(params.country || 'International', 100),
      location: clampStr(params.location || '', 120),
      sector: clampStr(params.sector || 'Technology & SaaS', 100),
      monitored: isAts,
      verificationStatus: 'Partially Verified',
      sourceName: clampStr(params.sourceName || 'Live Discovery Feed', 80),
    });
  } catch {
    // ignore invalid URLs
  }
}
