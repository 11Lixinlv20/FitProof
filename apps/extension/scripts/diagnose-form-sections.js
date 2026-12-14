// FitProof 区块/条目结构诊断（开发用，不参与构建）
// 用法：在网申表单页 DevTools Console 粘贴执行；输出不含输入值。
// 建议先手动点开「添加教育经历 / 添加实习经历」，让页面出现多段区块后再运行。
(() => {
  const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    );
  };
  const chain = (el, depth = 6) => {
    const parts = [];
    let node = el;
    for (let i = 0; node && i < depth; i += 1, node = node.parentElement) {
      const cls = typeof node.className === "string" ? node.className.trim().replace(/\s+/g, ".") : "";
      parts.push(
        node.tagName.toLowerCase() +
          (node.id ? "#" + node.id : "") +
          (cls ? "." + cls.slice(0, 120) : ""),
      );
    }
    return parts.join(" < ");
  };
  const dataAttrs = (el) =>
    el
      ? Array.from(el.attributes)
          .filter((a) => a.name.startsWith("data-"))
          .map((a) => `${a.name}=${JSON.stringify(a.value)}`)
          .join(" ")
      : "";

  const sectionWords = /基本信息|个人信息|教育经历|教育背景|实习经历|工作经历|项目经历|项目经验|作品|作品集|附件/;
  const headings = Array.from(
    document.querySelectorAll("h1,h2,h3,h4,h5,[class*='title'],[class*='Title'],[class*='heading'],[class*='Heading']"),
  ).filter((el) => visible(el) && sectionWords.test(text(el)) && text(el).length <= 30);

  const addButtons = Array.from(
    document.querySelectorAll("button,a,[role='button'],[class*='btn'],[class*='button'],div,span"),
  ).filter((el) => {
    if (!visible(el) || el.hasAttribute("disabled")) return false;
    const t = text(el);
    if (!t || t.length > 30 || !/添加|新增|Add/i.test(t)) return false;
    return !Array.from(el.querySelectorAll("*")).some((child) => {
      const ct = text(child);
      return ct && ct.length <= t.length && /添加|新增|Add/i.test(ct);
    });
  });

  const lines = ["FITPROOF_SECTION_DIAG", `url=${location.href}`, ""];

  lines.push("== 区块标题 ==");
  headings.forEach((h, i) => {
    lines.push(`#${i} "${text(h)}" <${h.tagName.toLowerCase()}> class="${String(h.className).slice(0, 160)}"`);
    lines.push(`   chain: ${chain(h)}`);
    let node = h.parentElement;
    for (let d = 0; node && d < 6; d += 1, node = node.parentElement) {
      const items = node.querySelectorAll(".ud-formily-item, .atsx-form-item, [data-form-field-id]").length;
      const adds = node.querySelectorAll("button,a,[role='button']").length;
      lines.push(`   up${d}: ${chain(node, 1)} items=${items} clickables=${adds}`);
    }
  });

  lines.push("");
  lines.push("== 添加按钮 ==");
  addButtons.slice(0, 20).forEach((b, i) => {
    lines.push(`#${i} "${text(b)}" <${b.tagName.toLowerCase()}> class="${String(b.className).slice(0, 160)}"`);
    lines.push(`   chain: ${chain(b)}`);
  });

  lines.push("");
  lines.push("== 表单项结构 ==");
  const items = Array.from(
    document.querySelectorAll(".ud-formily-item, .atsx-form-item, [data-form-field-id]"),
  ).filter((el) => el.matches(".ud-formily-item, .atsx-form-item") || el.hasAttribute("data-form-field-id"));
  items.slice(0, 120).forEach((item, i) => {
    const label = item.querySelector(".ud-formily-item-label, .atsx-form-item-label, [class*='form-item-label']");
    lines.push(
      `#${i} id="${item.id}" class="${String(item.className).slice(0, 100)}" data="${dataAttrs(item)}"`,
    );
    lines.push(`   label="${text(label).slice(0, 60)}"`);
    lines.push(`   chain: ${chain(item, 5)}`);
    const remove = Array.from(item.querySelectorAll("button,a,[role='button'],span,div")).find((el) => {
      const t = text(el);
      return t && t.length <= 12 && /删除|移除|Delete|Remove/i.test(t);
    });
    if (remove) lines.push(`   remove="${text(remove)}"`);
  });

  const out = lines.join("\n");
  console.log(out);
  try {
    copy(out);
  } catch {
    // 手动复制控制台输出。
  }
  return "已输出到 Console（不包含输入值）";
})();
