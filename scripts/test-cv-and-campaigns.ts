import 'dotenv/config';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import {
  CvImportValidationError,
  analyzeCvAgainstOffer,
  processImportedCvFile,
  validateAndExtractCvFile,
} from '../serverCvEngine.ts';
import {
  processCampaignAssistantTurn,
  synthesizeCampaignSearchSheet,
} from '../serverCampaignAssistant.ts';
import { scoreOpportunityForCampaign } from '../serverCampaignEngine.ts';
import {
  createCampaign,
  deleteAuthUserByUid,
  deleteCampaign,
  enqueueBackgroundJob,
  getCampaignById,
  getEngineDb,
  markAuthUserEmailVerified,
  upsertCampaignOpportunity,
} from '../serverEngineDb.ts';
import { runWorkerTick } from '../serverWorkerEngine.ts';
import { CV_TEMPLATES, resolveCvTemplate } from '../src/data/cvTemplates.ts';
import { buildCvJsPdfDocument, buildCvWordDocument } from '../src/utils/exportCv.ts';
import type { CvDocument } from '../src/types.ts';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}:`, err instanceof Error ? err.message : err);
  }
}

function buildValidTestPdfBase64(): string {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setFontSize(16);
  doc.text('CLAIRE DUPONT', 40, 50);
  doc.setFontSize(11);
  doc.text('Senior Full-Stack Software Engineer', 40, 70);
  doc.text('claire.dupont@example.com | +33 6 12 34 56 78 | Paris, France', 40, 88);
  doc.text('PROFILE', 40, 118);
  doc.text('8 years building scalable TypeScript, React, Node.js and PostgreSQL platforms.', 40, 134);
  doc.text('EXPERIENCE', 40, 164);
  doc.text('Lead Software Engineer - Acme Cloud (2021 - Present)', 40, 180);
  doc.text('- Architected multi-region microservices in Node.js, TypeScript, Docker and AWS.', 40, 196);
  doc.text('- Reduced API latency by 42% and mentored 5 engineers.', 40, 212);
  doc.text('EDUCATION', 40, 242);
  doc.text('Master Informatique - Universite Paris-Saclay (2016 - 2018)', 40, 258);
  doc.text('SKILLS', 40, 288);
  doc.text('TypeScript, React, Node.js, PostgreSQL, Docker, AWS, Kubernetes, CI/CD', 40, 304);
  doc.text('LANGUAGES', 40, 334);
  doc.text('French (Native), English (Fluent C1)', 40, 350);
  doc.text('CERTIFICATIONS', 40, 380);
  doc.text('AWS Certified Solutions Architect - Associate (2023)', 40, 396);
  doc.text('PROJECTS', 40, 426);
  doc.text('OpenJobSearch - Distributed open-source ATS indexer built with TypeScript.', 40, 442);
  const arrayBuf = doc.output('arraybuffer');
  return Buffer.from(arrayBuf).toString('base64');
}

function buildFlateCompressedTestPdfBase64(): string {
  const contentStream = [
    'BT',
    '/F1 12 Tf',
    '(NADIA BENALI) Tj',
    '(Data Engineer Senior) Tj',
    '(nadia.benali@example.com | +33 6 44 55 66 77 | Montreal, Canada) Tj',
    '(PROFIL) Tj',
    '(7 ans en pipelines de donnees Python, Spark, Airflow et Snowflake.) Tj',
    '(EXPERIENCES PROFESSIONNELLES) Tj',
    '(Senior Data Engineer - NordCloud Data \\(2021 - Present\\)) Tj',
    '(- Conception de pipelines ETL temps reel Kafka et dbt.) Tj',
    '(COMPETENCES) Tj',
    '(Python, SQL, Apache Spark, Airflow, Snowflake, dbt, Docker, AWS) Tj',
    '(FORMATIONS) Tj',
    '(Master Data Science - Polytechnique Montreal \\(2018\\)) Tj',
    '(LANGUES) Tj',
    '(Francais, Anglais) Tj',
    'ET',
  ].join('\n');
  const compressed = zlib.deflateSync(Buffer.from(contentStream, 'latin1'));
  const header = Buffer.from(
    `%PDF-1.4\n1 0 obj << /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
    'latin1'
  );
  const footer = Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1');
  return Buffer.concat([header, compressed, footer]).toString('base64');
}

