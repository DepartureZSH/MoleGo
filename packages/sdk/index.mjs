import { validateSidecar } from '@ownwe/schema';
export function demandLink(demand) {
  if (!validateSidecar(demand)) throw new Error('Invalid demand sidecar');
  return demand.id + ' #aigo_demand';
}

export function client(origin, token, transport = fetch) {
  return async function request(path, body) {
    if (!(path.startsWith('/molego/') || path.startsWith('/ownwe/')) || /[\\#]/.test(path))
      throw new Error('Invalid community path');
    const url = new URL(path, origin);
    const response = await transport(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok)
      throw Object.assign(
        new Error([result.code, result.message].filter(Boolean).join(' ')),
        { code: result.code, status: response.status },
      );
    return result;
  };
}
