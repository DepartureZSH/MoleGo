import { readFileSync } from 'node:fs';

const symbol = readFileSync(new URL('./molego-symbol.svg', import.meta.url), 'utf8')
  .replace('role="img"', 'aria-hidden="true" focusable="false"')
  .replace(/ aria-label="[^"]*"/, '')
  .replaceAll('#272727', 'currentColor');
let nextSymbol = 0;

export function brandSymbol(className = 'brand-symbol') {
  const id = 'molego-alpha-' + ++nextSymbol;
  return symbol
    .replace('<svg ', '<svg class="' + className + '" ')
    .replaceAll('molego-alpha', id);
}
