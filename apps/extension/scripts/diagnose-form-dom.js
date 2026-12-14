// FitProof 表单 DOM 诊断脚本（开发用，不参与构建）
// 用法：在网申表单页面打开 DevTools Console，整段粘贴执行。
// 输出以 FITPROOF_FORM_DIAG 开头，已剥离输入框的 value / textarea 内容，不包含用户填写的数据。
(() => {
  const MAX_FIELDS = 25;
  const className = (el) =>
    typeof el.className === "string" ? el.className.trim().replace(/\s+/g, ".") : "";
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
      const cls = className(node);
      parts.push(
        node.tagName.toLowerCase() +
          (node.id ? "#" + node.id : "") +
          (cls ? "." + cls.slice(0, 100) : ""),
      );
    }
    return parts.join(" < ");
  };
  const leafTexts = (root) =>
    Array.from(root.querySelectorAll("label,span,div,p,dt,th,td"))
      .filter((el) => el.children.length === 0)
      .map((el) => text(el))
      .filter((value) => value && value.length <= 40)
      .slice(0, 12);
  const stripHtml = (html) =>
    html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<textarea([^>]*)>[\s\S]*?<\/textarea>/gi, "<textarea$1></textarea>")
      .replace(/\svalue="[^"]*"/gi, ' value=""')
      .replace(/\s(?:src|href)="[^"]*"/gi, "")
      .replace(/\s+/g, " ")
      .slice(0, 1800);

  const all = Array.from(
    document.querySelectorAll(
      "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']), textarea, select",
    ),
  ).filter(visible);
  const fields = all.slice(0, MAX_FIELDS);

  const lines = fields.map((el, index) => {
    const input = el;
    const parent = input.parentElement;
    const labelsFor = input.labels ? Array.from(input.labels).map(text) : [];
    const formItem = input.closest(
      "[class*='form'], [class*='Form'], [class*='item'], [class*='Item'], [class*='field'], [class*='Field']",
    );
    const prev = [];
    let sib = input.previousElementSibling;
    for (let i = 0; sib && i < 3; i += 1, sib = sib.previousElementSibling) {
      prev.push(
        `<${sib.tagName.toLowerCase()} class="${className(sib)}"> "${text(sib).slice(0, 30)}"`,
      );
    }
    const info = [
      `#${index} <${el.tagName.toLowerCase()} type="${input.type || ""}" id="${input.id || ""}" name="${input.getAttribute("name") || ""}">`,
      `  chain: ${chain(el)}`,
      `  aria-label="${el.getAttribute("aria-label") || ""}" aria-labelledby="${el.getAttribute("aria-labelledby") || ""}"`,
      `  placeholder="${el.getAttribute("placeholder") || ""}" required=${input.required}`,
      `  labelsFor=${JSON.stringify(labelsFor)}`,
      `  prevSiblings=${prev.join(" | ")}`,
      `  closestFormLike=${formItem ? chain(formItem, 4) : "(none)"}`,
      `  closestFormLikeText="${formItem ? text(formItem).slice(0, 100) : ""}"`,
      `  leafTexts=${JSON.stringify(formItem ? leafTexts(formItem) : [])}`,
    ];
    if (index < 5 && parent) {
      info.push(`  parentHTML=${stripHtml(parent.outerHTML)}`);
    }
    return info.join("\n");
  });

  const out = [
    "FITPROOF_FORM_DIAG",
    `url=${location.href}`,
    `totalFields=${all.length} shown=${fields.length}`,
    `topInIframe=${window.top !== window}`,
    "",
    ...lines,
  ].join("\n");

  console.log(out);
  try {
    copy(out);
  } catch {
    // copy() 不可用时手动复制控制台输出即可。
  }
  return "已输出到 Console，并尝试复制到剪贴板（不包含输入值）";
})();
