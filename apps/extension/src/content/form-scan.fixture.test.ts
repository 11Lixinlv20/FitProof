// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { describeForm, scanForm } from "./index";

function card(fields: string): string {
  return `
    <div class="apply-form-array-card__card">
      <div class="apply-form-array-card-operate__op">
        <button class="ud__button ud__button--text">添加</button>
      </div>
      <div class="apply-form-array-card-content__content">${fields}</div>
    </div>
  `;
}

function item(
  id: string,
  i18n: string | null,
  label: string,
  control: string,
  fieldId: string | null = id.replace(/^formily-item-/, ""),
): string {
  const data = fieldId
    ? `data-form-field-id="${fieldId}" data-form-field-name="${fieldId}" data-form-field-i18n-name="${i18n ?? ""}"`
    : "";
  return `
    <div id="${id}" class="ud-formily-item ud-formily-item-layout-vertical" ${data}>
      <div class="ud-formily-item-label">${label}*</div>
      <div class="ud-formily-item-control">
        <div class="ud-formily-item-control-content">
          <div class="ud-formily-item-control-content-component">${control}</div>
        </div>
      </div>
    </div>
  `;
}

const dateRange = `
  <div class="throne-biz-date-range-picker-wrapper">
    <input class="ud__native-input" type="text" />
    <input class="ud__native-input" type="text" />
  </div>
`;

const selectWidget = (name: string, i18n: string) => `
  <div class="ud__select">
    <div class="ud__select__selector ud__select__selector-readOnly">
      <div class="ud__select__selector__search">
        <input class="ud__select__selector__search__input" type="search" />
      </div>
    </div>
  </div>
  <input class="ud__native-input" data-form-field-id="${name}" data-form-field-name="${name}" data-form-field-i18n-name="${i18n}" />
`;

const textInput = (name: string, i18n: string) =>
  `<input class="ud__native-input" data-form-field-id="${name}" data-form-field-name="${name}" data-form-field-i18n-name="${i18n}" />`;

function educationCard(school: string): string {
  return card(
    [
      item("formily-item-start_end_time", "起止时间", "起止时间", dateRange),
      item(
        "formily-item-education_type",
        "学历类型",
        "学历类型",
        selectWidget("education_type", "学历类型"),
        "education_type",
      ),
      item("formily-item-school", "学校名称", "学校名称", textInput("school", "学校名称")),
      item(
        "formily-item-degree",
        "学历",
        "学历",
        selectWidget("degree", "学历"),
        "degree",
      ),
      item(
        "formily-item-7480588161706838290",
        "学院",
        "学院",
        textInput("7480588161706838290", "学院"),
        "7480588161706838290",
      ),
      item(
        "formily-item-field_of_study",
        "专业",
        "专业",
        textInput("field_of_study", "专业"),
        "field_of_study",
      ),
      item(
        "formily-item-7480588161707165970",
        "实验室",
        "实验室",
        textInput("7480588161707165970", "实验室"),
        "7480588161707165970",
      ),
      item(
        "formily-item-7480588161707493650",
        "领域方向",
        "领域方向",
        textInput("7480588161707493650", "领域方向"),
        "7480588161707493650",
      ),
      item(
        "formily-item-7480588161707821330",
        "导师",
        "导师",
        textInput("7480588161707821330", "导师"),
        "7480588161707821330",
      ),
    ].join(""),
  );
}

const fixture = `
  <form>
    <div class="applyFormModuleWrapper-windows">
      <div class="applyFormModuleWrapper-left">
        <div class="applyFormModuleWrapper-title">教育经历</div>
      </div>
      <div class="applyFormModuleWrapper-right">
        <div id="formily-item-education_list" class="ud-formily-item">
          ${educationCard("厦门大学")}
          ${educationCard("某理工大学")}
        </div>
      </div>
    </div>
  </form>
`;

beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = function getRect() {
    return {
      width: 120,
      height: 24,
      top: 0,
      left: 0,
      right: 120,
      bottom: 24,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
  if (!globalThis.CSS?.escape) {
    // @ts-expect-error happy-dom 可能没有 CSS.escape
    globalThis.CSS = { escape: (value: string) => value };
  }
});

beforeEach(() => {
  document.body.innerHTML = fixture;
  document.title = "教育经历测试";
});

describe("ByteDance education card scanning", () => {
  it("keeps two cards and reads the real labels in DOM order", () => {
    const result = scanForm();
    const education = result.sections.find((section) => section.kind === "education");
    expect(education).toBeTruthy();
    expect(education!.blocks).toHaveLength(2);

    expect(education!.blocks[0]!.fields.map((field) => field.label)).toEqual([
      "起止时间",
      "学历类型",
      "学校名称",
      "学历",
      "学院",
      "专业",
      "实验室",
      "领域方向",
      "导师",
    ]);
    expect(education!.blocks[1]!.fields.map((field) => field.label)).toEqual([
      "起止时间",
      "学历类型",
      "学校名称",
      "学历",
      "学院",
      "专业",
      "实验室",
      "领域方向",
      "导师",
    ]);
  });

  it("describes the date/select fields with usable label candidates", () => {
    const described = describeForm();
    const labels = described.fields.map((field) => field.label_candidates[0]);
    expect(labels.slice(0, 3)).toEqual(["起止时间", "学历类型", "学校名称"]);
    expect(described.fields.slice(0, 3).every((field) => !field.needs_semantic)).toBe(
      true,
    );
  });

  it("falls back to known Formily field names when labels are missing", () => {
    document.body.innerHTML = `
      <div class="applyFormModuleWrapper-windows">
        <div class="applyFormModuleWrapper-title">教育经历</div>
        <div class="applyFormModuleWrapper-right">
          <div id="formily-item-education_list" class="ud-formily-item">
            <div class="apply-form-array-card__card">
              <div id="formily-item-education_type" class="ud-formily-item"
                   data-form-field-name="education_type">
                <div class="ud-formily-item-control">
                  <div class="ud-formily-item-control-content">
                    <div class="ud-formily-item-control-content-component">
                      <input class="ud__native-input" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    const result = scanForm();
    expect(result.fields.map((field) => field.label)).toContain("学历类型");
  });

  it("scans internship fields after the no-experience checkbox is unchecked", () => {
    document.body.innerHTML = `
      <form>
        <div class="applyFormModuleWrapper-windows">
          <div class="applyFormModuleWrapper-left">
            <div class="applyFormModuleWrapper-title">实习经历</div>
          </div>
          <div class="applyFormModuleWrapper-right">
            <div id="formily-item-internship_list" class="ud-formily-item">
              <label class="applyFormModuleWrapper-no-experience">
                <input type="checkbox" />
                没有实习经历
              </label>
              ${card(
                [
                  item(
                    "formily-item-company",
                    "公司名称",
                    "公司名称",
                    textInput("company", "公司名称"),
                    "company",
                  ),
                  item(
                    "formily-item-title",
                    "职位名称",
                    "职位名称",
                    textInput("title", "职位名称"),
                    "title",
                  ),
                  item("formily-item-start_end_time", "起止时间", "起止时间", dateRange),
                  item(
                    "formily-item-desc",
                    "描述",
                    "描述",
                    `<textarea class="ud-scrollbar"></textarea>`,
                  ),
                ].join(""),
              )}
            </div>
          </div>
        </div>
      </form>
    `;
    const result = scanForm();
    const internship = result.sections.find((section) => section.kind === "internship");
    expect(internship).toBeTruthy();
    expect(
      internship!.blocks.flatMap((block) => block.fields.map((field) => field.label)),
    ).toEqual(["公司名称", "职位名称", "起止时间", "描述", "没有实习经历"]);
  });
});
