import type { FactCandidate } from "@fitproof/contracts";

export interface ConfirmedFact {
  fact_id: string;
  category: FactCandidate["category"];
  label: string;
  value: string;
  quote: string;
  block_id: string;
  start: number;
  end: number;
  source: "resume" | "user";
  status: "confirmed";
  updated_at: string;
}

export interface ProfileContact {
  phone: string | null;
  email: string | null;
  idNumber: string | null;
  address: string | null;
  politicalStatus: string | null;
}

export interface ProfileSummary {
  name: string | null;
  degree: string | null;
  major: string | null;
  school: string | null;
  graduation_year: string | null;
  contact: ProfileContact;
  education: string[];
  experiences: string[];
  projects: string[];
  skills: string[];
  preferences: string[];
  other: string[];
  facts: ConfirmedFact[];
  updated_at: string;
}

export function buildProfileSummary(
  facts: ConfirmedFact[],
  now = new Date().toISOString(),
): ProfileSummary {
  const byCategory = (category: ConfirmedFact["category"]) =>
    facts.filter((fact) => fact.category === category).map((fact) => fact.value);

  const educationFacts = facts.filter((fact) => fact.category === "education");
  const educationText = educationFacts.map((fact) => fact.value).join(" ");

  const name =
    facts.find((fact) => fact.category === "basic" && /姓名|Name/i.test(fact.label))?.value ??
    facts.find((fact) => /^姓名[:：]/.test(fact.quote))?.value ??
    null;

  const degree = educationText.match(/(本科|硕士|博士|大专|高中)/)?.[1] ?? null;
  const graduationYear =
    educationText.match(/(20\d{2})\s*[–\-~至]\s*(20\d{2})/)?.[2] ??
    educationText.match(/(20\d{2})/)?.[1] ??
    null;

  const major =
    educationFacts
      .map((fact) => fact.value.match(/^([一-龥]{2,10}?)(本科|硕士|博士|大专|高中)/)?.[1])
      .find(Boolean) ??
    educationFacts.find((fact) => /专业/.test(fact.label))?.value ??
    null;

  const school =
    educationFacts.find((fact) => /大学|学院|学校/.test(fact.value))?.value ?? null;

  const contactValue = (pattern: RegExp) =>
    facts.find((fact) => pattern.test(fact.label))?.value ??
    facts.find((fact) => pattern.test(fact.quote))?.value ??
    null;

  const contact: ProfileContact = {
    phone: contactValue(/电话|手机|Tel|Phone/i),
    email: contactValue(/邮箱|Email|E-mail/i),
    idNumber: contactValue(/身份证|证件号|ID\s*Number/i),
    address: contactValue(/住址|地址|现居|通讯地址/i),
    politicalStatus: contactValue(/政治面貌/),
  };

  return {
    name,
    degree,
    major: major && major !== degree ? major : null,
    school,
    graduation_year: graduationYear,
    contact,
    education: byCategory("education"),
    experiences: byCategory("experience"),
    projects: byCategory("project"),
    skills: byCategory("skill"),
    preferences: byCategory("preference"),
    other: byCategory("other"),
    facts,
    updated_at: now,
  };
}
