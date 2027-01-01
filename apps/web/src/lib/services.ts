// Built-in service presets: standard name, search aliases, official URL and
// a lightweight single-colour SVG glyph. Brand glyphs come from Simple Icons
// (CC0) where available; brands Simple Icons no longer ships use a simple
// self-drawn monogram glyph in the brand colour. No scraped logo files.
import {
  siGoogle, siApple, siGithub, siCloudflare, siAnthropic, siClaude, siVercel,
  siX, siTelegram, siDiscord, siNotion, siFigma, siSteam, siNetflix, siSpotify,
  siPaypal, siStripe, siWechat, siAlipay, siTaobao, siTiktok, siBilibili,
  siXiaohongshu, siAlibabacloud, siGitlab, siDocker, siReddit, siYoutube,
  siInstagram, siFacebook, siDropbox, siZoom, siAirbnb, siUber, siEbay,
  siShopify, siWordpress, siBaidu, siZhihu, siHuawei, siXiaomi, siSamsung,
  siFirefox, siBrave, siProtonmail, siBitwarden, si1password, siDigitalocean,
  siHetzner, siSupabase, siFirebase,
} from 'simple-icons';

export interface ServicePreset {
  name: string;
  aliases: string[];
  url: string;
  /** Simple Icons path data (24x24), or null -> monogram glyph. */
  path: string | null;
  /** Brand colour hex without '#'. */
  hex: string;
  /** Monogram letter when path is null. */
  glyph?: string;
}

type Si = { path: string; hex: string };
const p = (name: string, aliases: string[], url: string, icon: Si | null,
  hex?: string, glyph?: string): ServicePreset => ({
  name, aliases, url, path: icon?.path ?? null, hex: hex ?? icon?.hex ?? '64748B', glyph,
});

export const SERVICE_PRESETS: ServicePreset[] = [
  p('Google', ['谷歌', 'gmail', 'youtube google'], 'https://www.google.com', siGoogle),
  p('Apple', ['苹果', 'icloud', 'apple id'], 'https://www.apple.com', siApple),
  p('GitHub', ['gh', 'github.com'], 'https://github.com', siGithub),
  p('Cloudflare', ['cf', 'cloudflare.com'], 'https://www.cloudflare.com', siCloudflare),
  p('OpenAI', ['chatgpt', 'gpt', 'openai.com'], 'https://chatgpt.com', null, '10A37F', 'O'),
  p('ChatGPT', ['openai', 'gpt'], 'https://chatgpt.com', null, '10A37F', 'C'),
  p('Claude', ['anthropic', 'claude.ai'], 'https://claude.ai', siClaude),
  p('Anthropic', ['claude'], 'https://www.anthropic.com', siAnthropic),
  p('Microsoft', ['微软', 'outlook', 'hotmail', 'office', 'microsoft.com'], 'https://www.microsoft.com', null, '00A4EF', 'M'),
  p('AWS', ['amazon web services', '亚马逊云', 'aws.amazon.com'], 'https://aws.amazon.com', null, 'FF9900', 'A'),
  p('Vercel', ['vercel.com'], 'https://vercel.com', siVercel),
  p('X', ['twitter', '推特', 'x.com'], 'https://x.com', siX),
  p('Telegram', ['电报', 'tg', 'telegram.org'], 'https://telegram.org', siTelegram),
  p('Discord', ['discord.com'], 'https://discord.com', siDiscord),
  p('Notion', ['notion.so'], 'https://www.notion.so', siNotion),
  p('Figma', ['figma.com'], 'https://www.figma.com', siFigma),
  p('Steam', ['蒸汽', 'steampowered'], 'https://store.steampowered.com', siSteam),
  p('Netflix', ['奈飞', 'netflix.com'], 'https://www.netflix.com', siNetflix),
  p('Spotify', ['spotify.com'], 'https://www.spotify.com', siSpotify),
  p('PayPal', ['paypal.com'], 'https://www.paypal.com', siPaypal),
  p('Stripe', ['stripe.com'], 'https://stripe.com', siStripe),
  p('微信', ['wechat', 'weixin', 'wx'], 'https://weixin.qq.com', siWechat),
  p('支付宝', ['alipay', 'zhifubao'], 'https://www.alipay.com', siAlipay),
  p('淘宝', ['taobao', 'tb'], 'https://www.taobao.com', siTaobao),
  p('京东', ['jd', 'jingdong', 'jd.com'], 'https://www.jd.com', null, 'E1251B', '京'),
  p('抖音', ['douyin', 'tiktok cn'], 'https://www.douyin.com', siTiktok),
  p('TikTok', ['抖音国际'], 'https://www.tiktok.com', siTiktok),
  p('哔哩哔哩', ['bilibili', 'b站', 'bili'], 'https://www.bilibili.com', siBilibili),
  p('小红书', ['xiaohongshu', 'xhs', 'rednote'], 'https://www.xiaohongshu.com', siXiaohongshu),
  p('网易', ['netease', '163', '网易邮箱'], 'https://www.163.com', null, 'D43D33', '网'),
  p('QQ', ['腾讯qq', 'qq.com', 'tencent qq'], 'https://im.qq.com', null, '12B7F5', 'Q'),
  p('阿里云', ['aliyun', 'alibabacloud'], 'https://www.aliyun.com', siAlibabacloud),
  p('腾讯云', ['tencent cloud', 'cloud.tencent'], 'https://cloud.tencent.com', null, '0052D9', '腾'),
  p('GitLab', ['gitlab.com'], 'https://gitlab.com', siGitlab),
  p('Docker', ['docker hub'], 'https://www.docker.com', siDocker),
  p('Reddit', ['reddit.com'], 'https://www.reddit.com', siReddit),
  p('YouTube', ['油管', 'yt'], 'https://www.youtube.com', siYoutube),
  p('Instagram', ['ins', 'ig'], 'https://www.instagram.com', siInstagram),
  p('Facebook', ['fb', '脸书'], 'https://www.facebook.com', siFacebook),
  p('Dropbox', ['dropbox.com'], 'https://www.dropbox.com', siDropbox),
  p('Zoom', ['zoom.us'], 'https://zoom.us', siZoom),
  p('Airbnb', ['爱彼迎'], 'https://www.airbnb.com', siAirbnb),
  p('Uber', ['优步'], 'https://www.uber.com', siUber),
  p('eBay', ['ebay.com'], 'https://www.ebay.com', siEbay),
  p('Shopify', ['shopify.com'], 'https://www.shopify.com', siShopify),
  p('WordPress', ['wp'], 'https://wordpress.com', siWordpress),
  p('百度', ['baidu'], 'https://www.baidu.com', siBaidu),
  p('知乎', ['zhihu'], 'https://www.zhihu.com', siZhihu),
  p('华为', ['huawei'], 'https://www.huawei.com', siHuawei),
  p('小米', ['xiaomi', 'mi'], 'https://www.mi.com', siXiaomi),
  p('Samsung', ['三星'], 'https://www.samsung.com', siSamsung),
  p('Firefox', ['mozilla'], 'https://www.mozilla.org', siFirefox),
  p('Brave', ['brave browser'], 'https://brave.com', siBrave),
  p('Proton Mail', ['proton', 'protonmail'], 'https://proton.me', siProtonmail),
  p('Bitwarden', ['bitwarden.com'], 'https://bitwarden.com', siBitwarden),
  p('1Password', ['1password.com'], 'https://1password.com', si1password),
  p('DigitalOcean', ['do', 'digitalocean.com'], 'https://www.digitalocean.com', siDigitalocean),
  p('Hetzner', ['hetzner.com'], 'https://www.hetzner.com', siHetzner),
  p('Supabase', ['supabase.com'], 'https://supabase.com', siSupabase),
  p('Firebase', ['firebase.google'], 'https://firebase.google.com', siFirebase),
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '');

