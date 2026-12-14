import { describe, expect, it } from "vitest";
import {
  cleanFieldLabel,
  isPromptText,
  labelLooksRequired,
  pickFieldLabel,
  placeholderFieldLabel,
} from "./form-label.js";

describe("form label resolution", () => {
  it("prefers the Formily i18n name", () => {
    expect(
      pickFieldLabel({
        i18nName: "姓名",
        itemLabel: "姓名*",
        wrappingLabel: "请输入姓名",
        fallbackName: "name",
      }),
    ).toBe("姓名");
  });

  it("never uses placeholder-like prompt text as a label", () => {
    expect(
      pickFieldLabel({
        i18nName: null,
        wrappingLabel: "请输入内推码",
        previousLabel: "请选择城市",
        fallbackName: "referral_code",
      }),
    ).toBe("内推码");
    expect(isPromptText("请输入姓名")).toBe(true);
    expect(isPromptText("姓名")).toBe(false);
  });

  it("cleans Formily item labels and detects required markers", () => {
    expect(pickFieldLabel({ itemLabel: "意向城市*" })).toBe("意向城市");
    expect(cleanFieldLabel("＊ 手机号码 ＊")).toBe("手机号码");
    expect(labelLooksRequired("手机号码*")).toBe(true);
    expect(labelLooksRequired("期望工作地点")).toBe(false);
  });

  it("uses the item label for radio groups instead of the first option", () => {
    expect(
      pickFieldLabel(
        {
          itemLabel: "最高学历*",
          wrappingLabel: "本科",
        },
        { ignoreWrappingLabel: true },
      ),
    ).toBe("最高学历");
  });

  it("uses the wrapping label for a standalone checkbox", () => {
    expect(
      pickFieldLabel({
        wrappingLabel: "没有实习经历",
        fallbackName: null,
      }),
    ).toBe("没有实习经历");
    expect(pickFieldLabel({ wrappingLabel: "", fallbackName: null })).toBe("未命名字段");
  });

  it("derives a field name from placeholder as the last resort", () => {
    expect(placeholderFieldLabel("请输入学校名称")).toBe("学校名称");
    expect(placeholderFieldLabel("请选择毕业时间…")).toBe("毕业时间");
    expect(placeholderFieldLabel("例如：张三")).toBe("张三");
    expect(placeholderFieldLabel("请输入")).toBeNull();
    expect(placeholderFieldLabel("请选择")).toBeNull();
    expect(
      pickFieldLabel({
        placeholderLabel: "手机号码",
        fallbackName: "mobile",
      }),
    ).toBe("手机号码");
  });

  it("humanizes known Formily field ids when no text label exists", () => {
    expect(pickFieldLabel({ fallbackName: "school" })).toBe("学校名称");
    expect(pickFieldLabel({ fallbackName: "certificate_list" })).toBe("证书");
    expect(pickFieldLabel({ fallbackName: "unknown_key" })).toBe(
      "未命名字段（unknown_key）",
    );
  });
});
