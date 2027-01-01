// Optional Resend mailer: gracefully disabled when not configured (red line 7).
export interface EmailProvider { enabled: boolean; apiKey?: string; from?: string }
export interface MailResult { ok: boolean; error?: string }

/** Send via Resend and report the concrete failure (status + provider
 *  message) so admins can fix config. The API key is never echoed back
 *  in errors or logs. */
export async function sendViaResend(p: EmailProvider, to: string,
  subject: string, text: string): Promise<MailResult> {
  if (!p.enabled || !p.apiKey || !p.from)
    return { ok: false, error: '邮件服务未配置完整（需启用 Resend 并填写 API Key 与发件人）' };
  const scrub = (s: string) => (p.apiKey ? s.split(p.apiKey).join('***') : s).slice(0, 300);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${p.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: p.from, to: [to], subject, text }),
    });
    if (r.ok) return { ok: true };
    let detail = '';
    try {
      const j: any = await r.json();
      detail = j?.message ?? j?.name ?? j?.error ?? '';
    } catch { /* non-JSON error body */ }
    return { ok: false, error: scrub(`Resend 返回 ${r.status}${detail ? `：${detail}` : ''}`) };
  } catch (e: any) {
    return { ok: false, error: scrub(`无法连接 Resend：${e?.message ?? '网络错误'}`) };
  }
}

/** Major account-change notice (plan/force-2FA/freeze). Silent no-op when
 *  Resend is not configured — in-app notification still lands. */
export async function sendNoticeEmail(p: EmailProvider, to: string, title: string, body: string): Promise<boolean> {
  const r = await sendViaResend(p, to, `FacetVault：${title}`,
    `${body}\n\n登录 FacetVault 可查看详情。`);
  return r.ok;
}
export async function sendInviteEmailDetailed(p: EmailProvider, to: string,
  url: string, kind: string): Promise<MailResult> {
  return sendViaResend(p, to,
    kind === 'activation' ? 'FacetVault 账号激活' : 'FacetVault 邀请注册',
    `你被邀请使用 FacetVault（棱镜库）。请打开以下链接设定你的主密码：\n${url}\n链接为一次性，请勿转发。`);
}
export async function sendInviteEmail(p: EmailProvider, to: string, url: string, kind: string): Promise<boolean> {
  return (await sendInviteEmailDetailed(p, to, url, kind)).ok;
}
/** Admin test mail: proves the (possibly unsaved) Resend config works. */
export async function sendTestEmail(p: EmailProvider, to: string): Promise<MailResult> {
  return sendViaResend(p, to, 'FacetVault 测试邮件',
    '这是一封来自 FacetVault 管理后台的测试邮件。收到它说明 Resend 邮件服务配置正确，邀请与通知邮件可以正常发送。');
}
