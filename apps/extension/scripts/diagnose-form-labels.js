// FitProof 表单标签结构诊断（开发用，不参与构建）
// 用法：在网申表单页面 DevTools Console 粘贴执行；输出不含输入值。
(() => {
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
  const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const dataAttrs = (el) =>
    el
      ? Array.from(el.attributes)
          .filter((attr) => attr.name.startsWith("data-") || attr.name.startsWith("aria-"))
          .map((attr) => `${attr.name}=${JSON.stringify(attr.value)}`)
          .join(" ")
      : "";

  const fields = Array.from(
    document.querySelectorAll(
      "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']), textarea, select",
    ),
  ).filter(visible);

  const lines = fields.slice(0, 25).map((el, index) => {
    const item = el.closest(".ud-formily-item, [id^='formily-item-']");
    const labels = item
      ? Array.from(item.querySelectorAll("label, [class*='label']"))
          .filter((node) => !node.querySelector("input, textarea, select"))
          .map(
            (node) =>
              `<${node.tagName.toLowerCase()} class="${String(node.className).slice(0, 100)}"> ${JSON.stringify(text(node))}`,
          )
          .slice(0, 6)
      : [];
    const children = item
      ? Array.from(item.children)
          .slice(0, 4)
          .map(
            (child) =>
              `<${child.tagName.toLowerCase()} class="${String(child.className).slice(0, 100)}">`,
          )
      : [];
    return [
      `#${index} <${el.tagName.toLowerCase()} type="${el.type || ""}">`,
      `  inputData: ${dataAttrs(el)}`,
      `  itemId: ${item?.id || "(none)"}`,
      `  itemClass: ${item ? String(item.className).slice(0, 160) : "(none)"}`,
      `  itemData: ${dataAttrs(item)}`,
      `  itemChildren: ${children.join(" | ")}`,
      `  labelCandidates: ${labels.join(" | ") || "(none)"}`,
    ].join("\n");
  });

  const out = ["FITPROOF_LABEL_DIAG", `totalFields=${fields.length}`, "", ...lines].join("\n");
  console.log(out);
  try {
    copy(out);
  } catch {
    // 手动复制控制台输出即可。
  }
  return "已输出到 Console（不包含输入值）";
})();