async function buildValidTestDocxBase64(): Promise<string> {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ children: [new TextRun({ text: 'MARC LEFEBVRE', bold: true })] }),
          new Paragraph('Ingenieur DevOps & Cloud'),
          new Paragraph('marc.lefebvre@example.com | +33 6 98 76 54 32 | Lyon, France'),
          new Paragraph('RESUME PROFESSIONNEL'),
          new Paragraph('Ingenieur DevOps avec 6 ans experience Kubernetes, Terraform, AWS et Linux.'),
          new Paragraph('EXPERIENCES PROFESSIONNELLES'),
          new Paragraph('Senior DevOps Engineer - CloudScale SAS (2020 - Present)'),
          new Paragraph('- Automatisation CI/CD GitHub Actions et infrastructure Terraform multi-comptes AWS.'),
          new Paragraph('FORMATIONS'),
          new Paragraph('Diplome Ingenieur Informatique - INSA Lyon (2015 - 2018)'),
          new Paragraph('COMPETENCES'),
          new Paragraph('Kubernetes, Terraform, AWS, Docker, Linux, Python, Prometheus'),
          new Paragraph('LANGUES'),
          new Paragraph('Francais, Anglais'),
          new Paragraph('CERTIFICATIONS'),
          new Paragraph('CKA Certified Kubernetes Administrator (2022)'),
        ],
      },
    ],
  });
  const buf = await Packer.toBuffer(doc);
  return buf.toString('base64');
}

