/** Reason a bulk-text row is invalid, or null when it can be imported. */
export function bulkRowError(parts: string[], columns: string[],
  account: { service?: string; account?: string; password?: string }): string | null {
  if (parts.length < 2) return '字段不足';
  if (!account.service?.trim()) return '缺少服务名';
  if (columns.includes('account') && !account.account?.trim()) return '缺少账号';
  if (columns.includes('password') && !account.password?.trim()) return '缺少密码';
  return null;
}
