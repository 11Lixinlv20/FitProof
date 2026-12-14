/**
 * 注入到页面主世界（MAIN world）的抓包脚本。
 * 只捕获岗位列表 API 的响应，通过 window.postMessage 交给 content script。
 * 不修改响应、不阻断请求、不读取登录凭据。
 */

interface CapturedResponse {
  url: string;
  status: number;
  body: string;
}

const CHANNEL = "fitproof:network";
const STATIC_ASSET = /\.(js|css|png|jpe?g|svg|gif|webp|woff2?|ttf|ico|map)(\?|$)/i;

type HookedWindow = Window & { __fitproofHooked?: boolean };
type HookedXHR = XMLHttpRequest & { __fitproofUrl?: string };

const target = window as HookedWindow;

if (!target.__fitproofHooked) {
  target.__fitproofHooked = true;

  const emit = (payload: CapturedResponse) => {
    window.postMessage({ channel: CHANNEL, payload }, "*");
  };

  const shouldCapture = (url: string): boolean => {
    if (!url || STATIC_ASSET.test(url)) return false;
    return /(position|job|post|search|recruit)/i.test(url);
  };

  const originalFetch = window.fetch.bind(window);
  window.fetch = function (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const requestUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

    return originalFetch(input as RequestInfo, init).then((response) => {
      if (shouldCapture(requestUrl)) {
        response
          .clone()
          .text()
          .then((body) => emit({ url: requestUrl, status: response.status, body }))
          .catch(() => undefined);
      }
      return response;
    });
  } as typeof window.fetch;

  const prototype = XMLHttpRequest.prototype as HookedXHR;
  const originalOpen = prototype.open;
  const originalSend = prototype.send;

  prototype.open = function (
    this: HookedXHR,
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ) {
    this.__fitproofUrl = typeof url === "string" ? url : url.href;
    return originalOpen.call(this, method, url, async ?? true, username ?? null, password ?? null);
  } as typeof originalOpen;

  prototype.send = function (
    this: HookedXHR,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    this.addEventListener("load", () => {
      const url = this.__fitproofUrl ?? "";
      if (!shouldCapture(url)) return;
      try {
        const payload =
          this.responseType === "" || this.responseType === "text"
            ? this.responseText
            : JSON.stringify(this.response);
        emit({ url, status: this.status, body: payload });
      } catch {
        // 响应不可读时忽略；不影响页面本身。
      }
    });
    return originalSend.call(this, body);
  } as typeof originalSend;
}