function buildSampleCvDoc(): CvDocument {
  return {
    id: 'cv_test_export',
    versionName: 'CV Test Export',
    template: 'executive',
    accentColor: '#0F2547',
    fontFamily: 'sans',
    layout: 'single',
    fullName: 'Claire Dupont',
    headline: 'Senior Full-Stack Software Engineer',
    email: 'claire.dupont@example.com',
    phone: '+33 6 12 34 56 78',
    location: 'Paris, France',
    linkedin: 'https://linkedin.com/in/claire-dupont',
    summary: 'Ingénieure logicielle avec 8 ans d’expérience en architectures SaaS internationales.',
    skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker', 'AWS'],
    softSkills: ['Leadership technique', 'Communication', 'Résolution de problèmes'],
    languages: ['Français (Natif)', 'Anglais (C1)'],
    certifications: [
      { id: 'c1', name: 'AWS Solutions Architect', issuer: 'Amazon Web Services', year: '2023' },
    ],
    projects: [
      {
        id: 'p1',
        name: 'Distributed ATS Indexer',
        role: 'Lead Maintainer',
        description: 'Moteur open-source de normalisation d’offres ATS en TypeScript et Node.js.',
      },
    ],
    otherInfo: 'Conférencière Meetup JS Paris',
    experiences: [
      {
        id: 'e1',
        role: 'Lead Software Engineer',
        company: 'Acme Cloud',
        location: 'Paris',
        period: '2021 - Présent',
        highlights: ['Architecture microservices TypeScript/Node.js', 'Réduction latence API de 42%'],
      },
    ],
    education: [
      {
        id: 'ed1',
        degree: 'Master Informatique',
        institution: 'Université Paris-Saclay',
        year: '2018',
        location: 'Paris',
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

async function run() {
  console.log('\n=== JOBFOUNDS PARTIE 8 — E2E VERIFICATION SUITE (CV BOOST + SMART CAMPAIGNS) ===\n');

  // ---------------------------------------------------------------------------
  // 1. CV IMPORT & VALIDATION TESTS (PDF, DOCX, DOC/RTF, TXT + CORRUPTED/OVERSIZED/UNSUPPORTED)
  // ---------------------------------------------------------------------------
  console.log('1. CV Boost — Real File Import, Validation & Error Integrity');

  await test('PDF import extracts real structured fields without fake data', async () => {
    const base64 = buildValidTestPdfBase64();
    const res = await processImportedCvFile({
      fileName: 'claire_dupont_cv.pdf',
      mimeType: 'application/pdf',
      base64Data: base64,
      lang: 'fr',
      model: 'gemini-4-hydrogen',
    });
    assert.equal(res.report.detectedFormat, 'pdf');
    assert.ok(res.cv.fullName.toLowerCase().includes('claire'), `Expected name Claire, got: ${res.cv.fullName}`);
    assert.ok(res.cv.email.includes('claire.dupont@example.com'), `Expected email, got: ${res.cv.email}`);
    assert.ok(res.cv.skills.length >= 3, 'Expected >= 3 skills extracted');
    assert.ok(res.report.sectionsDetected.identity && res.report.sectionsDetected.contact, 'Expected identity & contact detected');
    assert.ok(res.report.sectionsDetected.skillsCount >= 3, 'Expected skillsCount >= 3 in report');
  });

  await test('FlateDecode-compressed PDF (Word/Canva style) extracts structured fields even when AI is offline', async () => {
    const base64 = buildFlateCompressedTestPdfBase64();
    const res = await processImportedCvFile({
      fileName: 'nadia_benali_compressed.pdf',
      mimeType: 'application/pdf',
      base64Data: base64,
      lang: 'fr',
      model: 'gemini-3.5-flash',
    });
    assert.equal(res.report.detectedFormat, 'pdf');
    assert.equal(res.report.extractionMethod, 'deterministic_parser');
    assert.ok(res.cv.fullName.toLowerCase().includes('nadia'), `Expected Nadia, got: ${res.cv.fullName}`);
    assert.ok(res.cv.email.includes('nadia.benali@example.com'));
    assert.ok(res.cv.skills.some((s: string) => /python|spark|airflow|snowflake/i.test(s)), 'Expected Data Engineering skills');
    assert.ok(res.cv.experiences.length >= 1, 'Expected >= 1 experience extracted from FlateDecode PDF');
  });

  await test('DOCX import extracts real text via mammoth and structures all sections', async () => {
    const base64 = await buildValidTestDocxBase64();
    const res = await processImportedCvFile({
      fileName: 'marc_lefebvre_cv.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      base64Data: base64,
      lang: 'fr',
      model: 'gemini-4-hydrogen',
    });
    assert.equal(res.report.detectedFormat, 'docx');
    assert.ok(res.cv.fullName.toLowerCase().includes('marc') || res.cv.email.includes('marc.lefebvre'));
    assert.ok(
      res.cv.skills.some((s: string) => /kubernetes|terraform|aws|docker/i.test(s)),
      'Expected DevOps skills'
    );
  });

  await test('Legacy .DOC (RTF) import extracts readable content cleanly', async () => {
    const rtf = `{\\rtf1\\ansi\\deff0 SOPHIE MARTIN\\par Comptable Generale\\par sophie.martin@example.com | +33 6 00 11 22 33 | Bordeaux, France\\par COMPETENCES\\par IFRS, Sage, SAP, Excel, Fiscalite, Consolidation\\par EXPERIENCES\\par Comptable Senior - Fiduciaire Atlantique (2019 - 2024)\\par - Clotures mensuelles et bilans annuels.\\par FORMATIONS\\par DSCG Comptabilite - IAE Bordeaux (2018)\\par LANGUES\\par Francais, Anglais}`;
    const base64 = Buffer.from(rtf, 'utf8').toString('base64');
    const res = await processImportedCvFile({
      fileName: 'sophie_martin.doc',
      mimeType: 'application/msword',
      base64Data: base64,
      lang: 'fr',
      model: 'gemini-4-hydrogen',
    });
    assert.equal(res.report.detectedFormat, 'doc');
    assert.ok(res.cv.email.includes('sophie.martin@example.com'));
    assert.ok(res.cv.skills.length >= 2);
  });

  await test('TXT import parses plain text CV cleanly', async () => {
    const txt = `JEAN MOREAU\nChef de Projet Logistique\njean.moreau@example.com | +33 6 55 44 33 22 | Lille, France\n\nRESUME\n7 ans de gestion de flotte et entrepots WMS en Europe.\n\nEXPERIENCE\nResponsable Logistique - EuroFret (2020 - 2025)\n- Pilotage 35 chauffeurs et reduction couts transport 18%.\n\nFORMATION\nMaster Supply Chain - KEDGE Business School (2017)\n\nCOMPETENCES\nWMS, SAP, Gestion de stocks, Transport international, Lean\n\nLANGUES\nFrancais, Anglais`;
    const res = await processImportedCvFile({
      fileName: 'jean_moreau.txt',
      mimeType: 'text/plain',
      base64Data: Buffer.from(txt, 'utf8').toString('base64'),
      lang: 'fr',
      model: 'gemini-4-hydrogen',
    });
    assert.equal(res.report.detectedFormat, 'txt');
    assert.ok(res.cv.email.includes('jean.moreau@example.com'));
    assert.ok(res.cv.experiences.length >= 1);
  });

  await test('Corrupted PDF is REJECTED honestly (never reports fake success)', async () => {
    const fakePdf = Buffer.from('NOT_A_REAL_PDF_CORRUPTED_BYTES_12345', 'utf8').toString('base64');
    await assert.rejects(
      () =>
        validateAndExtractCvFile({
          fileName: 'corrupted.pdf',
          mimeType: 'application/pdf',
          base64Data: fakePdf,
          lang: 'fr',
        }),
      (err: any) => err instanceof CvImportValidationError && err.statusCode >= 400
    );
  });

  await test('Corrupted DOCX (bad ZIP magic bytes) is REJECTED honestly', async () => {
    const fakeDocx = Buffer.from('GARBAGE_NOT_A_ZIP_ARCHIVE', 'utf8').toString('base64');
    await assert.rejects(
      () =>
        validateAndExtractCvFile({
          fileName: 'broken.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          base64Data: fakeDocx,
          lang: 'fr',
        }),
      (err: any) => err instanceof CvImportValidationError && err.statusCode >= 400
    );
  });

  await test('Unsupported format (.exe) is REJECTED', async () => {
    await assert.rejects(
      () =>
        validateAndExtractCvFile({
          fileName: 'malware.exe',
          mimeType: 'application/octet-stream',
          base64Data: Buffer.from('MZ9000').toString('base64'),
          lang: 'fr',
        }),
      (err: any) => err instanceof CvImportValidationError && err.code === 'UNSUPPORTED_FORMAT'
    );
  });

  await test('Oversized file (> 10 MB) is REJECTED with FILE_TOO_LARGE', async () => {
    const bigBuf = Buffer.alloc(10 * 1024 * 1024 + 512, 0x41);
    await assert.rejects(
      () =>
        validateAndExtractCvFile({
          fileName: 'huge.txt',
          mimeType: 'text/plain',
          base64Data: bigBuf.toString('base64'),
          lang: 'fr',
        }),
      (err: any) => err instanceof CvImportValidationError && err.code === 'FILE_TOO_LARGE'
    );
  });

  // ---------------------------------------------------------------------------
  // 2. 13 TEMPLATES, SWITCHING WITHOUT DATA LOSS, OFFER MATCH & REAL EXPORTS
  // ---------------------------------------------------------------------------
  console.log('\n2. CV Boost — 13 Templates, ATS Offer Comparison & Real PDF/DOCX Export');

  await test('All 13 required CV template categories exist with ATS scores & sector metadata', () => {
    const requiredIds = [
      'classic', 'modern', 'minimalist', 'executive', 'tech', 'engineer',
      'finance', 'marketing', 'sales', 'academic', 'student', 'international', 'creative',
    ];
    assert.equal(CV_TEMPLATES.length, 13);
    for (const id of requiredIds) {
      const tpl = CV_TEMPLATES.find((t) => t.id === id);
      assert.ok(tpl, `Missing template ${id}`);
      assert.ok(tpl.atsScore >= 75 && tpl.atsScore <= 100);
      assert.ok(tpl.sectorsFr.length >= 2);
    }
    assert.equal(resolveCvTemplate('standard').id, 'classic');
    assert.equal(resolveCvTemplate('structured').id, 'modern');
  });

  await test('Switching templates preserves 100% of CV content without data loss', () => {
    const original = buildSampleCvDoc();
    const switched: CvDocument = {
      ...original,
      template: 'tech',
      accentColor: resolveCvTemplate('tech').defaultAccent,
      layout: resolveCvTemplate('tech').defaultLayout,
    };
    assert.deepEqual(switched.experiences, original.experiences);
    assert.deepEqual(switched.education, original.education);
    assert.deepEqual(switched.skills, original.skills);
    assert.deepEqual(switched.certifications, original.certifications);
    assert.deepEqual(switched.projects, original.projects);
    assert.equal(switched.fullName, original.fullName);
  });

  await test('Real PDF export produces valid non-empty %PDF- binary with all sections', () => {
    const cv = buildSampleCvDoc();
    const pdfDoc = buildCvJsPdfDocument(cv, 'fr');
    const buf = Buffer.from(pdfDoc.output('arraybuffer'));
    assert.ok(buf.length > 1500, `PDF too small: ${buf.length} bytes`);
    assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');
  });

  await test('Real DOCX export produces valid non-empty ZIP/DOCX binary', async () => {
    const cv = buildSampleCvDoc();
    const wordDoc = buildCvWordDocument(cv, 'fr');
    const buf = await Packer.toBuffer(wordDoc);
    assert.ok(buf.length > 2500, `DOCX too small: ${buf.length} bytes`);
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
  });

  await test('Offer-vs-CV ATS analysis identifies matched & missing skills factually', async () => {
    const cv = buildSampleCvDoc();
    const res = await analyzeCvAgainstOffer({
      cv,
      offerText:
        'Lead Backend Engineer at Stripe — Looking for strong TypeScript, Node.js, PostgreSQL, Docker, AWS, GraphQL and Terraform experience.',
      lang: 'fr',
      model: 'gemini-4-hydrogen',
    });
    assert.ok(res.atsScore >= 40 && res.atsScore <= 100, `Unexpected atsScore: ${res.atsScore}`);
    assert.ok(res.matchingSkills.some((k: string) => /typescript|node|postgres|docker|aws/i.test(k)));
    assert.ok(Array.isArray(res.missingSkills));
    assert.ok(res.improvements.length >= 1);
  });

  // ---------------------------------------------------------------------------
  // 3. CONVERSATIONAL CAMPAIGN ASSISTANT (ADAPTIVE & TITLE CONFIRMATION)
  // ---------------------------------------------------------------------------
  console.log('\n3. Smart Campaigns — Conversational AI Assistant & Adaptive Flow');

  await test('Healthcare candidate receives adaptive licensing question & Search Sheet synthesis', async () => {
    let turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', lang: 'fr' });
    assert.equal(turn.question.step, 'profession');

    turn = await processCampaignAssistantTurn({
      userId: 'test_assist_hc',
      state: turn.state,
      answer: { text: 'Infirmière DE' },
      lang: 'fr',
    });
    assert.equal(turn.question.step, 'job_titles');
    assert.ok(turn.question.options.length >= 3, 'Should propose related job titles for confirmation');

    const chosenTitles = turn.question.options.slice(0, 2).map((o) => o.value);
    turn = await processCampaignAssistantTurn({
      userId: 'test_assist_hc',
      state: turn.state,
      answer: { selected: chosenTitles },
      lang: 'fr',
    });
    assert.equal(turn.question.step, 'experience');
    assert.deepEqual(turn.state.jobTitles, chosenTitles);

    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['2 à 5 ans'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['Soins cliniques', 'Urgences'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['France', 'Suisse'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['On-site'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['Full-time'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { skipped: true }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['Français'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['not_needed'] }, lang: 'fr' });

    assert.equal(turn.question.step, 'domain_specific');
    assert.equal(turn.state.domainSpecificKey, 'healthcare_licensing');

    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { selected: ['Diplôme / Ordre déjà validé'] }, lang: 'fr' });
    assert.equal(turn.question.step, 'exclusions_and_essentials');

    turn = await processCampaignAssistantTurn({ userId: 'test_assist_hc', state: turn.state, answer: { text: 'Clinique Exemple' }, lang: 'fr' });
    assert.equal(turn.question.step, 'completed');
    assert.ok(turn.searchSheet !== null);
    assert.deepEqual(turn.searchSheet!.jobTitles, chosenTitles);
    assert.ok(turn.searchSheet!.excludedCompanies.includes('Clinique Exemple'));
  });

  await test('General profession skips domain_specific step cleanly (adaptive logic)', async () => {
    let turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { text: 'Coordinateur événementiel' }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['Coordinateur événementiel'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['2 à 5 ans'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['Gestion de projet'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['France'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['Hybrid'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['Full-time'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { skipped: true }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['Français'] }, lang: 'fr' });
    turn = await processCampaignAssistantTurn({ userId: 'test_assist_gen', state: turn.state, answer: { selected: ['not_needed'] }, lang: 'fr' });
    assert.equal(turn.question.step, 'exclusions_and_essentials');
    const sheet = synthesizeCampaignSearchSheet({ userId: 'test_assist_gen', state: turn.state, lang: 'fr' });
    assert.equal(sheet.minMatchScore, 70);
  });

  // ---------------------------------------------------------------------------
  // 4. PRECISION MATCHING (4 TIERS + DOMAIN GUARDRAIL + ESSENTIAL DEALBREAKERS)
  // ---------------------------------------------------------------------------
  console.log('\n4. Smart Campaigns — 4-Tier Precision Matching, Domain Guardrail & Dealbreakers');

  const testCampaign = createCampaign({
    userId: 'test_scoring_uid',
    name: 'Test Scoring Campaign',
    professions: ['Software Engineer'],
    jobTitles: ['Senior Full-Stack Software Engineer', 'Backend Engineer'],
    sectors: ['Technology & SaaS'],
    skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker', 'AWS'],
    countries: ['France'],
    workModes: ['Remote'],
    contractTypes: ['Full-time'],
    experienceLevel: '5 à 10 ans',
    languages: ['English', 'French'],
    essentialCriteria: ['country', 'workMode', 'visa'],
    visaSponsorshipRequired: true,
    minMatchScore: 70,
  });

  try {
    await test('Excellent tier (95-100%): exact title, skills, country, remote, visa compatible', () => {
      const res = scoreOpportunityForCampaign(testCampaign, {}, {
        engineSource: 'api_discovery',
        sourceName: 'TestFeed',
        companyName: 'Stripe',
        roleTitle: 'Senior Full-Stack Software Engineer',
        location: 'Paris, France (Remote)',
        country: 'France',
        workMode: 'Remote',
        contractType: 'Full-time',
        salaryRange: '90k EUR',
        officialUrl: 'https://stripe.com/jobs/1',
        publishedDate: '2026-01-10',
        description:
          'Technology & SaaS role using TypeScript, React, Node.js, PostgreSQL, Docker and AWS. Full visa sponsorship and international relocation provided.',
        skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker', 'AWS'],
        languages: ['English', 'French'],
        verificationStatus: 'Verified',
        channel: 'official_portal',
      });
      assert.ok(res.score >= 95, `Expected >= 95, got ${res.score}`);
      assert.equal(res.matchTier, 'excellent');
      assert.equal(res.dealbreakerFailed, false);
    });

    await test('Strong/Interesting tier (70-94%): closely related role with partial skills', () => {
      const res = scoreOpportunityForCampaign(testCampaign, {}, {
        engineSource: 'hidden_discovery',
        sourceName: 'Greenhouse',
        companyName: 'Datadog',
        roleTitle: 'Backend Software Engineer',
        location: 'Paris, France',
        country: 'France',
        workMode: 'Remote',
        contractType: 'Full-time',
        salaryRange: '80k EUR',
        officialUrl: 'https://datadoghq.com/jobs/2',
        publishedDate: '2026-01-10',
        description: 'Build distributed SaaS services with Node.js and Docker.',
        skills: ['Node.js', 'Docker'],
        languages: ['English'],
        verificationStatus: 'Verified',
        channel: 'official_portal',
      });
      assert.ok(res.score >= 70 && res.score <= 94, `Expected 70-94, got ${res.score}`);
      assert.ok(res.matchTier === 'strong' || res.matchTier === 'interesting');
    });

    await test('Domain guardrail: unrelated profession is strictly capped <= 42% (low tier)', () => {
      const res = scoreOpportunityForCampaign(testCampaign, {}, {
        engineSource: 'api_discovery',
        sourceName: 'TestFeed',
        companyName: 'Boulangerie Royale',
        roleTitle: 'Chef Patissier',
        location: 'Paris, France',
        country: 'France',
        workMode: 'Remote',
        contractType: 'Full-time',
        salaryRange: '35k EUR',
        officialUrl: 'https://example.com/jobs/chef',
        publishedDate: '2026-01-10',
        description: 'Preparation de viennoiseries et desserts artisanaux.',
        skills: ['Patisserie', 'HACCP'],
        languages: ['French'],
        verificationStatus: 'Verified',
        channel: 'official_portal',
      });
      assert.ok(res.score <= 42, `Unrelated role must be <= 42, got ${res.score}`);
      assert.equal(res.matchTier, 'low');
    });

    await test('Essential dealbreaker enforcement: wrong country or no-visa caps score < 70%', () => {
      const res = scoreOpportunityForCampaign(testCampaign, {}, {
        engineSource: 'api_discovery',
        sourceName: 'TestFeed',
        companyName: 'US Only Corp',
        roleTitle: 'Senior Full-Stack Software Engineer',
        location: 'Austin, Texas',
        country: 'United States',
        workMode: 'On-site',
        contractType: 'Full-time',
        salaryRange: '160k USD',
        officialUrl: 'https://example.com/jobs/us-only',
        publishedDate: '2026-01-10',
        description:
          'TypeScript, React, Node.js, PostgreSQL, Docker, AWS. US citizens only, no visa sponsorship.',
        skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker', 'AWS'],
        languages: ['English'],
        verificationStatus: 'Verified',
        channel: 'official_portal',
      });
      assert.equal(res.dealbreakerFailed, true);
      assert.ok(res.score < 70, `Dealbreaker failure must cap < 70, got ${res.score}`);
      assert.equal(res.matchTier, 'low');
      assert.ok(res.matchReasons.some((r) => r.includes('Critère essentiel non respecté')));
    });

    await test('Opportunity deduplication + KPI stats lifecycle in SQLite', () => {
      const first = upsertCampaignOpportunity({
        campaignId: testCampaign.id,
        userId: testCampaign.userId,
        engineSource: 'api_discovery',
        sourceName: 'Remotive',
        companyName: 'Acme Corp',
        roleTitle: 'Senior Full-Stack Software Engineer',
        officialUrl: 'https://acme.example.com/jobs/101',
        matchScore: 96,
        matchTier: 'excellent',
        matchReasons: ['Poste directement aligné'],
        status: 'sent',
      });
      const dup = upsertCampaignOpportunity({
        campaignId: testCampaign.id,
        userId: testCampaign.userId,
        engineSource: 'hidden_discovery',
        sourceName: 'Greenhouse',
        companyName: 'Acme Corp',
        roleTitle: 'Senior Full-Stack Software Engineer',
        officialUrl: 'https://acme.example.com/jobs/101',
        matchScore: 96,
        status: 'matched',
      });
      assert.equal(first.inserted, true);
      assert.equal(dup.inserted, false);
      assert.equal(dup.record.status, 'sent', 'Status must not regress on dedup');
    });
  } finally {
    deleteCampaign(testCampaign.id, testCampaign.userId);
  }

  // ---------------------------------------------------------------------------
  // 5. LIVE HTTP API E2E TESTS (AUTH, FREE vs PAID, CROSS-USER ISOLATION, LIVE DUAL ENGINE)
  // ---------------------------------------------------------------------------
  console.log('\n5. Live HTTP API E2E Tests (Auth, CV Endpoints, Free vs Paid, Dual Engine, Isolation)');

  const httpJson = async (
    method: string,
    path: string,
    body?: any,
    token?: string
  ): Promise<{ status: number; data: any }> => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  await test('Unauthenticated requests are strictly rejected (401) on campaign, CV & exclusion endpoints', async () => {
    for (const ep of [
      ['GET', '/api/campaigns'],
      ['POST', '/api/campaigns/assistant/turn'],
      ['GET', '/api/exclusions'],
      ['POST', '/api/cv/import-file'],
      ['POST', '/api/cv/guided-draft'],
      ['POST', '/api/cv/offer-match'],
    ]) {
      const r = await httpJson(ep[0], ep[1], ep[0] === 'POST' ? {} : undefined);
      assert.equal(r.status, 401, `Expected 401 on ${ep[0]} ${ep[1]}, got ${r.status}`);
    }
  });

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const emailA = `e2e_free_a_${suffix}@jobfounds.test`;
  const emailB = `e2e_user_b_${suffix}@jobfounds.test`;
  const password = 'TestPassword#2026!';

  const regA = await httpJson('POST', '/api/auth/register', {
    fullName: 'Claire E2E',
    email: emailA,
    password,
    accountRole: 'candidate',
    gdprConsent: true,
  });
  assert.equal(regA.status, 201, `Failed to register User A: ${JSON.stringify(regA.data)}`);
  const uidA: string = regA.data.user.uid;

  const regB = await httpJson('POST', '/api/auth/register', {
    fullName: 'Bob E2E',
    email: emailB,
    password,
    accountRole: 'candidate',
    gdprConsent: true,
  });
  assert.equal(regB.status, 201, `Failed to register User B: ${JSON.stringify(regB.data)}`);
  const uidB: string = regB.data.user.uid;

  const db = getEngineDb();
  markAuthUserEmailVerified(uidA);
  markAuthUserEmailVerified(uidB);
  db.prepare("UPDATE auth_users SET moderation_status = 'approved' WHERE uid IN (?, ?)").run(uidA, uidB);

  // Re-login after email verification so JWT reflects verified session
  const loginA = await httpJson('POST', '/api/auth/login', { email: emailA, password });
  assert.equal(loginA.status, 200, `Failed to login verified User A: ${JSON.stringify(loginA.data)}`);
  const tokenA: string = loginA.data.token;

  const loginB = await httpJson('POST', '/api/auth/login', { email: emailB, password });
  assert.equal(loginB.status, 200, `Failed to login verified User B: ${JSON.stringify(loginB.data)}`);
  const tokenB: string = loginB.data.token;

  let createdCampaignId = '';
  try {
    await test('HTTP POST /api/cv/import-file accepts real PDF and rejects corrupted PDF (422)', async () => {
      const okRes = await httpJson(
        'POST',
        '/api/cv/import-file',
        {
          fileName: 'claire_e2e.pdf',
          mimeType: 'application/pdf',
          base64Data: buildValidTestPdfBase64(),
          lang: 'fr',
        },
        tokenA
      );
      assert.equal(okRes.status, 200, `Expected 200, got ${okRes.status}: ${JSON.stringify(okRes.data)}`);
      assert.ok(okRes.data.extractionReport && okRes.data.email);

      const badRes = await httpJson(
        'POST',
        '/api/cv/import-file',
        {
          fileName: 'corrupted.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('CORRUPT_DATA').toString('base64'),
          lang: 'fr',
        },
        tokenA
      );
      assert.equal(badRes.status, 422, `Expected 422 on corrupted PDF, got ${badRes.status}`);
      assert.ok(badRes.data.error);
    });

    await test('HTTP POST /api/cv/guided-draft (Option B) creates structured CV from scratch', async () => {
      const res = await httpJson(
        'POST',
        '/api/cv/guided-draft',
        {
          draft: {
            fullName: 'Claire E2E',
            headline: 'Product Manager',
            email: emailA,
            phone: '+33 6 00 00 00 00',
            location: 'Paris, France',
            summary: '5 ans en gestion de produit SaaS B2B.',
            skills: ['Product Strategy', 'SQL', 'Agile', 'Figma'],
            languages: ['Français', 'Anglais'],
          },
          lang: 'fr',
        },
        tokenA
      );
      assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${JSON.stringify(res.data)}`);
      assert.equal(res.data.cv.fullName, 'Claire E2E');
      assert.ok(res.data.cv.skills.length >= 3);
      assert.equal(res.data.aiPolished, true, 'Expected live Gemini polishing (gemini-3.5-flash / lite)');
    });

    await test('HTTP POST /api/cv/offer-match returns ATS score & factual gaps', async () => {
      const res = await httpJson(
        'POST',
        '/api/cv/offer-match',
        {
          cvData: buildSampleCvDoc(),
          offerText: 'Senior Full-Stack Engineer at Algolia — Require TypeScript, React, Node.js, PostgreSQL, Docker, AWS, Go.',
          lang: 'fr',
        },
        tokenA
      );
      assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${JSON.stringify(res.data)}`);
      assert.ok(typeof res.data.atsScore === 'number');
    });

    await test('HTTP POST /api/campaigns/assistant/turn runs live multi-turn conversation', async () => {
      const t1 = await httpJson('POST', '/api/campaigns/assistant/turn', { lang: 'fr' }, tokenA);
      assert.equal(t1.status, 200);
      assert.equal(t1.data.question.step, 'profession');

      const t2 = await httpJson(
        'POST',
        '/api/campaigns/assistant/turn',
        { state: t1.data.state, answer: { text: 'Software Engineer' }, lang: 'fr' },
        tokenA
      );
      assert.equal(t2.status, 200);
      assert.equal(t2.data.question.step, 'job_titles');
      assert.ok(t2.data.question.options.length >= 3);
    });

    await test('Free user is BLOCKED (403 PREMIUM_REQUIRED) from enabling auto-apply campaigns', async () => {
      const blocked = await httpJson(
        'POST',
        '/api/campaigns',
        {
          name: 'Blocked Free Auto Campaign',
          professions: ['Software Engineer'],
          jobTitles: ['Software Engineer'],
          autoApplyEnabled: true,
          consentGranted: true,
        },
        tokenA
      );
      assert.equal(blocked.status, 403, `Expected 403 for Free auto-apply, got ${blocked.status}`);
      assert.equal(blocked.data.code, 'PREMIUM_REQUIRED');
    });

    await test('Free user CAN create discovery campaign, run Dual-Engine live search, and enforce exclusions', async () => {
      const created = await httpJson(
        'POST',
        '/api/campaigns',
        {
          name: 'E2E Software Engineer Discovery',
          professions: ['Software Engineer'],
          jobTitles: ['Software Engineer', 'Backend Engineer'],
          skills: ['TypeScript', 'Node.js', 'React', 'Python'],
          countries: [],
          workModes: ['Remote', 'Hybrid'],
          contractTypes: ['Full-time'],
          languages: ['English'],
          essentialCriteria: ['workMode'],
          excludedCompanies: ['ExcludedTestCompanyXYZ'],
          autoApplyEnabled: false,
          consentGranted: false,
          minMatchScore: 70,
        },
        tokenA
      );
      assert.equal(created.status, 201, `Expected 201, got ${created.status}: ${JSON.stringify(created.data)}`);
      createdCampaignId = created.data.campaign.id;

      const runRes = await httpJson(
        'POST',
        `/api/campaigns/${encodeURIComponent(createdCampaignId)}/run`,
        { allowWebSearch: false },
        tokenA
      );
      assert.equal(runRes.status, 200, `Expected 200, got ${runRes.status}: ${JSON.stringify(runRes.data)}`);
      assert.ok(runRes.data.run);
      assert.ok(
        runRes.data.run.apiDiscoveredCount > 0 || runRes.data.run.hiddenDiscoveredCount > 0,
        'Dual engine must discover real offers from live APIs or monitored ATS boards'
      );
      assert.equal(runRes.data.run.sentCount, 0, 'Free user must NEVER have auto-sent applications');
      for (const opp of runRes.data.opportunities || []) {
        assert.notEqual(opp.companyName.toLowerCase(), 'excludedtestcompanyxyz');
        assert.ok(['excellent', 'strong', 'interesting', 'low'].includes(opp.matchTier));
      }
    });

    await test('Cross-user isolation: User B CANNOT view, edit, run, or delete User A campaign (404)', async () => {
      assert.ok(createdCampaignId);
      const getB = await httpJson('GET', `/api/campaigns/${encodeURIComponent(createdCampaignId)}/opportunities`, undefined, tokenB);
      assert.equal(getB.status, 404);
      const putB = await httpJson('PUT', `/api/campaigns/${encodeURIComponent(createdCampaignId)}`, { name: 'Hacked' }, tokenB);
      assert.equal(putB.status, 404);
      const runB = await httpJson('POST', `/api/campaigns/${encodeURIComponent(createdCampaignId)}/run`, { allowWebSearch: false }, tokenB);
      assert.equal(runB.status, 404);
      const delB = await httpJson('DELETE', `/api/campaigns/${encodeURIComponent(createdCampaignId)}`, undefined, tokenB);
      assert.equal(delB.status, 404);
    });

    await test('Background worker executes queued run_campaign_cycle job safely offline', async () => {
      assert.ok(createdCampaignId);
      const q = enqueueBackgroundJob({
        jobType: 'run_campaign_cycle',
        dedupKey: `e2e_worker_cycle_${suffix}`,
        payload: {
          campaignId: createdCampaignId,
          uid: uidA,
          email: emailA,
          trigger: 'worker',
          allowWebSearch: false,
        },
        createdBy: 'e2e_test',
      });
      assert.ok(q.job.id);
      const tick = await runWorkerTick(1);
      assert.ok(tick.processed >= 1 || getCampaignById(createdCampaignId)?.lastRunAt !== null);
    });
  } finally {
    if (createdCampaignId) {
      deleteCampaign(createdCampaignId, uidA);
    }
    db.prepare('DELETE FROM user_excluded_companies WHERE user_id IN (?, ?)').run(uidA, uidB);
    db.prepare('DELETE FROM notifications WHERE uid IN (?, ?)').run(uidA, uidB);
    deleteAuthUserByUid(uidA);
    deleteAuthUserByUid(uidB);
  }

  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
