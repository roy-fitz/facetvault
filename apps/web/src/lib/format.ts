/** Bank/credit-card number display: groups of 4; copy uses bare digits. */
export function isCardNumberLike(value: string): boolean {
  const digits = value.replace(/[\s-]/g, '');
  return /^\d{12,19}$/.test(digits);
}
export function groupCardNumber(value: string): string {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits)) return value;
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}
export function ungroupCardNumber(value: string): string {
  return value.replace(/[\s-]/g, '');
}
