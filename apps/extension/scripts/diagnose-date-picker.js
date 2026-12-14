// FitProof 日期控件诊断（开发用，不参与构建）
// 用法：在网申表单页 DevTools Console 粘贴执行；输出不含输入值。
// 会点击一次「起止时间」输入框以展开日历，请确保教育经历可见。
(async () => {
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
  const chain = (el, depth = 7) => {
    const parts = [];
    let node = el;
    for (let i = 0; node && i < depth; i += 1, node = node.parentElement) {
      const cls =
        typeof node.className === "string"
          ? node.className.trim().replace(/\s+/g, ".")
          : "";
      parts.push(
        node.tagName.toLowerCase() +
          (node.id ? "#" + node.id : "") +
          (cls ? "." + cls.slice(0, 120) : ""),
      );
    }
    return parts.join(" < ");
  };
  const attrs = (el) =>
    Array.from(el?.attributes ?? [])
      .filter((attr) => !["value", "style"].includes(attr.name))
      .map((attr) => `${attr.name}=${JSON.stringify(attr.value)}`)
      .join(" ");

  const items = Array.from(
    document.querySelectorAll(
      "#formily-item-start_end_time, [data-form-field-id='start_end_time']",
    ),
  );
  const item =
    items.find((el) => visible(el)) ??
    Array.from(document.querySelectorAll(".ud-formily-item")).find((el) =>
      /起止时间/.test(text(el.querySelector(".ud-formily-item-label"))),
    ) ??
    null;

  const lines = ["FITPROOF_DATE_DIAG", `url=${location.pathname}`, ""];
  if (!item) {
    console.log(lines.concat("未找到起止时间 item").join("\n"));
    return;
  }

  lines.push(`item: <${item.tagName.toLowerCase()} id="${item.id}">`);
  lines.push(`  data: ${attrs(item)}`);
  lines.push(`  chain: ${chain(item)}`);

  const inputs = Array.from(item.querySelectorAll("input"));
  lines.push(`inputs=${inputs.length}`);
  inputs.forEach((input, index) => {
    lines.push(
      `  #${index} type="${input.type}" readOnly=${input.readOnly} disabled=${input.disabled} placeholder="${input.getAttribute("placeholder") ?? ""}" hasValue=${Boolean(input.value)} class="${String(input.className).slice(0, 100)}"`,
    );
    lines.push(`     chain: ${chain(input, 5)}`);
  });

  const trigger =
    item.querySelector("input.ud__native-input") ??
    item.querySelector("input") ??
    item.querySelector(".throne-biz-date-range-picker-input");
  if (trigger) {
    trigger.scrollIntoView({ block: "center" });
    trigger.click();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const popupCandidates = Array.from(
    document.querySelectorAll(
      "[class*='date-picker'], [class*='datePicker'], [class*='datepicker'], [class*='calendar'], [class*='Calendar'], [class*='picker-panel'], [class*='pickerPanel'], [class*='popup'], [class*='Popup'], [class*='dropdown'], [role='dialog']",
    ),
  ).filter((el) => visible(el) && !item.contains(el));

  lines.push("");
  lines.push(`popups=${popupCandidates.length}`);
  popupCandidates.slice(0, 12).forEach((el, index) => {
    lines.push(
      `  #${index} <${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 160)}"> text="${text(el).slice(0, 120)}"`,
    );
    lines.push(`     chain: ${chain(el, 4)}`);
  });

  const cells = Array.from(
    document.querySelectorAll(
      "td, [class*='cell'], [class*='Cell'], [class*='day'], [class*='Day']",
    ),
  )
    .filter((el) => visible(el) && /^(\\d{1,2}|\\d{4}-\\d{1,2}|\\d{4}年.*)$/.test(text(el)))
    .slice(0, 30);
  lines.push("");
  lines.push(`dateCells=${cells.length}`);
  cells.slice(0, 15).forEach((el, index) => {
    lines.push(
      `  #${index} <${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 120)}"> text="${text(el).slice(0, 20)}"`,
    );
  });

  const out = lines.join("\n");
  console.log(out);
  try {
    copy(out);
  } catch {
    // 手动复制控制台输出。
  }
  return "已输出日期控件诊断（不含输入值）";
})();
