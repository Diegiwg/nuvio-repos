// Small Hermes-safe fetch helpers shared by provider sources.

export interface RequestOptions {
  method?: string;
  headers?: { [key: string]: string };
  body?: string;
}

export function request(
  url: string,
  options: RequestOptions,
  baseHeaders: { [key: string]: string }
): Promise<any> {
  const opts = options || {};
  if (typeof fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
  const headers: { [key: string]: string } = {};
  const names = Object.keys(baseHeaders || {});
  for (let i = 0; i < names.length; i++) headers[names[i]] = baseHeaders[names[i]];
  const extra = Object.keys(opts.headers || {});
  for (let i = 0; i < extra.length; i++) headers[extra[i]] = (opts.headers || {})[extra[i]];

  return fetch(url, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body
  }).then(function (res: any) {
    if (res.ok === false || (res.status && res.status >= 400)) {
      throw new Error('HTTP ' + res.status);
    }
    if (typeof res.text !== 'function') return '';
    return res.text();
  });
}

export function requestJson(
  url: string,
  options: RequestOptions,
  baseHeaders: { [key: string]: string }
): Promise<any> {
  return request(url, options, baseHeaders).then(function (text: any) {
    if (typeof text === 'string') return JSON.parse(text);
    return text;
  });
}
