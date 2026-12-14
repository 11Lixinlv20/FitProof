import { useEffect, useState } from "react";
import type { TailoredEntry } from "@fitproof/contracts";
import { loadPreview, type PreviewPayload } from "../lib/material-store";
import "../styles/preview.css";

function EntryList({ title, entries }: { title: string; entries: TailoredEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="resume-section">
      <h2>{title}</h2>
      {entries.map((entry, index) => (
        <article className="resume-entry" key={`${entry.title}-${index}`}>
          <div className="resume-entry__head">
            <strong>{entry.title}</strong>
            {entry.period && <span>{entry.period}</span>}
          </div>
          {entry.subtitle && <div className="resume-entry__subtitle">{entry.subtitle}</div>}
          <ul>
            {entry.bullets.map((bullet, bulletIndex) => (
              <li key={bulletIndex}>{bullet}</li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}

export default function ResumePreview() {
  const [payload, setPayload] = useState<PreviewPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setLoading(false);
      return;
    }
    void (async () => {
      const value = await loadPreview(token);
      setPayload(value);
      setLoading(false);
      if (value) document.title = `${value.resume.name ?? "简历"} · FitProof`;
    })();
  }, []);

  if (loading) {
    return <div className="preview-empty">正在加载简历预览…</div>;
  }

  if (!payload) {
    return (
      <div className="preview-empty">
        <h1>预览已失效</h1>
        <p>请回到侧边栏「材料」步骤，重新点击「预览简历 / 打印 PDF」。</p>
      </div>
    );
  }

  const { resume, job } = payload;
  const contact = [resume.contact.phone, resume.contact.email, resume.contact.location].filter(
    Boolean,
  );

  return (
    <div className="preview-shell">
      <div className="preview-toolbar">
        <div>
          <strong>FitProof 简历预览</strong>
          <span>目标岗位：{job.title}</span>
        </div>
        <div className="preview-toolbar__actions">
          <button type="button" onClick={() => window.print()}>
            打印 / 保存 PDF
          </button>
          <button type="button" className="preview-toolbar__ghost" onClick={() => window.close()}>
            关闭
          </button>
        </div>
      </div>

      <main className="resume-page">
        <header className="resume-header">
          <h1>{resume.name ?? "姓名未填写"}</h1>
          {resume.headline && <p className="resume-headline">{resume.headline}</p>}
          {contact.length > 0 && <p className="resume-contact">{contact.join(" · ")}</p>}
          {resume.summary && <p className="resume-summary">{resume.summary}</p>}
        </header>

        <EntryList title="教育经历" entries={resume.education} />
        <EntryList title="实习 / 工作经历" entries={resume.experiences} />
        <EntryList title="项目经历" entries={resume.projects} />

        {resume.skills.length > 0 && (
          <section className="resume-section">
            <h2>专业技能</h2>
            <p>{resume.skills.join(" · ")}</p>
          </section>
        )}

        {resume.preferences.length > 0 && (
          <section className="resume-section">
            <h2>求职意向</h2>
            <p>{resume.preferences.join(" · ")}</p>
          </section>
        )}

        <footer className="resume-footer">
          本简历由 FitProof 基于已确认事实生成；未证据化的要求不会写入。
        </footer>
      </main>
    </div>
  );
}