/** Exact preset match by standard name or alias (case/space-insensitive). */
export function matchServicePreset(service: string): ServicePreset | null {
  const q = norm(service);
  if (!q) return null;
  return SERVICE_PRESETS.find((s) => norm(s.name) === q
    || s.aliases.some((a) => norm(a) === q)) ?? null;
}

/** Autocomplete suggestions for a partial service-name query. */
export function suggestServices(query: string, limit = 6): ServicePreset[] {
  const q = norm(query);
  if (!q) return [];
  const scored = SERVICE_PRESETS.map((s) => {
    const name = norm(s.name);
    const aliases = s.aliases.map(norm);
    let score = -1;
    if (name.startsWith(q)) score = 3;
    else if (aliases.some((a) => a.startsWith(q))) score = 2;
    else if (name.includes(q) || aliases.some((a) => a.includes(q))) score = 1;
    return { s, score };
  }).filter((x) => x.score >= 0);
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.s);
}

/** Hostname for favicon lookup from a user-entered URL ('' when none). */
export function domainOf(url: string): string {
  const raw = (url || '').trim();
  if (!raw) return '';
  try {
    const host = new URL(raw.startsWith('http') ? raw : `https://${raw}`).hostname;
    return host.includes('.') ? host.replace(/^www\./, '') : '';
  } catch { return ''; }
}

export type IconSourcePref = 'duckduckgo' | 'google' | 'custom' | 'builtin';

/** Online favicon URL for a domain per user preference ('' = no request). */
export function faviconUrl(source: IconSourcePref, customTemplate: string, domain: string): string {
  if (!domain || source === 'builtin') return '';
  if (source === 'google') return `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;
  if (source === 'custom') {
    const tpl = (customTemplate || '').trim();
    if (!tpl.includes('{domain}') || !/^https:\/\//.test(tpl)) return '';
    return tpl.replaceAll('{domain}', domain);
  }
  return `https://icons.duckduckgo.com/ip3/${domain}.ico`;
}
