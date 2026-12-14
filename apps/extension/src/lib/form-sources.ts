import type {
  FormMatchSource,
  MaterialGenerateResponse,
  StructuredProfile,
} from "@fitproof/contracts";
import type { ProfileSummary } from "./profile";

function join(values: string[]): string | null {
  const text = values.map((value) => value.trim()).filter(Boolean).join("\n");
  return text || null;
}

function nonEmpty(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

function valuesOf(record: Record<string, string | null | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record).filter((entry): entry is [string, string] =>
      Boolean(entry[1]?.trim()),
    ),
  );
}

const DATE_RANGE =
  /(20\d{2})[./年-]?(0?[1-9]|1[0-2])?\s*(?:[–\-~至到]|—)\s*((?:20\d{2})|至今|现在)[./年-]?(0?[1-9]|1[0-2])?/;

function dateValues(text: string): Record<string, string> {
  const match = DATE_RANGE.exec(text);
  if (!match) return {};
  const startYear = match[1];
  const endRaw = match[3];
  if (!startYear || !endRaw) return {};
  const format = (year: string, month?: string) =>
    month ? `${year}-${month.padStart(2, "0")}` : year;
  const start = format(startYear, match[2]);
  const end = /^(?:至今|现在)$/.test(endRaw) ? null : format(endRaw, match[4]);
  return valuesOf({
    start,
    end,
    date_range: end ? `${start} ~ ${end}` : start,
  });
}

/**
 * 把画像、结构化经历、已确认事实、材料草稿整理成带 source_id 的候选值。
 * 不包含姓名/电话/邮箱/证件号/住址等联系方式。
 */
export function buildMatchSources(
  profile: ProfileSummary | null,
  structure: StructuredProfile | null,
  material: MaterialGenerateResponse | null,
): FormMatchSource[] {
  const sources: FormMatchSource[] = [];

  if (profile) {
    const summaryValues = valuesOf({
      school: profile.school,
      degree: profile.degree,
      major: profile.major,
      graduation_year: profile.graduation_year,
      education: join(profile.education),
      experiences: join(profile.experiences),
      projects: join(profile.projects),
      skills: join(profile.skills),
      preferences: join(profile.preferences),
      other: join(profile.other),
    });
    if (Object.keys(summaryValues).length > 0) {
      sources.push({
        source_id: "profile:summary",
        kind: "profile",
        label: "个人画像",
        values: summaryValues,
        text: null,
      });
    }

    for (const fact of profile.facts) {
      if (fact.category === "basic") continue;
      const dates = dateValues(`${fact.label} ${fact.value} ${fact.quote}`);
      sources.push({
        source_id: `fact:${fact.fact_id}`,
        kind: "fact",
        label: fact.label.slice(0, 200),
        values: valuesOf({ label: fact.label, value: fact.value, ...dates }),
        text: [fact.value, fact.quote].filter(Boolean).join("\n").slice(0, 4_000) || null,
      });
    }
  }

  if (structure) {
    for (const entry of structure.education) {
      const dateRange =
        entry.start && entry.end
          ? `${entry.start} ~ ${entry.end}`
          : entry.start ?? entry.end ?? null;
      const values = valuesOf({
        school: entry.school,
        degree: entry.degree,
        major: entry.major,
        college: entry.college,
        lab: entry.lab,
        field: entry.field,
        mentor: entry.mentor,
        start: entry.start,
        end: entry.end,
        date_range: dateRange,
        description: entry.summary,
      });
      if (Object.keys(values).length === 0) continue;
      sources.push({
        source_id: `edu:${entry.entry_id}`,
        kind: "education",
        label: [entry.school, entry.degree, entry.major].filter(Boolean).join(" · ").slice(0, 200) || "教育经历",
        values,
        text: entry.summary,
      });
    }

    for (const entry of structure.experiences) {
      const dateRange =
        entry.start && entry.end
          ? `${entry.start} ~ ${entry.end}`
          : entry.start ?? entry.end ?? null;
      const values = valuesOf({
        organization: entry.organization,
        company: entry.organization,
        title: entry.title,
        position: entry.title,
        department: entry.department,
        location: entry.location,
        start: entry.start,
        end: entry.end,
        date_range: dateRange,
        description: entry.description,
        link: entry.link,
        project_name: entry.kind === "project" ? entry.organization : null,
        works_name: entry.kind === "works" ? entry.title ?? entry.organization : null,
      });
      if (Object.keys(values).length === 0) continue;
      sources.push({
        source_id: `exp:${entry.entry_id}`,
        kind: entry.kind,
        label: [entry.organization, entry.title].filter(Boolean).join(" · ").slice(0, 200) || entry.kind,
        values,
        text: entry.description,
      });
    }
  }

  if (material) {
    material.open_questions.forEach((question, index) => {
      sources.push({
        source_id: `material:${index + 1}`,
        kind: "material",
        label: question.question.slice(0, 200),
        values: valuesOf({ question: question.question, answer: question.answer }),
        text: question.answer,
      });
    });
  }

  const seen = new Set<string>();
  return sources
    .filter((source) => {
      if (seen.has(source.source_id)) return false;
      seen.add(source.source_id);
      return Object.keys(source.values).length > 0 || Boolean(source.text);
    })
    .slice(0, 100);
}
